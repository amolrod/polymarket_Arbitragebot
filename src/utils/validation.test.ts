import { describe, it, expect } from 'bun:test';
import { parseGammaMarket, isValidPrice, isValidSize, isOrderBookValid } from './validation.ts';

describe('parseGammaMarket', () => {
  const validRaw = {
    id: 'market-1',
    question: 'Will Team A win?',
    description: 'A test market',
    active: true,
    closed: false,
    end_date_iso: '2026-12-31T00:00:00Z',
    clob_token_ids: 'token-yes-123,token-no-456',
    liquidity: 10000,
    volume: 50000,
    outcome_prices: '[0.48, 0.52]',
    outcomes: '["Yes","No"]',
  };

  it('should parse a valid Gamma market', () => {
    const market = parseGammaMarket(validRaw);
    expect(market).not.toBeNull();
    expect(market!.id).toBe('market-1');
    expect(market!.question).toBe('Will Team A win?');
    expect(market!.yesTokenId).toBe('token-yes-123');
    expect(market!.noTokenId).toBe('token-no-456');
    expect(market!.yesPrice).toBeCloseTo(0.48);
    expect(market!.noPrice).toBeCloseTo(0.52);
    expect(market!.liquidity).toBe(10000);
    expect(market!.active).toBe(true);
  });

  it('should return null for missing required fields', () => {
    expect(parseGammaMarket({})).toBeNull();
    expect(parseGammaMarket({ id: 'x' })).toBeNull();
  });

  it('should return null for only one token id', () => {
    const raw = { ...validRaw, clob_token_ids: 'single-token' };
    expect(parseGammaMarket(raw)).toBeNull();
  });

  it('should handle malformed outcome_prices gracefully', () => {
    const raw = { ...validRaw, outcome_prices: 'not-json' };
    const market = parseGammaMarket(raw);
    expect(market).not.toBeNull();
    expect(market!.yesPrice).toBe(0);
    expect(market!.noPrice).toBe(0);
  });

  it('should return null for non-object input', () => {
    expect(parseGammaMarket(null)).toBeNull();
    expect(parseGammaMarket(42)).toBeNull();
    expect(parseGammaMarket('string')).toBeNull();
  });
});

describe('isValidPrice', () => {
  it('should accept prices in [0, 1]', () => {
    expect(isValidPrice(0)).toBe(true);
    expect(isValidPrice(0.5)).toBe(true);
    expect(isValidPrice(1)).toBe(true);
  });

  it('should reject invalid prices', () => {
    expect(isValidPrice(-0.1)).toBe(false);
    expect(isValidPrice(1.1)).toBe(false);
    expect(isValidPrice(NaN)).toBe(false);
    expect(isValidPrice(Infinity)).toBe(false);
  });
});

describe('isValidSize', () => {
  it('should accept positive finite numbers', () => {
    expect(isValidSize(1)).toBe(true);
    expect(isValidSize(0.001)).toBe(true);
  });

  it('should reject non-positive or non-finite', () => {
    expect(isValidSize(0)).toBe(false);
    expect(isValidSize(-5)).toBe(false);
    expect(isValidSize(NaN)).toBe(false);
    expect(isValidSize(Infinity)).toBe(false);
  });
});

describe('isOrderBookValid', () => {
  it('should accept books with bids and asks', () => {
    expect(isOrderBookValid([{ p: 1 }], [{ p: 2 }])).toBe(true);
  });

  it('should reject empty books', () => {
    expect(isOrderBookValid([], [{ p: 1 }])).toBe(false);
    expect(isOrderBookValid([{ p: 1 }], [])).toBe(false);
    expect(isOrderBookValid([], [])).toBe(false);
  });
});
