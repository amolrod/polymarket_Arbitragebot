import {
  GAMMA_API_BASE_URL,
  CLOB_API_BASE_URL,
  GAMMA_TOKENS_PER_SEC,
  CLOB_TOKENS_PER_SEC,
  GAMMA_RATE_LIMIT,
  CLOB_RATE_LIMIT,
  HTTP_TIMEOUT_MS,
  MAX_RETRIES,
  RETRY_DELAYS_MS,
  RATE_LIMIT_PAUSE_MS,
  MARKETS_PAGE_SIZE,
} from '../config/constants.ts';
import { env } from '../config/environment.ts';
import { RateLimiter } from './RateLimiter.ts';
import { createLogger } from '../utils/logger.ts';
import { parseGammaMarket } from '../utils/validation.ts';
import type {
  Market,
  OrderBook,
  ParsedLevel,
  MarketOrderBooks,
  RawOrderBook,
  GammaMarket,
} from '../models/index.ts';

const log = createLogger('PolymarketAPI');

// ============================================
// Custom errors
// ============================================

export class APIError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly responseBody?: unknown,
  ) {
    super(message);
    this.name = 'APIError';
  }
}

export class AuthenticationError extends APIError {
  constructor(message: string, statusCode: number) {
    super(message, statusCode);
    this.name = 'AuthenticationError';
  }
}

// ============================================
// Helper: fetch with timeout (AbortController)
// ============================================

async function fetchWithTimeout(
  url: string,
  init?: RequestInit & { timeout?: number },
): Promise<Response> {
  const timeout = init?.timeout ?? HTTP_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

// ============================================
// PolymarketAPI Service
// ============================================

export class PolymarketAPI {
  private readonly gammaLimiter: RateLimiter;
  private readonly clobLimiter: RateLimiter;

  constructor() {
    this.gammaLimiter = new RateLimiter({
      maxTokens: GAMMA_RATE_LIMIT,
      refillRate: GAMMA_TOKENS_PER_SEC,
      label: 'gamma',
    });

    this.clobLimiter = new RateLimiter({
      maxTokens: CLOB_RATE_LIMIT,
      refillRate: CLOB_TOKENS_PER_SEC,
      label: 'clob',
    });
  }

  // ------------------------------------------
  // Gamma API – Market Discovery
  // ------------------------------------------

  async fetchActiveMarkets(minLiquidity: number = env.MIN_LIQUIDITY): Promise<Market[]> {
    const allMarkets: Market[] = [];
    let offset = 0;
    let hasMore = true;
    const maxPages = env.MAX_SCAN_PAGES; // configurable via MAX_SCAN_PAGES env var
    let page = 0;

    log.info(`Fetching active markets with min liquidity $${minLiquidity}...`);

    while (hasMore && page < maxPages) {
      const rawMarkets = await this.retryWithBackoff(
        () => this.fetchMarketsPage(offset, MARKETS_PAGE_SIZE, minLiquidity),
        'fetchMarketsPage',
      );

      if (!rawMarkets || rawMarkets.length === 0) {
        hasMore = false;
        break;
      }

      for (const raw of rawMarkets) {
        const market = parseGammaMarket(raw);
        if (market && market.active && !market.closed && market.liquidity >= minLiquidity) {
          allMarkets.push(market);
        }
      }

      // If this page returned markets below our liquidity threshold, stop
      // (results are sorted by liquidity descending)
      const lastRaw = rawMarkets[rawMarkets.length - 1] as Record<string, unknown> | undefined;
      const lastLiquidity = Number(lastRaw?.liquidityNum ?? lastRaw?.liquidity ?? 0);
      if (lastLiquidity < minLiquidity) {
        hasMore = false;
        break;
      }

      offset += MARKETS_PAGE_SIZE;
      hasMore = rawMarkets.length === MARKETS_PAGE_SIZE;
      page++;
    }

    log.info(`Found ${allMarkets.length} active markets above $${minLiquidity} liquidity`);
    return allMarkets;
  }

  private async fetchMarketsPage(
    offset: number,
    limit: number,
    _minLiquidity: number,
  ): Promise<GammaMarket[]> {
    await this.gammaLimiter.acquire();

    const params = new URLSearchParams({
      active: 'true',
      closed: 'false',
      limit: String(limit),
      offset: String(offset),
      order: 'liquidityNum',
      ascending: 'false',
    });

    const res = await fetchWithTimeout(
      `${GAMMA_API_BASE_URL}/markets?${params}`,
      { timeout: 15_000 },
    );

    if (!res.ok) {
      throw new APIError(`Gamma API error`, res.status, await res.text());
    }

    return (await res.json()) as GammaMarket[];
  }

  // ------------------------------------------
  // CLOB API – Orderbook
  // ------------------------------------------

  async fetchOrderBook(tokenId: string): Promise<OrderBook> {
    const raw = await this.retryWithBackoff(
      () => this.fetchRawOrderBook(tokenId),
      `fetchOrderBook(${tokenId})`,
    );

    return this.parseOrderBook(tokenId, raw);
  }

  async fetchMarketOrderBooks(market: Market): Promise<MarketOrderBooks> {
    const [yesBook, noBook] = await Promise.all([
      this.fetchOrderBook(market.yesTokenId),
      this.fetchOrderBook(market.noTokenId),
    ]);

    return { marketId: market.id, yes: yesBook, no: noBook };
  }

  private async fetchRawOrderBook(tokenId: string): Promise<RawOrderBook> {
    await this.clobLimiter.acquire();

    const params = new URLSearchParams({ token_id: tokenId });
    // /book is a public endpoint — no auth required
    const res = await fetchWithTimeout(`${CLOB_API_BASE_URL}/book?${params}`);

    if (!res.ok) {
      throw new APIError(`CLOB API error`, res.status, await res.text());
    }

    return (await res.json()) as RawOrderBook;
  }

  private parseOrderBook(tokenId: string, raw: RawOrderBook): OrderBook {
    const parseLevels = (levels: Array<{ price: string; size: string }>): ParsedLevel[] =>
      levels
        .map((l) => ({
          price: parseFloat(l.price),
          size: parseFloat(l.size),
        }))
        .filter((l) => Number.isFinite(l.price) && Number.isFinite(l.size) && l.size > 0)
        .sort((a, b) => b.price - a.price);

    const bids = parseLevels(raw.bids ?? []);
    const asks = parseLevels(raw.asks ?? []).sort((a, b) => a.price - b.price);

    return {
      tokenId,
      bids,
      asks,
      bestBid: bids[0]?.price ?? 0,
      bestAsk: asks[0]?.price ?? 1,
      timestamp: new Date(raw.timestamp ?? Date.now()),
    };
  }

  // ------------------------------------------
  // Retry with exponential backoff
  // ------------------------------------------

  private async retryWithBackoff<T>(
    fn: () => Promise<T>,
    label: string,
  ): Promise<T> {
    let lastError: Error | undefined;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        return await fn();
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));

        const statusCode = err instanceof APIError ? err.statusCode : undefined;

        // Authentication error → critical, don't retry
        if (statusCode === 401 || statusCode === 403) {
          log.error(`🔒 Authentication error on ${label}: ${statusCode}`);
          throw new AuthenticationError(`Authentication failed: ${statusCode}`, statusCode);
        }

        // 404 → resource doesn't exist on CLOB, retrying won't help
        if (statusCode === 404) {
          log.debug(`🚫 ${label} returned 404 — token not on CLOB, skipping`);
          throw lastError;
        }

        // Rate limited → pause longer
        if (statusCode === 429) {
          log.warn(`⏳ Rate limited on ${label}, pausing ${RATE_LIMIT_PAUSE_MS}ms`);
          await Bun.sleep(RATE_LIMIT_PAUSE_MS);
          continue;
        }

        // Other errors → exponential backoff
        if (attempt < MAX_RETRIES) {
          const delay = RETRY_DELAYS_MS[attempt] ?? 4_000;
          log.warn(
            `⚠️  ${label} attempt ${attempt + 1}/${MAX_RETRIES} failed (${statusCode ?? 'network'}), retrying in ${delay}ms`,
            { error: lastError.message },
          );
          await Bun.sleep(delay);
        }
      }
    }

    log.error(`❌ ${label} failed after ${MAX_RETRIES} retries`, { error: lastError?.message });
    throw lastError ?? new Error(`${label} failed`);
  }

  // ------------------------------------------
  // Cleanup
  // ------------------------------------------

  destroy(): void {
    this.gammaLimiter.destroy();
    this.clobLimiter.destroy();
  }
}
