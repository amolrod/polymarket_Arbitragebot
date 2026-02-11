import { describe, it, expect, beforeEach, mock } from 'bun:test';
import type { Market, MarketOrderBooks, OrderBook, ParsedLevel } from '../models/index.ts';

// Mock env
mock.module('../config/environment.ts', () => ({
  env: {
    OPPORTUNITY_THRESHOLD: 0.025,
    MAX_POSITION_SIZE: 100,
    LOG_LEVEL: 'error',
    ALERT_WEBHOOK_URL: '',
  },
}));

import { SumArbitrage } from './SumArbitrage.ts';

function createOrderBook(
  tokenId: string,
  bestAsk: number,
  askSize: number = 500,
): OrderBook {
  const bestBid = bestAsk - 0.02;
  const bids: ParsedLevel[] = [
    { price: bestBid, size: askSize },
    { price: bestBid - 0.01, size: askSize * 2 },
    { price: bestBid - 0.02, size: askSize * 3 },
  ];

  const asks: ParsedLevel[] = [
    { price: bestAsk, size: askSize },
    { price: bestAsk + 0.01, size: askSize * 2 },
    { price: bestAsk + 0.02, size: askSize * 3 },
  ];

  return {
    tokenId,
    bids,
    asks,
    bestBid,
    bestAsk,
    timestamp: new Date(),
  };
}

function createMarket(overrides?: Partial<Market>): Market {
  return {
    id: 'test-market',
    question: 'Will it happen?',
    active: true,
    closed: false,
    endDate: new Date('2026-12-31'),
    yesTokenId: 'yes-token',
    noTokenId: 'no-token',
    liquidity: 10000,
    volume: 50000,
    yesPrice: 0.48,
    noPrice: 0.48,
    ...overrides,
  };
}

describe('SumArbitrage', () => {
  let strategy: SumArbitrage;

  beforeEach(() => {
    strategy = new SumArbitrage({
      threshold: 0.025,
      maxPositionSize: 100,
      minLiquidityPerSide: 50,
    });
  });

  it('should detect opportunity when sum < 1.0 - threshold', async () => {
    const market = createMarket();
    const orderBooks: MarketOrderBooks = {
      marketId: market.id,
      yes: createOrderBook('yes-token', 0.47, 500),
      no: createOrderBook('no-token', 0.47, 500),
    };

    const opp = await strategy.detectOpportunity(market, orderBooks);

    expect(opp).not.toBeNull();
    expect(opp!.score).toBeGreaterThan(0.025);
    expect(opp!.sumOfAsks).toBeLessThan(1.0);
    expect(opp!.expectedProfit).toBeGreaterThan(0);
  });

  it('should NOT detect when sum ≈ 1.0', async () => {
    const market = createMarket();
    const orderBooks: MarketOrderBooks = {
      marketId: market.id,
      yes: createOrderBook('yes-token', 0.50, 500),
      no: createOrderBook('no-token', 0.50, 500),
    };

    const opp = await strategy.detectOpportunity(market, orderBooks);
    expect(opp).toBeNull();
  });

  it('should NOT detect when sum > 1.0', async () => {
    const market = createMarket();
    const orderBooks: MarketOrderBooks = {
      marketId: market.id,
      yes: createOrderBook('yes-token', 0.55, 500),
      no: createOrderBook('no-token', 0.55, 500),
    };

    const opp = await strategy.detectOpportunity(market, orderBooks);
    expect(opp).toBeNull();
  });

  it('should skip markets with no bids', async () => {
    const market = createMarket();
    const emptyBook: OrderBook = {
      tokenId: 'yes-token',
      bids: [],
      asks: [],
      bestBid: 0,
      bestAsk: 1,
      timestamp: new Date(),
    };

    const orderBooks: MarketOrderBooks = {
      marketId: market.id,
      yes: emptyBook,
      no: createOrderBook('no-token', 0.48, 500),
    };

    const opp = await strategy.detectOpportunity(market, orderBooks);
    expect(opp).toBeNull();
  });

  it('should skip markets with low liquidity', async () => {
    const market = createMarket();
    const orderBooks: MarketOrderBooks = {
      marketId: market.id,
      yes: createOrderBook('yes-token', 0.47, 5), // Very low liquidity
      no: createOrderBook('no-token', 0.47, 500),
    };

    const opp = await strategy.detectOpportunity(market, orderBooks);
    expect(opp).toBeNull();
  });

  it('validateBeforeExecution should reject low-profit opportunities', async () => {
    const market = createMarket();
    const orderBooks: MarketOrderBooks = {
      marketId: market.id,
      yes: createOrderBook('yes-token', 0.47, 500),
      no: createOrderBook('no-token', 0.47, 500),
    };

    const opp = await strategy.detectOpportunity(market, orderBooks);
    if (opp) {
      // Force a low-profit and low-ROI scenario
      opp.expectedProfit = 0.01;
      opp.expectedROI = 0.05;
      const valid = await strategy.validateBeforeExecution(opp);
      expect(valid).toBe(false);
    }
  });
});
