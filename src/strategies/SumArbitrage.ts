import { randomUUID } from 'node:crypto';
import { BaseStrategy } from './BaseStrategy.ts';
import { env } from '../config/environment.ts';
import { createLogger } from '../utils/logger.ts';
import {
  calculateOpportunityScore,
  calculateExpectedProfit,
  calculateExpectedROI,
  calculateLiquidityAtAsk,
  estimateSlippage,
  calculateTakerFee,
  bregmanDivergence,
  calculateOptimalSize,
} from '../utils/calculations.ts';
import type { Market, MarketOrderBooks, Opportunity } from '../models/index.ts';

const log = createLogger('SumArbitrage');

/**
 * Sum-of-Probabilities Arbitrage Strategy
 *
 * Detects opportunities where the sum of best bids on YES + NO deviates
 * from 1.00 by more than a configurable threshold (default 2.5%).
 *
 * When sum < 1.00:  Buy both sides → guaranteed profit at resolution.
 * When sum > 1.00:  Potential sell opportunity (not implemented in phase 1).
 */
export class SumArbitrage extends BaseStrategy {
  readonly name = 'SumArbitrage';

  private readonly threshold: number;
  private readonly maxPositionSize: number;
  private readonly minLiquidityPerSide: number;
  private readonly maxSlippageBps: number;

  constructor(options?: {
    threshold?: number;
    maxPositionSize?: number;
    minLiquidityPerSide?: number;
    maxSlippageBps?: number;
  }) {
    super();
    this.threshold = options?.threshold ?? env.OPPORTUNITY_THRESHOLD;
    this.maxPositionSize = options?.maxPositionSize ?? env.MAX_POSITION_SIZE;
    this.minLiquidityPerSide = options?.minLiquidityPerSide ?? Math.max(20, env.MAX_POSITION_SIZE * 2);
    this.maxSlippageBps = options?.maxSlippageBps ?? 50; // 0.5%
  }

  async detectOpportunity(
    market: Market,
    orderBooks: MarketOrderBooks,
  ): Promise<Opportunity | null> {
    const { yes: yesBook, no: noBook } = orderBooks;

    // --- Step 1: Get best asks (= cheapest price to BUY each token) ---
    const bestAskYes = yesBook.bestAsk;
    const bestAskNo = noBook.bestAsk;

    // Must have valid asks on both sides (bestAsk defaults to 1.0 if no sellers)
    if (bestAskYes >= 1.0 || bestAskNo >= 1.0) {
      return null;
    }

    // --- Step 2: Calculate opportunity score ---
    // To buy both sides: total cost = bestAskYes + bestAskNo
    // If sum < 1.00 → guaranteed profit (both resolve to $1.00 combined)
    const sumOfAsks = bestAskYes + bestAskNo;
    const score = calculateOpportunityScore(bestAskYes, bestAskNo);

    // Only interested when sum < 1.00 (buy both sides cheap)
    if (sumOfAsks >= 1.0 || score < this.threshold) {
      return null;
    }

    log.debug(`Potential opportunity on "${market.question}": YES ask=${bestAskYes} NO ask=${bestAskNo} sum=${sumOfAsks.toFixed(4)} score=${score.toFixed(4)}`);

    // --- Step 3: Validate liquidity at the ask side (available to buy) ---
    const yesLiquidityAtAsk = calculateLiquidityAtAsk(yesBook, 5);
    const noLiquidityAtAsk = calculateLiquidityAtAsk(noBook, 5);

    if (yesLiquidityAtAsk < this.minLiquidityPerSide) {
      log.debug(`Skipping: YES ask liquidity too low ($${yesLiquidityAtAsk.toFixed(2)})`);
      return null;
    }

    if (noLiquidityAtAsk < this.minLiquidityPerSide) {
      log.debug(`Skipping: NO ask liquidity too low ($${noLiquidityAtAsk.toFixed(2)})`);
      return null;
    }

    // --- Step 4: Calculate optimal size ---
    const recommendedSize = calculateOptimalSize(
      this.maxPositionSize,
      yesLiquidityAtAsk,
      noLiquidityAtAsk,
    );

    if (recommendedSize < 2) {
      log.debug(`Skipping: recommended size too small ($${recommendedSize.toFixed(2)})`);
      return null;
    }

    // --- Step 5: Estimate slippage ---
    // We're BUYING, so we walk the ASKS (sell orders) to see price impact
    const yesTokensNeeded = recommendedSize / bestAskYes;
    const noTokensNeeded = recommendedSize / bestAskNo;

    const yesSlippage = estimateSlippage(yesBook.asks, yesTokensNeeded);
    const noSlippage = estimateSlippage(noBook.asks, noTokensNeeded);

    if (yesSlippage > this.maxSlippageBps / 10_000 || noSlippage > this.maxSlippageBps / 10_000) {
      log.debug(`Skipping: slippage too high (YES=${(yesSlippage * 10_000).toFixed(1)}bps NO=${(noSlippage * 10_000).toFixed(1)}bps)`);
      return null;
    }

    // --- Step 6: Calculate profit ---
    const expectedProfit = calculateExpectedProfit(bestAskYes, bestAskNo, recommendedSize);
    const expectedROI = calculateExpectedROI(bestAskYes, bestAskNo, recommendedSize);
    const estimatedFees = calculateTakerFee(recommendedSize * 2);
    const bregmanScore = bregmanDivergence(bestAskYes, bestAskNo);

    if (expectedProfit <= 0) {
      log.debug(`Skipping: expected profit is negative ($${expectedProfit.toFixed(4)})`);
      return null;
    }

    const opportunity: Opportunity = {
      id: randomUUID(),
      market,
      bestAskYes,
      bestAskNo,
      sumOfAsks,
      score,
      bregmanScore,
      yesLiquidityAtAsk,
      noLiquidityAtAsk,
      yesSlippage,
      noSlippage,
      estimatedFees,
      expectedProfit,
      expectedROI,
      recommendedSize,
      detectedAt: new Date(),
      orderBooks,
    };

    log.info(`🎯 Opportunity detected!`, {
      market: market.question,
      askYes: bestAskYes.toFixed(4),
      askNo: bestAskNo.toFixed(4),
      sumOfAsks: sumOfAsks.toFixed(4),
      score: score.toFixed(4),
      expectedProfit: `$${expectedProfit.toFixed(2)}`,
      expectedROI: `${expectedROI.toFixed(2)}%`,
      size: `$${recommendedSize.toFixed(2)}/side`,
    });

    return opportunity;
  }

  /**
   * Extra validation before execution: verify the opportunity is still
   * worth taking given fees, slippage, and minimum profit requirements.
   */
  override async validateBeforeExecution(opportunity: Opportunity): Promise<boolean> {
    // Minimum profit: at least 0.25% of total invested (scales with position size)
    // $10/side → min $0.05 | $100/side → min $0.50 | $500/side → min $2.50
    const totalInvested = opportunity.recommendedSize * 2;
    const minProfit = Math.max(0.05, totalInvested * 0.0025);

    if (opportunity.expectedProfit < minProfit) {
      log.info(`Skipping execution: profit too low ($${opportunity.expectedProfit.toFixed(2)} < $${minProfit.toFixed(2)})`);
      return false;
    }

    // Minimum 0.5% ROI
    if (opportunity.expectedROI < 0.5) {
      log.info(`Skipping execution: ROI too low (${opportunity.expectedROI.toFixed(2)}%)`);
      return false;
    }

    return true;
  }
}
