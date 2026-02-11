import pg from 'pg';
import { env } from '../config/environment.ts';
import { createLogger } from '../utils/logger.ts';
import type { Opportunity, ArbitrageExecution, OpportunityAction } from '../models/index.ts';

const { Pool } = pg;
const log = createLogger('DatabaseService');

/**
 * PostgreSQL service for logging trades, opportunities, and metrics.
 */
export class DatabaseService {
  private pool: pg.Pool;

  constructor() {
    this.pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });

    this.pool.on('error', (err) => {
      log.error('Unexpected database pool error', { error: err.message });
    });
  }

  /**
   * Initialise the database schema.
   */
  async initialize(): Promise<void> {
    log.info('Initializing database schema...');

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS opportunities (
        id            TEXT PRIMARY KEY,
        market_id     TEXT NOT NULL,
        question      TEXT NOT NULL,
        best_bid_yes  NUMERIC(10, 6) NOT NULL,
        best_bid_no   NUMERIC(10, 6) NOT NULL,
        sum_of_bids   NUMERIC(10, 6) NOT NULL,
        score         NUMERIC(10, 6) NOT NULL,
        expected_profit NUMERIC(12, 4),
        expected_roi  NUMERIC(8, 4),
        action        TEXT NOT NULL,
        reason        TEXT,
        detected_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS trades (
        id              SERIAL PRIMARY KEY,
        market_id       TEXT NOT NULL,
        question        TEXT NOT NULL,
        yes_order_id    TEXT,
        no_order_id     TEXT,
        yes_price       NUMERIC(10, 6) NOT NULL,
        no_price        NUMERIC(10, 6) NOT NULL,
        yes_size        NUMERIC(12, 4) NOT NULL,
        no_size         NUMERIC(12, 4) NOT NULL,
        total_invested  NUMERIC(12, 4) NOT NULL,
        expected_payout NUMERIC(12, 4) NOT NULL,
        expected_profit NUMERIC(12, 4) NOT NULL,
        yes_fees        NUMERIC(10, 4) NOT NULL,
        no_fees         NUMERIC(10, 4) NOT NULL,
        success         BOOLEAN NOT NULL,
        error           TEXT,
        executed_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS scan_logs (
        id                SERIAL PRIMARY KEY,
        markets_scanned   INTEGER NOT NULL,
        opportunities_found INTEGER NOT NULL,
        trades_executed   INTEGER NOT NULL,
        scan_duration_ms  INTEGER NOT NULL,
        scanned_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS bot_metrics (
        id              SERIAL PRIMARY KEY,
        total_scans     INTEGER NOT NULL DEFAULT 0,
        total_opportunities INTEGER NOT NULL DEFAULT 0,
        total_trades    INTEGER NOT NULL DEFAULT 0,
        total_pnl       NUMERIC(14, 4) NOT NULL DEFAULT 0,
        win_rate        NUMERIC(6, 4) NOT NULL DEFAULT 0,
        recorded_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_opportunities_market ON opportunities(market_id);
      CREATE INDEX IF NOT EXISTS idx_opportunities_detected ON opportunities(detected_at);
      CREATE INDEX IF NOT EXISTS idx_trades_market ON trades(market_id);
      CREATE INDEX IF NOT EXISTS idx_trades_executed ON trades(executed_at);
    `);

    log.info('Database schema initialized');
  }

  /**
   * Log a detected opportunity.
   */
  async logOpportunity(
    opportunity: Opportunity,
    action: OpportunityAction,
    reason: string,
  ): Promise<void> {
    try {
      await this.pool.query(
        `INSERT INTO opportunities (id, market_id, question, best_bid_yes, best_bid_no, sum_of_bids, score, expected_profit, expected_roi, action, reason, detected_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          opportunity.id,
          opportunity.market.id,
          opportunity.market.question,
          opportunity.bestAskYes,
          opportunity.bestAskNo,
          opportunity.sumOfAsks,
          opportunity.score,
          opportunity.expectedProfit,
          opportunity.expectedROI,
          action,
          reason,
          opportunity.detectedAt,
        ],
      );
    } catch (err) {
      log.error('Failed to log opportunity', { error: (err as Error).message });
    }
  }

  /**
   * Log an executed trade (arbitrage pair).
   */
  async logTrade(execution: ArbitrageExecution): Promise<void> {
    try {
      await this.pool.query(
        `INSERT INTO trades (market_id, question, yes_order_id, no_order_id, yes_price, no_price, yes_size, no_size, total_invested, expected_payout, expected_profit, yes_fees, no_fees, success, error, executed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          execution.marketId,
          execution.question,
          execution.yesOrder.orderId,
          execution.noOrder.orderId,
          execution.yesOrder.executedPrice,
          execution.noOrder.executedPrice,
          execution.yesOrder.executedSize,
          execution.noOrder.executedSize,
          execution.totalInvested,
          execution.expectedPayout,
          execution.expectedProfit,
          execution.yesOrder.fees,
          execution.noOrder.fees,
          execution.yesOrder.success && execution.noOrder.success,
          execution.yesOrder.error ?? execution.noOrder.error ?? null,
          execution.executedAt,
        ],
      );
    } catch (err) {
      log.error('Failed to log trade', { error: (err as Error).message });
    }
  }

  /**
   * Log a scan cycle.
   */
  async logScan(
    marketsScanned: number,
    opportunitiesFound: number,
    tradesExecuted: number,
    durationMs: number,
  ): Promise<void> {
    try {
      await this.pool.query(
        `INSERT INTO scan_logs (markets_scanned, opportunities_found, trades_executed, scan_duration_ms)
         VALUES ($1, $2, $3, $4)`,
        [marketsScanned, opportunitiesFound, tradesExecuted, durationMs],
      );
    } catch (err) {
      log.error('Failed to log scan', { error: (err as Error).message });
    }
  }

  /**
   * Get aggregated metrics.
   */
  async getMetrics(): Promise<{
    totalTrades: number;
    successfulTrades: number;
    totalPnL: number;
    winRate: number;
  }> {
    const result = await this.pool.query(`
      SELECT
        COUNT(*)::int AS total_trades,
        COUNT(*) FILTER (WHERE success = true)::int AS successful_trades,
        COALESCE(SUM(expected_profit), 0)::float AS total_pnl
      FROM trades
    `);

    const row = result.rows[0]!;
    const totalTrades = row.total_trades as number;
    const successfulTrades = row.successful_trades as number;
    const winRate = totalTrades > 0 ? successfulTrades / totalTrades : 0;

    return {
      totalTrades,
      successfulTrades,
      totalPnL: row.total_pnl as number,
      winRate,
    };
  }

  /**
   * Close database connection pool.
   */
  async close(): Promise<void> {
    await this.pool.end();
    log.info('Database connection pool closed');
  }
}
