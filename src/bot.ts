import { env } from './config/environment.ts';
import { createLogger, sendAlert } from './utils/logger.ts';
import { PolymarketAPI } from './services/PolymarketAPI.ts';
import { OrderExecutor } from './services/OrderExecutor.ts';
import { DatabaseService } from './services/DatabaseService.ts';
import { RiskManager } from './services/RiskManager.ts';
import { SumArbitrage } from './strategies/SumArbitrage.ts';
import type { Market, Opportunity } from './models/index.ts';

const log = createLogger('Bot');

// ============================================
// Metrics
// ============================================

interface BotMetrics {
  totalScans: number;
  totalOpportunities: number;
  totalTradesExecuted: number;
  totalPnL: number;
  startedAt: Date;
  lastScanAt: Date | null;
}

// ============================================
// Bot
// ============================================

export class TradingBot {
  private readonly api: PolymarketAPI;
  private readonly executor: OrderExecutor | null;
  private readonly db: DatabaseService | null;
  private readonly risk: RiskManager;
  private readonly strategy: SumArbitrage;

  private scanTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private shuttingDown = false;
  private scanInProgress = false;

  private metrics: BotMetrics = {
    totalScans: 0,
    totalOpportunities: 0,
    totalTradesExecuted: 0,
    totalPnL: 0,
    startedAt: new Date(),
    lastScanAt: null,
  };

  constructor() {
    this.api = new PolymarketAPI();
    this.risk = new RiskManager();
    this.strategy = new SumArbitrage();

    // OrderExecutor requires private key — only instantiate if available
    if (env.POLYMARKET_PRIVATE_KEY) {
      this.executor = new OrderExecutor();
    } else {
      this.executor = null;
      log.info('No private key configured — running in scan-only mode');
    }

    // Database is optional
    if (env.DATABASE_URL) {
      this.db = new DatabaseService();
    } else {
      this.db = null;
      log.info('No DATABASE_URL configured — persistence disabled');
    }
  }

  // ------------------------------------------
  // Lifecycle
  // ------------------------------------------

  async start(): Promise<void> {
    log.info('🚀 Starting Polymarket Arbitrage Bot...');
    log.info(`   Mode: ${env.DRY_RUN ? '🧪 DRY RUN (paper trading)' : '💰 LIVE TRADING'}`);
    log.info(`   Scan interval: ${env.SCAN_INTERVAL_MS}ms`);
    log.info(`   Threshold: ${(env.OPPORTUNITY_THRESHOLD * 100).toFixed(1)}%`);
    log.info(`   Max position: $${env.MAX_POSITION_SIZE}`);

    // Initialise database
    if (this.db) {
      try {
        await this.db.initialize();
      } catch (err) {
        log.warn('Database unavailable – trades will not be persisted', {
          error: (err as Error).message,
        });
      }
    }

    // Register shutdown handlers
    this.registerShutdownHandlers();

    // Start scanning
    this.running = true;
    this.metrics.startedAt = new Date();

    log.info('✅ Bot is running. Press Ctrl+C to stop.');

    // Run scan loop: scan → wait interval → scan → ...
    // Uses setTimeout chaining to prevent overlapping scans
    this.runScanLoop();
  }

  async stop(): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    this.running = false;

    log.info('🛑 Shutting down gracefully...');

    if (this.scanTimer) {
      clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }

    // Print final metrics
    this.printMetrics();

    // Cleanup
    this.api.destroy();
    this.executor?.destroy();
    await this.db?.close();

    log.info('👋 Bot stopped.');
  }

  // ------------------------------------------
  // Main scan loop
  // ------------------------------------------

  private runScanLoop(): void {
    if (!this.running || this.shuttingDown) return;

    // Run scan, then schedule next one after it completes + interval
    this.scan().finally(() => {
      if (!this.running || this.shuttingDown) return;
      this.scanTimer = setTimeout(() => this.runScanLoop(), env.SCAN_INTERVAL_MS);
    });
  }

  private async scan(): Promise<void> {
    if (this.scanInProgress) {
      log.debug('⏭️  Skipping scan – previous scan still running');
      return;
    }
    this.scanInProgress = true;
    const scanStart = Date.now();

    try {
      // Check circuit breaker
      const riskState = this.risk.getState();
      if (riskState.circuitBreakerActive) {
        log.warn('⏸️  Skipping scan – circuit breaker active');
        return;
      }

      log.info(`📡 Scan #${this.metrics.totalScans + 1} starting...`);

      // Step 1: Fetch active markets
      const markets = await this.api.fetchActiveMarkets();

      let opportunitiesFound = 0;
      let tradesExecuted = 0;

      // Step 2: Scan each market for opportunities
      for (const market of markets) {
        if (!this.running) break;

        const opportunity = await this.scanMarket(market);

        if (opportunity) {
          opportunitiesFound++;

          // Step 3: Try to execute
          const executed = await this.tryExecute(opportunity);
          if (executed) tradesExecuted++;
        }
      }

      // Update metrics
      this.metrics.totalScans++;
      this.metrics.totalOpportunities += opportunitiesFound;
      this.metrics.totalTradesExecuted += tradesExecuted;
      this.metrics.lastScanAt = new Date();

      // Reset errors on successful scan
      this.risk.resetErrors();

      const durationMs = Date.now() - scanStart;

      log.info(`📊 Scan complete`, {
        markets: markets.length,
        opportunities: opportunitiesFound,
        trades: tradesExecuted,
        durationMs: `${(durationMs / 1000).toFixed(1)}s`,
      });

      if (durationMs > env.SCAN_INTERVAL_MS) {
        log.warn(`⚠️  Scan took ${(durationMs / 1000).toFixed(0)}s (interval is ${env.SCAN_INTERVAL_MS / 1000}s). Consider increasing SCAN_INTERVAL_MS or MAX_SCAN_PAGES.`);
      }

      // Log to database
      await this.db?.logScan(markets.length, opportunitiesFound, tradesExecuted, durationMs);
    } catch (err) {
      const error = err as Error;
      log.error(`❌ Scan failed: ${error.message}`, { stack: error.stack });

      this.risk.recordError();

      // Send alert if circuit breaker activated
      if (this.risk.getState().circuitBreakerActive) {
        await sendAlert(
          'Circuit Breaker Activated',
          `Bot paused after ${env.MAX_CONSECUTIVE_ERRORS} consecutive errors. Last error: ${error.message}`,
        );
      }
    } finally {
      this.scanInProgress = false;
    }
  }

  /**
   * Scan a single market for arbitrage opportunities.
   */
  private async scanMarket(market: Market): Promise<Opportunity | null> {
    try {
      const orderBooks = await this.api.fetchMarketOrderBooks(market);
      return await this.strategy.detectOpportunity(market, orderBooks);
    } catch (err) {
      log.debug(`Error scanning market ${market.id}: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Attempt to execute a detected opportunity.
   */
  private async tryExecute(opportunity: Opportunity): Promise<boolean> {
    // Risk check
    const riskCheck = this.risk.validateTrade(opportunity);
    if (!riskCheck.allowed) {
      log.info(`⛔ Trade blocked by risk manager: ${riskCheck.reason}`);
      await this.db?.logOpportunity(opportunity, 'SKIP_RISK_LIMIT', riskCheck.reason);
      return false;
    }

    // Strategy validation
    const valid = await this.strategy.validateBeforeExecution(opportunity);
    if (!valid) {
      await this.db?.logOpportunity(opportunity, 'SKIP_LOW_PROFIT', 'Failed strategy validation');
      return false;
    }

    // Execute
    try {
      if (!this.executor) {
        log.info('🔍 Opportunity detected (no executor configured — scan-only mode)');
        await this.db?.logOpportunity(opportunity, 'SCAN_ONLY', 'No executor configured');
        return false;
      }

      const execution = await this.executor.executeArbitrage(
        opportunity.market,
        opportunity.recommendedSize,
        opportunity.bestAskYes,
        opportunity.bestAskNo,
      );

      // Only count as success if BOTH sides filled
      if (execution.yesOrder.success && execution.noOrder.success) {
        this.risk.recordTradeOpened(opportunity.recommendedSize);
        this.metrics.totalPnL += execution.expectedProfit;
        await this.db?.logTrade(execution);
        await this.db?.logOpportunity(opportunity, 'EXECUTE', 'Trade executed');
      } else if (execution.yesOrder.success || execution.noOrder.success) {
        // Partial fill — record error, risk manager tracks it
        log.error(`🚨 Partial execution on "${opportunity.market.question}" — check positions!`);
        this.risk.recordError();
        await this.db?.logOpportunity(opportunity, 'PARTIAL_FILL', 'One side failed — unwind attempted');
      } else {
        // Both failed — no exposure, just log
        log.info(`❌ Both orders failed — no exposure`);
        await this.db?.logOpportunity(opportunity, 'EXECUTE_FAILED', 'Both orders rejected');
      }

      // Send alert on live trades
      if (!env.DRY_RUN) {
        await sendAlert(
          'Trade Executed',
          `Arbitrage on "${opportunity.market.question}" | YES ask: ${opportunity.bestAskYes.toFixed(4)} NO ask: ${opportunity.bestAskNo.toFixed(4)} | Size: $${opportunity.recommendedSize.toFixed(2)}/side | Expected: $${opportunity.expectedProfit.toFixed(2)}`,
        );
      }

      return true;
    } catch (err) {
      log.error(`Failed to execute trade: ${(err as Error).message}`);
      this.risk.recordError();
      return false;
    }
  }

  // ------------------------------------------
  // Metrics
  // ------------------------------------------

  private printMetrics(): void {
    const uptime = Date.now() - this.metrics.startedAt.getTime();
    const hours = (uptime / 3_600_000).toFixed(1);

    log.info('📈 Session Summary:');
    log.info(`   Uptime: ${hours}h`);
    log.info(`   Total scans: ${this.metrics.totalScans}`);
    log.info(`   Opportunities found: ${this.metrics.totalOpportunities}`);
    log.info(`   Trades executed: ${this.metrics.totalTradesExecuted}`);
    log.info(`   Estimated PnL: $${this.metrics.totalPnL.toFixed(4)}`);
  }

  // ------------------------------------------
  // Graceful shutdown
  // ------------------------------------------

  private registerShutdownHandlers(): void {
    const shutdown = async (signal: string) => {
      log.info(`Received ${signal}`);
      await this.stop();
      process.exit(0);
    };

    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    process.on('SIGINT', () => void shutdown('SIGINT'));

    process.on('uncaughtException', async (err) => {
      log.error('Uncaught exception', { error: err.message, stack: err.stack });
      await sendAlert('Uncaught Exception', err.message);
      await this.stop();
      process.exit(1);
    });

    process.on('unhandledRejection', (reason) => {
      log.error('Unhandled rejection', { reason: String(reason) });
    });
  }
}
