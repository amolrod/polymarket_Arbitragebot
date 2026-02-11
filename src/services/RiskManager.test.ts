import { describe, it, expect, mock } from 'bun:test';
import type { Opportunity, Market, MarketOrderBooks } from '../models/index.ts';

// Mock the env module before importing RiskManager
mock.module('../config/environment.ts', () => ({
  env: {
    MAX_OPEN_POSITIONS: 3,
    MAX_POSITION_SIZE: 100,
    STOP_LOSS_PERCENT: 5,
    MAX_CONSECUTIVE_ERRORS: 3,
    LOG_LEVEL: 'error',
    ALERT_WEBHOOK_URL: '',
  },
}));

import { RiskManager } from './RiskManager.ts';

function createMockOpportunity(overrides?: Partial<Opportunity>): Opportunity {
  const market: Market = {
    id: 'test-market',
    question: 'Test?',
    active: true,
    closed: false,
    endDate: new Date(),
    yesTokenId: 'yes-token',
    noTokenId: 'no-token',
    liquidity: 10000,
    volume: 50000,
    yesPrice: 0.48,
    noPrice: 0.48,
  };

  const orderBooks: MarketOrderBooks = {
    marketId: 'test-market',
    yes: { tokenId: 'yes', bids: [], asks: [], bestBid: 0.48, bestAsk: 0.52, timestamp: new Date() },
    no: { tokenId: 'no', bids: [], asks: [], bestBid: 0.48, bestAsk: 0.52, timestamp: new Date() },
  };

  return {
    id: 'opp-1',
    market,
    bestAskYes: 0.48,
    bestAskNo: 0.48,
    sumOfAsks: 0.96,
    score: 0.04,
    bregmanScore: 0.001,
    yesLiquidityAtAsk: 500,
    noLiquidityAtAsk: 500,
    yesSlippage: 0.001,
    noSlippage: 0.001,
    estimatedFees: 0.20,
    expectedProfit: 8.0,
    expectedROI: 4.0,
    recommendedSize: 100,
    detectedAt: new Date(),
    orderBooks,
    ...overrides,
  };
}

describe('RiskManager', () => {
  it('should allow a valid trade', () => {
    const rm = new RiskManager(1000);
    const result = rm.validateTrade(createMockOpportunity());
    expect(result.allowed).toBe(true);
  });

  it('should block when max positions reached', () => {
    const rm = new RiskManager(1000);
    rm.recordTradeOpened(100);
    rm.recordTradeOpened(100);
    rm.recordTradeOpened(100);

    const result = rm.validateTrade(createMockOpportunity());
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('Max open positions');
  });

  it('should activate circuit breaker on consecutive errors', () => {
    const rm = new RiskManager(1000);
    rm.recordError();
    rm.recordError();
    rm.recordError();

    expect(rm.getState().circuitBreakerActive).toBe(true);

    const result = rm.validateTrade(createMockOpportunity());
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('Circuit breaker');
  });

  it('should reset errors on successful trade', () => {
    const rm = new RiskManager(1000);
    rm.recordError();
    rm.recordError();
    rm.recordTradeOpened(50);
    expect(rm.getState().consecutiveErrors).toBe(0);
  });

  it('should track PnL', () => {
    const rm = new RiskManager(1000);
    rm.recordTradeOpened(100);
    rm.recordTradeClosed(8, 100);
    expect(rm.getState().totalPnL).toBeCloseTo(8);
    expect(rm.getState().openPositions).toBe(0);
  });

  it('should trigger stop-loss', () => {
    const rm = new RiskManager(1000);
    // Simulate a big loss
    rm.recordTradeOpened(100);
    rm.recordTradeClosed(-60, 100); // 6% loss

    const result = rm.validateTrade(createMockOpportunity());
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('Stop-loss');
  });
});
