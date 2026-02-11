// ============================================
// Market types (Gamma API)
// ============================================

export interface GammaMarket {
  /** Internal Gamma market ID */
  id: string;
  /** Human-readable question */
  question: string;
  /** Market description */
  description: string;
  /** Whether the market is currently active */
  active: boolean;
  /** Whether the market is closed */
  closed: boolean;
  /** ISO date string – when the market ends */
  end_date_iso: string;
  /** Comma-separated CLOB token IDs: "YES_TOKEN,NO_TOKEN" */
  clob_token_ids: string;
  /** Total liquidity in USD */
  liquidity: number;
  /** Volume in USD */
  volume: number;
  /** Current outcome prices as JSON string: '[yesPrice, noPrice]' */
  outcome_prices: string;
  /** Outcome names, e.g. '["Yes","No"]' */
  outcomes: string;
}

export interface Market {
  id: string;
  question: string;
  active: boolean;
  closed: boolean;
  endDate: Date;
  yesTokenId: string;
  noTokenId: string;
  liquidity: number;
  volume: number;
  yesPrice: number;
  noPrice: number;
}

// ============================================
// Orderbook types (CLOB API)
// ============================================

export interface OrderBookLevel {
  /** Price level (0-1) */
  price: string;
  /** Size available at this level */
  size: string;
}

export interface RawOrderBook {
  market: string;
  asset_id: string;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  hash: string;
  timestamp: string;
}

export interface OrderBook {
  tokenId: string;
  bids: ParsedLevel[];
  asks: ParsedLevel[];
  bestBid: number;
  bestAsk: number;
  timestamp: Date;
}

export interface ParsedLevel {
  price: number;
  size: number;
}

export interface MarketOrderBooks {
  marketId: string;
  yes: OrderBook;
  no: OrderBook;
}
