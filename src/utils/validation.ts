import { z } from 'zod';
import type { Market } from '../models/index.ts';

/**
 * Schema for validating raw Gamma API market response.
 * The Gamma API returns camelCase fields (e.g., clobTokenIds, endDateIso).
 */
const gammaMarketSchema = z.object({
  id: z.string(),
  question: z.string(),
  description: z.string().optional().default(''),
  active: z.boolean(),
  closed: z.boolean(),
  // Support both camelCase (real API) and snake_case (legacy/tests)
  endDateIso: z.string().optional(),
  end_date_iso: z.string().optional(),
  clobTokenIds: z.string().optional(),
  clob_token_ids: z.string().optional(),
  outcomePrices: z.string().optional(),
  outcome_prices: z.string().optional(),
  liquidity: z.coerce.number().optional().default(0),
  liquidityNum: z.coerce.number().optional(),
  volume: z.coerce.number().optional().default(0),
  volumeNum: z.coerce.number().optional(),
  outcomes: z.string().optional().default('[]'),
});

/**
 * Validate and parse a raw Gamma market response into our Market type.
 * Returns null if validation fails.
 */
export function parseGammaMarket(raw: unknown): Market | null {
  const result = gammaMarketSchema.safeParse(raw);
  if (!result.success) return null;

  const data = result.data;

  // Resolve fields (prefer camelCase from real API, fallback to snake_case for tests)
  const endDateStr = data.endDateIso ?? data.end_date_iso ?? '';
  const clobTokenIdsStr = data.clobTokenIds ?? data.clob_token_ids ?? '';
  const outcomePricesStr = data.outcomePrices ?? data.outcome_prices ?? '[]';
  const liquidity = data.liquidityNum ?? data.liquidity ?? 0;
  const volume = data.volumeNum ?? data.volume ?? 0;

  // Parse clobTokenIds – could be JSON array string or comma-separated
  let yesTokenId = '';
  let noTokenId = '';
  try {
    const parsed = JSON.parse(clobTokenIdsStr);
    if (Array.isArray(parsed) && parsed.length >= 2) {
      yesTokenId = String(parsed[0]).trim();
      noTokenId = String(parsed[1]).trim();
    }
  } catch {
    // Fallback to comma-separated
    const tokenIds = clobTokenIdsStr.split(',').map((id: string) => id.trim());
    if (tokenIds.length < 2) return null;
    yesTokenId = tokenIds[0]!;
    noTokenId = tokenIds[1]!;
  }

  if (!yesTokenId || !noTokenId) return null;

  // Parse outcome prices
  let yesPrice = 0;
  let noPrice = 0;
  try {
    const prices: unknown = JSON.parse(outcomePricesStr);
    if (Array.isArray(prices) && prices.length >= 2) {
      yesPrice = Number(prices[0]);
      noPrice = Number(prices[1]);
    }
  } catch {
    // Fallback – prices unknown
  }

  return {
    id: data.id,
    question: data.question,
    active: data.active,
    closed: data.closed,
    endDate: new Date(endDateStr),
    yesTokenId,
    noTokenId,
    liquidity,
    volume,
    yesPrice,
    noPrice,
  };
}

/**
 * Validate that a price is within the valid range [0, 1].
 */
export function isValidPrice(price: number): boolean {
  return Number.isFinite(price) && price >= 0 && price <= 1;
}

/**
 * Validate that a size is positive and finite.
 */
export function isValidSize(size: number): boolean {
  return Number.isFinite(size) && size > 0;
}

/**
 * Validate that an orderbook has at least one bid and one ask.
 */
export function isOrderBookValid(bids: unknown[], asks: unknown[]): boolean {
  return Array.isArray(bids) && Array.isArray(asks) && bids.length > 0 && asks.length > 0;
}
