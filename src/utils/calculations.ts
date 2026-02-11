import type { OrderBook, ParsedLevel } from '../models/index.ts';
import { TAKER_FEE_RATE } from '../config/constants.ts';

/**
 * Calculate taker fee for a given trade amount.
 * Polymarket charges 0.1% taker fee.
 */
export function calculateTakerFee(amount: number): number {
  return amount * TAKER_FEE_RATE;
}

/**
 * Estimate slippage for a given order size by walking the orderbook.
 *
 * Returns the volume-weighted average price (VWAP) minus the best price.
 * A positive value means you pay more (for buys) or receive less (for sells).
 *
 * @param levels - The side of the book to walk (bids for sells, asks for buys)
 * @param size - The notional size in tokens
 * @returns Estimated slippage as an absolute price difference
 */
export function estimateSlippage(levels: ParsedLevel[], size: number): number {
  if (levels.length === 0 || size <= 0) return Infinity;

  let remaining = size;
  let totalCost = 0;
  const bestPrice = levels[0]?.price ?? 0;

  for (const level of levels) {
    const fillSize = Math.min(remaining, level.size);
    totalCost += fillSize * level.price;
    remaining -= fillSize;

    if (remaining <= 0) break;
  }

  // If orderbook doesn't have enough depth
  if (remaining > 0) return Infinity;

  const vwap = totalCost / size;
  return Math.abs(vwap - bestPrice);
}

/**
 * Calculate the available liquidity (in USD) at the best bid level
 * or across the top N levels of the book.
 */
export function calculateLiquidityAtBid(book: OrderBook, levels: number = 3): number {
  return book.bids
    .slice(0, levels)
    .reduce((sum, level) => sum + level.size * level.price, 0);
}

/**
 * Calculate the available liquidity (in USD) at the ask side — i.e.
 * how much USD-worth of tokens we can BUY from existing sellers.
 */
export function calculateLiquidityAtAsk(book: OrderBook, levels: number = 3): number {
  return book.asks
    .slice(0, levels)
    .reduce((sum, level) => sum + level.size * level.price, 0);
}

/**
 * Calculate expected profit from a sum-of-probabilities arbitrage.
 *
 * Buy YES at yesPrice, buy NO at noPrice.
 * One side always resolves to $1.00 per token.
 *
 * @param yesPrice - Price per YES token
 * @param noPrice - Price per NO token
 * @param sizePerSide - USD amount invested per side
 * @returns Expected net profit after taker fees on both sides
 */
export function calculateExpectedProfit(
  yesPrice: number,
  noPrice: number,
  sizePerSide: number,
): number {
  const totalInvested = sizePerSide * 2;

  // Tokens acquired per side
  const yesTokens = sizePerSide / yesPrice;
  const noTokens = sizePerSide / noPrice;

  // The winning side resolves at $1.00 per token
  // Worst case payout is whichever side has fewer tokens
  const payout = Math.min(yesTokens, noTokens);

  // Fees on entry (buying both sides)
  const entryFees = calculateTakerFee(totalInvested);

  // Net profit
  return payout - totalInvested - entryFees;
}

/**
 * Calculate the expected ROI as a percentage.
 */
export function calculateExpectedROI(
  yesPrice: number,
  noPrice: number,
  sizePerSide: number,
): number {
  const profit = calculateExpectedProfit(yesPrice, noPrice, sizePerSide);
  const totalInvested = sizePerSide * 2;
  return (profit / totalInvested) * 100;
}

/**
 * Bregman divergence between two probability distributions.
 *
 * Uses KL-divergence variant: D(p || q) = p * ln(p/q) + (1-p) * ln((1-p)/(1-q))
 *
 * In our context:
 *   p = 0.5 (fair coin – our "reference" distribution)
 *   q = normalised market probability
 *
 * A higher divergence indicates a bigger mispricing.
 *
 * @param marketYes - Market-implied YES probability (from bid)
 * @param marketNo  - Market-implied NO probability (from bid)
 */
export function bregmanDivergence(marketYes: number, marketNo: number): number {
  // Normalise so they sum to 1
  const total = marketYes + marketNo;
  if (total <= 0) return Infinity;

  const qYes = marketYes / total;
  const qNo = marketNo / total;

  // Reference distribution is uniform: p = 0.5
  const p = 0.5;

  // Clamp to avoid log(0)
  const safeQ = (v: number) => Math.max(v, 1e-10);

  const kl =
    p * Math.log(p / safeQ(qYes)) +
    (1 - p) * Math.log((1 - p) / safeQ(qNo));

  return Math.max(0, kl);
}

/**
 * Calculate the opportunity score: |1.00 - (bidYes + bidNo)|
 */
export function calculateOpportunityScore(bidYes: number, bidNo: number): number {
  return Math.abs(1.0 - (bidYes + bidNo));
}

/**
 * Calculate optimal position size given max exposure and available liquidity.
 */
export function calculateOptimalSize(
  maxPositionSize: number,
  yesLiquidity: number,
  noLiquidity: number,
): number {
  // Take the minimum of our max size and 50% of available liquidity on each side
  const maxByLiquidity = Math.min(yesLiquidity * 0.5, noLiquidity * 0.5);
  return Math.min(maxPositionSize, maxByLiquidity);
}
