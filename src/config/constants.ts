// ============================================
// API Endpoints
// ============================================
export const GAMMA_API_BASE_URL = 'https://gamma-api.polymarket.com';
export const CLOB_API_BASE_URL = 'https://clob.polymarket.com';

// ============================================
// Rate Limits (requests per 10 seconds)
// ============================================
export const GAMMA_RATE_LIMIT = 1_000;
export const CLOB_RATE_LIMIT = 9_000;

/** Convert rate-limit per 10s → tokens per second */
export const GAMMA_TOKENS_PER_SEC = GAMMA_RATE_LIMIT / 10;
export const CLOB_TOKENS_PER_SEC = CLOB_RATE_LIMIT / 10;

// ============================================
// Trading Constants
// ============================================
export const TAKER_FEE_RATE = 0.001; // 0.1%
export const MAKER_FEE_RATE = 0; // 0% (maker is free)
export const ORDER_TIMEOUT_MS = 5_000; // 5 seconds max for order execution

// ============================================
// Retry / Backoff
// ============================================
export const MAX_RETRIES = 3;
export const RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;
export const RATE_LIMIT_PAUSE_MS = 10_000; // pause 10s on 429

// ============================================
// HTTP
// ============================================
export const HTTP_TIMEOUT_MS = 5_000;
export const MARKETS_PAGE_SIZE = 100;

// ============================================
// Polygon
// ============================================
export const POLYGON_CHAIN_ID = 137;
