export type OrderSide = 'BUY' | 'SELL';
export type OrderType = 'GTC' | 'FOK' | 'GTD';

export interface OrderRequest {
  tokenId: string;
  side: OrderSide;
  price: number;
  size: number;
  type: OrderType;
  /** Expiration timestamp (for GTD orders) */
  expiration?: number;
}

export interface OrderResponse {
  id: string;
  status: 'LIVE' | 'MATCHED' | 'CANCELLED' | 'EXPIRED';
  tokenId: string;
  side: OrderSide;
  price: number;
  originalSize: number;
  remainingSize: number;
  createdAt: Date;
}

export interface TradeResult {
  orderId: string;
  success: boolean;
  executedPrice: number;
  executedSize: number;
  fees: number;
  timestamp: Date;
  error?: string;
}

export interface ArbitrageExecution {
  marketId: string;
  question: string;
  yesOrder: TradeResult;
  noOrder: TradeResult;
  totalInvested: number;
  expectedPayout: number;
  expectedProfit: number;
  executedAt: Date;
}
