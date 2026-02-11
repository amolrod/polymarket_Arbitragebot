import type { Market, MarketOrderBooks } from './Market.ts';

export interface Opportunity {
  /** Unique opportunity ID */
  id: string;
  /** Market where the opportunity was detected */
  market: Market;
  /** Best ask price for YES token (what we pay to buy) */
  bestAskYes: number;
  /** Best ask price for NO token (what we pay to buy) */
  bestAskNo: number;
  /** Sum of best asks: bestAskYes + bestAskNo (must be < 1.00 for arb) */
  sumOfAsks: number;
  /** Opportunity score: |1.00 - sumOfAsks| */
  score: number;
  /** Bregman divergence for advanced scoring */
  bregmanScore: number;
  /** Available liquidity on YES sell side (USD) — how much we can buy */
  yesLiquidityAtAsk: number;
  /** Available liquidity on NO sell side (USD) — how much we can buy */
  noLiquidityAtAsk: number;
  /** Estimated slippage for YES side */
  yesSlippage: number;
  /** Estimated slippage for NO side */
  noSlippage: number;
  /** Estimated taker fees for both sides */
  estimatedFees: number;
  /** Expected profit after fees and slippage */
  expectedProfit: number;
  /** Expected ROI as a percentage */
  expectedROI: number;
  /** Recommended position size (USD per side) */
  recommendedSize: number;
  /** When this opportunity was detected */
  detectedAt: Date;
  /** The full orderbook data used for analysis */
  orderBooks: MarketOrderBooks;
}

export type OpportunityAction = 'EXECUTE' | 'EXECUTE_FAILED' | 'PARTIAL_FILL' | 'SCAN_ONLY' | 'SKIP_LOW_LIQUIDITY' | 'SKIP_HIGH_SLIPPAGE' | 'SKIP_LOW_PROFIT' | 'SKIP_RISK_LIMIT';

export interface OpportunityLog {
  opportunity: Opportunity;
  action: OpportunityAction;
  reason: string;
  timestamp: Date;
}
