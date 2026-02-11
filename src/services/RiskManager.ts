import { env } from '../config/environment.ts';
import { createLogger } from '../utils/logger.ts';
import type { Opportunity } from '../models/index.ts';

const log = createLogger('RiskManager');

export interface RiskState {
  openPositions: number;
  totalExposure: number;
  consecutiveErrors: number;
  totalPnL: number;
  startingCapital: number;
  circuitBreakerActive: boolean;
}

/**
 * Risk manager that enforces position limits, stop-losses, and circuit breakers.
 */
export class RiskManager {
  private state: RiskState;

  constructor(startingCapital: number = 1000) {
    this.state = {
      openPositions: 0,
      totalExposure: 0,
      consecutiveErrors: 0,
      totalPnL: 0,
      startingCapital,
      circuitBreakerActive: false,
    };
  }

  /**
   * Validate whether a new trade is allowed given current risk parameters.
   *
   * Returns { allowed, reason }.
   */
  validateTrade(opportunity: Opportunity): { allowed: boolean; reason: string } {
    // --- Circuit breaker ---
    if (this.state.circuitBreakerActive) {
      return { allowed: false, reason: 'Circuit breaker is active – bot paused' };
    }

    // --- Max open positions ---
    if (this.state.openPositions >= env.MAX_OPEN_POSITIONS) {
      return {
        allowed: false,
        reason: `Max open positions reached (${this.state.openPositions}/${env.MAX_OPEN_POSITIONS})`,
      };
    }

    // --- Max position size ---
    if (opportunity.recommendedSize > env.MAX_POSITION_SIZE) {
      return {
        allowed: false,
        reason: `Position size $${opportunity.recommendedSize} exceeds max $${env.MAX_POSITION_SIZE}`,
      };
    }

    // --- Stop-loss check ---
    const lossPercent = Math.abs(Math.min(0, this.state.totalPnL)) / this.state.startingCapital * 100;
    if (lossPercent >= env.STOP_LOSS_PERCENT) {
      this.state.circuitBreakerActive = true;
      log.error(`🛑 STOP-LOSS triggered! Loss: ${lossPercent.toFixed(2)}% of capital. Bot paused.`);
      return {
        allowed: false,
        reason: `Stop-loss triggered: ${lossPercent.toFixed(2)}% loss exceeds ${env.STOP_LOSS_PERCENT}% limit`,
      };
    }

    // --- Total exposure check ---
    const newExposure = this.state.totalExposure + opportunity.recommendedSize * 2;
    const maxExposure = this.state.startingCapital * 0.8; // Don't use more than 80% of capital
    if (newExposure > maxExposure) {
      return {
        allowed: false,
        reason: `Total exposure $${newExposure.toFixed(2)} would exceed 80% of capital ($${maxExposure.toFixed(2)})`,
      };
    }

    return { allowed: true, reason: 'All risk checks passed' };
  }

  /**
   * Record a successful trade execution.
   */
  recordTradeOpened(sizePerSide: number): void {
    this.state.openPositions++;
    this.state.totalExposure += sizePerSide * 2;
    this.state.consecutiveErrors = 0; // reset on success

    log.info(`Position opened. Open: ${this.state.openPositions}, Exposure: $${this.state.totalExposure.toFixed(2)}`);
  }

  /**
   * Record a trade closure (market resolved).
   */
  recordTradeClosed(profit: number, sizePerSide: number): void {
    this.state.openPositions = Math.max(0, this.state.openPositions - 1);
    this.state.totalExposure = Math.max(0, this.state.totalExposure - sizePerSide * 2);
    this.state.totalPnL += profit;

    log.info(`Position closed. PnL: $${profit.toFixed(4)}, Total PnL: $${this.state.totalPnL.toFixed(4)}`);
  }

  /**
   * Record a consecutive error. Activates circuit breaker if threshold exceeded.
   */
  recordError(): void {
    this.state.consecutiveErrors++;

    if (this.state.consecutiveErrors >= env.MAX_CONSECUTIVE_ERRORS) {
      this.state.circuitBreakerActive = true;
      log.error(
        `🛑 Circuit breaker activated! ${this.state.consecutiveErrors} consecutive errors.`,
      );
    }
  }

  /**
   * Reset the error counter (e.g. after a successful scan).
   */
  resetErrors(): void {
    this.state.consecutiveErrors = 0;
  }

  /**
   * Manually reset the circuit breaker.
   */
  resetCircuitBreaker(): void {
    this.state.circuitBreakerActive = false;
    this.state.consecutiveErrors = 0;
    log.info('Circuit breaker reset');
  }

  /**
   * Get current risk state snapshot.
   */
  getState(): Readonly<RiskState> {
    return { ...this.state };
  }
}
