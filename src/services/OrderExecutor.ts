import { ethers } from 'ethers';
import { env } from '../config/environment.ts';
import { CLOB_API_BASE_URL, HTTP_TIMEOUT_MS, ORDER_TIMEOUT_MS, MAX_RETRIES, RETRY_DELAYS_MS, CLOB_RATE_LIMIT, CLOB_TOKENS_PER_SEC } from '../config/constants.ts';
import { RateLimiter } from './RateLimiter.ts';
import { createLogger } from '../utils/logger.ts';
import { calculateTakerFee } from '../utils/calculations.ts';
import type { OrderRequest, TradeResult, ArbitrageExecution, Market } from '../models/index.ts';

const log = createLogger('OrderExecutor');

export class OrderExecutionError extends Error {
  constructor(message: string, public readonly orderId?: string) {
    super(message);
    this.name = 'OrderExecutionError';
  }
}

// ============================================
// HMAC-SHA256 helper for CLOB API auth
// ============================================

async function buildClobHeaders(
  method: string,
  path: string,
  body?: string,
): Promise<Record<string, string>> {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const message = timestamp + method.toUpperCase() + path + (body ?? '');

  // HMAC-SHA256 using Web Crypto (works in Bun natively)
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    Uint8Array.from(atob(env.POLYMARKET_API_SECRET), (c) => c.charCodeAt(0)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  const signature = btoa(String.fromCharCode(...new Uint8Array(sig)));

  return {
    'Content-Type': 'application/json',
    'POLY-ADDRESS': env.POLYMARKET_PRIVATE_KEY
      ? new ethers.Wallet(env.POLYMARKET_PRIVATE_KEY).address
      : '',
    'POLY-SIGNATURE': signature,
    'POLY-TIMESTAMP': timestamp,
    'POLY-API-KEY': env.POLYMARKET_API_KEY,
    'POLY-PASSPHRASE': env.POLYMARKET_API_PASSPHRASE,
  };
}

/**
 * Handles order creation, signing, and execution against the CLOB API.
 */
export class OrderExecutor {
  private readonly wallet: ethers.Wallet;
  private readonly clobLimiter: RateLimiter;
  private readonly dryRun: boolean;

  constructor() {
    this.wallet = new ethers.Wallet(env.POLYMARKET_PRIVATE_KEY);
    this.dryRun = env.DRY_RUN;

    this.clobLimiter = new RateLimiter({
      maxTokens: CLOB_RATE_LIMIT,
      refillRate: CLOB_TOKENS_PER_SEC,
      label: 'clob-orders',
    });

    log.info(`OrderExecutor initialised. Dry run: ${this.dryRun}. Wallet: ${this.wallet.address}`);
  }

  /**
   * Execute an arbitrage opportunity: buy YES and NO.
   *
   * SAFETY: Uses sequential execution — buys YES first, then NO.
   * If the second order fails, it immediately tries to SELL the first
   * to unwind the position and minimize directional exposure.
   */
  async executeArbitrage(
    market: Market,
    sizePerSide: number,
    yesPrice: number,
    noPrice: number,
  ): Promise<ArbitrageExecution> {
    log.info(`Executing arbitrage on "${market.question}"`, {
      yesPrice,
      noPrice,
      sizePerSide,
      dryRun: this.dryRun,
    });

    const yesTokens = sizePerSide / yesPrice;
    const noTokens = sizePerSide / noPrice;

    const yesOrder: OrderRequest = {
      tokenId: market.yesTokenId,
      side: 'BUY',
      price: yesPrice,
      size: yesTokens,
      type: 'FOK',
    };

    const noOrder: OrderRequest = {
      tokenId: market.noTokenId,
      side: 'BUY',
      price: noPrice,
      size: noTokens,
      type: 'FOK',
    };

    // --- STEP 1: Execute YES order first ---
    let yesTradeResult: TradeResult;
    try {
      yesTradeResult = await this.executeWithTimeout(yesOrder, 'YES');
    } catch (err) {
      // YES failed — nothing to unwind, safe to abort
      yesTradeResult = this.errorToTradeResult(err, 'YES', yesPrice, yesTokens);
    }

    if (!yesTradeResult.success) {
      log.warn(`❌ YES order failed — aborting arbitrage (no exposure)`, {
        error: yesTradeResult.error,
      });

      return this.buildExecution(market, yesTradeResult, {
        orderId: `skipped-${Date.now()}-NO`,
        success: false,
        executedPrice: noPrice,
        executedSize: 0,
        fees: 0,
        timestamp: new Date(),
        error: 'Skipped — YES side failed',
      });
    }

    // --- STEP 2: YES succeeded → Execute NO order ---
    let noTradeResult: TradeResult;
    try {
      noTradeResult = await this.executeWithTimeout(noOrder, 'NO');
    } catch (err) {
      noTradeResult = this.errorToTradeResult(err, 'NO', noPrice, noTokens);
    }

    if (!noTradeResult.success) {
      // ⚠️ CRITICAL: YES filled but NO didn't → directional exposure!
      // Attempt to unwind by selling YES tokens immediately
      log.error(`🚨 NO order failed after YES filled — attempting to unwind YES position`, {
        yesTokensFilled: yesTradeResult.executedSize,
        noError: noTradeResult.error,
      });

      const unwindResult = await this.attemptUnwind(
        market.yesTokenId,
        yesTradeResult.executedSize,
        yesPrice,
        'YES',
      );

      if (unwindResult.success) {
        const loss = (yesTradeResult.executedSize * yesTradeResult.executedPrice)
          - (unwindResult.executedSize * unwindResult.executedPrice)
          + yesTradeResult.fees + unwindResult.fees;
        log.warn(`🔄 Unwind successful — limited loss: $${loss.toFixed(4)}`);
      } else {
        log.error(`🛑 Unwind FAILED — open directional position on YES side!`, {
          tokenId: market.yesTokenId,
          size: yesTradeResult.executedSize,
          error: unwindResult.error,
        });
      }

      return this.buildExecution(market, yesTradeResult, noTradeResult);
    }

    // --- STEP 3: Both filled → perfect arbitrage ---
    const execution = this.buildExecution(market, yesTradeResult, noTradeResult);

    log.info(`✅ Arbitrage executed successfully`, {
      marketId: market.id,
      totalInvested: execution.totalInvested.toFixed(4),
      expectedProfit: execution.expectedProfit.toFixed(4),
    });

    return execution;
  }

  /**
   * Attempt to unwind (sell) a position that was filled on one side only.
   * Uses a slightly lower price (1% discount) to increase fill probability.
   */
  private async attemptUnwind(
    tokenId: string,
    size: number,
    originalPrice: number,
    label: string,
  ): Promise<TradeResult> {
    // Sell at 1% below our buy price to maximize chance of fill
    const sellPrice = Math.max(0.01, originalPrice * 0.99);

    const unwindOrder: OrderRequest = {
      tokenId,
      side: 'SELL',
      price: sellPrice,
      size,
      type: 'FOK',
    };

    log.info(`🔄 Attempting unwind: SELL ${size.toFixed(2)} ${label} tokens at $${sellPrice.toFixed(4)}`);

    try {
      return await this.executeWithTimeout(unwindOrder, `UNWIND-${label}`);
    } catch (err) {
      return this.errorToTradeResult(err, `UNWIND-${label}`, sellPrice, size);
    }
  }

  /**
   * Build ArbitrageExecution from two trade results.
   */
  private buildExecution(
    market: Market,
    yesResult: TradeResult,
    noResult: TradeResult,
  ): ArbitrageExecution {
    const totalInvested = yesResult.executedSize * yesResult.executedPrice
      + noResult.executedSize * noResult.executedPrice;

    const payout = Math.min(yesResult.executedSize, noResult.executedSize);
    const totalFees = yesResult.fees + noResult.fees;

    return {
      marketId: market.id,
      question: market.question,
      yesOrder: yesResult,
      noOrder: noResult,
      totalInvested,
      expectedPayout: payout,
      expectedProfit: payout - totalInvested - totalFees,
      executedAt: new Date(),
    };
  }

  /**
   * Convert an error into a failed TradeResult.
   */
  private errorToTradeResult(err: unknown, label: string, price: number, size: number): TradeResult {
    const error = err instanceof Error ? err : new Error(String(err));
    log.error(`${label} order failed`, { error: error.message });

    return {
      orderId: `failed-${Date.now()}-${label}`,
      success: false,
      executedPrice: price,
      executedSize: size,
      fees: 0,
      timestamp: new Date(),
      error: error.message,
    };
  }

  /**
   * Execute a single order with timeout protection.
   */
  private async executeWithTimeout(order: OrderRequest, label: string): Promise<TradeResult> {
    return new Promise<TradeResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new OrderExecutionError(`${label} order timed out after ${ORDER_TIMEOUT_MS}ms`));
      }, ORDER_TIMEOUT_MS);

      this.executeOrder(order, label)
        .then((result) => {
          clearTimeout(timer);
          resolve(result);
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });
  }

  /**
   * Execute a single order against the CLOB API (or simulate in dry-run mode).
   */
  private async executeOrder(order: OrderRequest, label: string): Promise<TradeResult> {
    if (this.dryRun) {
      return this.simulateOrder(order, label);
    }

    return this.retryOrder(order, label);
  }

  /**
   * Simulate an order for dry-run / paper trading mode.
   */
  private simulateOrder(order: OrderRequest, label: string): TradeResult {
    const fees = calculateTakerFee(order.size * order.price);

    log.info(`🧪 [DRY RUN] Simulated ${label} order`, {
      tokenId: order.tokenId,
      side: order.side,
      price: order.price,
      size: order.size,
      fees: fees.toFixed(6),
    });

    return {
      orderId: `dry-run-${Date.now()}-${label}`,
      success: true,
      executedPrice: order.price,
      executedSize: order.size,
      fees,
      timestamp: new Date(),
    };
  }

  /**
   * Submit order to CLOB API with retry logic.
   */
  private async retryOrder(order: OrderRequest, label: string): Promise<TradeResult> {
    let lastError: Error | undefined;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        await this.clobLimiter.acquire();

        const signedPayload = await this.signOrder(order);
        const body = JSON.stringify(signedPayload);
        const headers = await buildClobHeaders('POST', '/order', body);

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);

        const response = await fetch(`${CLOB_API_BASE_URL}/order`, {
          method: 'POST',
          body,
          headers,
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (!response.ok) {
          throw new Error(`CLOB order API returned ${response.status}`);
        }

        const data = (await response.json()) as { orderID?: string; status?: string };
        const fees = calculateTakerFee(order.size * order.price);

        return {
          orderId: data.orderID ?? `unknown-${Date.now()}`,
          success: true,
          executedPrice: order.price,
          executedSize: order.size,
          fees,
          timestamp: new Date(),
        };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));

        if (attempt < MAX_RETRIES) {
          const delay = RETRY_DELAYS_MS[attempt] ?? 4_000;
          log.warn(`⚠️  ${label} order attempt ${attempt + 1} failed, retrying in ${delay}ms`, {
            error: lastError.message,
          });
          await Bun.sleep(delay);
        }
      }
    }

    return {
      orderId: `failed-${Date.now()}-${label}`,
      success: false,
      executedPrice: 0,
      executedSize: 0,
      fees: 0,
      timestamp: new Date(),
      error: lastError?.message ?? 'Unknown error',
    };
  }

  /**
   * Sign an order payload with the wallet's private key.
   *
   * Note: The actual signing format depends on Polymarket's CLOB specification.
   * This is a simplified version – consult the official SDK for production.
   */
  private async signOrder(order: OrderRequest): Promise<Record<string, unknown>> {
    const orderData = {
      tokenID: order.tokenId,
      side: order.side,
      price: order.price.toString(),
      size: order.size.toString(),
      type: order.type,
      timestamp: Math.floor(Date.now() / 1000).toString(),
      feeRateBps: '10', // 0.1% = 10 bps
      nonce: Date.now().toString(),
    };

    const message = JSON.stringify(orderData);
    const signature = await this.wallet.signMessage(message);

    return {
      ...orderData,
      signature,
      owner: this.wallet.address,
    };
  }

  destroy(): void {
    this.clobLimiter.destroy();
  }
}
