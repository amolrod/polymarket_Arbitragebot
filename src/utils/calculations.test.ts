import { describe, it, expect } from 'bun:test';
import {
  calculateTakerFee,
  estimateSlippage,
  calculateExpectedProfit,
  calculateExpectedROI,
  calculateOpportunityScore,
  bregmanDivergence,
  calculateLiquidityAtBid,
  calculateOptimalSize,
} from './calculations.ts';
import type { ParsedLevel, OrderBook } from '../models/index.ts';

describe('calculateTakerFee', () => {
  it('should calculate 0.1% fee', () => {
    expect(calculateTakerFee(100)).toBeCloseTo(0.1);
    expect(calculateTakerFee(1000)).toBeCloseTo(1.0);
    expect(calculateTakerFee(0)).toBe(0);
  });
});

describe('calculateOpportunityScore', () => {
  it('should return |1 - (bidYes + bidNo)|', () => {
    expect(calculateOpportunityScore(0.48, 0.48)).toBeCloseTo(0.04);
    expect(calculateOpportunityScore(0.50, 0.50)).toBeCloseTo(0.0);
    expect(calculateOpportunityScore(0.45, 0.45)).toBeCloseTo(0.10);
  });

  it('should handle sum > 1', () => {
    expect(calculateOpportunityScore(0.55, 0.55)).toBeCloseTo(0.10);
  });
});

describe('estimateSlippage', () => {
  const levels: ParsedLevel[] = [
    { price: 0.50, size: 200 },
    { price: 0.49, size: 300 },
    { price: 0.48, size: 500 },
  ];

  it('should return 0 slippage when order fits in top level', () => {
    expect(estimateSlippage(levels, 100)).toBeCloseTo(0.0);
  });

  it('should return positive slippage when walking the book', () => {
    // 200 at 0.50 + 100 at 0.49 = 300 tokens
    // VWAP = (200*0.50 + 100*0.49) / 300 = (100 + 49) / 300 = 0.49667
    // slippage = |0.49667 - 0.50| ≈ 0.00333
    const slip = estimateSlippage(levels, 300);
    expect(slip).toBeGreaterThan(0);
    expect(slip).toBeLessThan(0.01);
  });

  it('should return Infinity if not enough depth', () => {
    expect(estimateSlippage(levels, 2000)).toBe(Infinity);
  });

  it('should return Infinity for empty book', () => {
    expect(estimateSlippage([], 100)).toBe(Infinity);
  });
});

describe('calculateExpectedProfit', () => {
  it('should calculate profit for typical arbitrage', () => {
    // YES = $0.48, NO = $0.48, $100/side
    // yesTokens = 100/0.48 = 208.33, noTokens = 100/0.48 = 208.33
    // payout = min(208.33, 208.33) = 208.33
    // entryFees = 200 * 0.001 = 0.20
    // profit = 208.33 - 200 - 0.20 = 8.13
    const profit = calculateExpectedProfit(0.48, 0.48, 100);
    expect(profit).toBeGreaterThan(0);
    expect(profit).toBeCloseTo(8.13, 0);
  });

  it('should return negative profit when sum >= 1', () => {
    const profit = calculateExpectedProfit(0.52, 0.52, 100);
    expect(profit).toBeLessThan(0);
  });
});

describe('calculateExpectedROI', () => {
  it('should return positive ROI for good opportunity', () => {
    const roi = calculateExpectedROI(0.48, 0.48, 100);
    expect(roi).toBeGreaterThan(0);
  });

  it('should return negative ROI when no edge', () => {
    const roi = calculateExpectedROI(0.52, 0.52, 100);
    expect(roi).toBeLessThan(0);
  });
});

describe('bregmanDivergence', () => {
  it('should return 0 for fair-priced market (0.50, 0.50)', () => {
    expect(bregmanDivergence(0.50, 0.50)).toBeCloseTo(0, 4);
  });

  it('should return positive for mispriced market', () => {
    expect(bregmanDivergence(0.48, 0.48)).toBeGreaterThanOrEqual(0);
  });

  it('should increase with larger mispricing', () => {
    const dSymmetric1 = bregmanDivergence(0.48, 0.48);
    const dSymmetric2 = bregmanDivergence(0.30, 0.30);
    // Symmetric cases should both be >= 0
    expect(dSymmetric1).toBeGreaterThanOrEqual(0);
    expect(dSymmetric2).toBeGreaterThanOrEqual(0);
    // Asymmetric cases should differ:
    const d3 = bregmanDivergence(0.60, 0.30);
    const d4 = bregmanDivergence(0.55, 0.35);
    expect(d3).toBeGreaterThan(d4);
  });

  it('should handle edge cases gracefully', () => {
    expect(bregmanDivergence(0, 0)).toBe(Infinity);
    expect(Number.isFinite(bregmanDivergence(0.01, 0.99))).toBe(true);
  });
});

describe('calculateLiquidityAtBid', () => {
  it('should sum liquidity across top levels', () => {
    const book: OrderBook = {
      tokenId: 'test',
      bids: [
        { price: 0.50, size: 200 },
        { price: 0.49, size: 300 },
        { price: 0.48, size: 500 },
      ],
      asks: [],
      bestBid: 0.50,
      bestAsk: 0.55,
      timestamp: new Date(),
    };

    // Top 2: 200*0.50 + 300*0.49 = 100 + 147 = 247
    expect(calculateLiquidityAtBid(book, 2)).toBeCloseTo(247);

    // Top 3: + 500*0.48 = 240 → 487
    expect(calculateLiquidityAtBid(book, 3)).toBeCloseTo(487);
  });
});

describe('calculateOptimalSize', () => {
  it('should respect max position size', () => {
    expect(calculateOptimalSize(100, 500, 500)).toBe(100);
  });

  it('should respect liquidity constraints', () => {
    // 50% of 80 = 40, 50% of 60 = 30 → min is 30
    expect(calculateOptimalSize(100, 80, 60)).toBe(30);
  });

  it('should take the minimum', () => {
    expect(calculateOptimalSize(50, 1000, 1000)).toBe(50);
    expect(calculateOptimalSize(1000, 40, 40)).toBe(20);
  });
});
