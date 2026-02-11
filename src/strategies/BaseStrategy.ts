import type { Market, MarketOrderBooks, Opportunity } from '../models/index.ts';

/**
 * Abstract base class for all trading strategies.
 *
 * Each strategy implements opportunity detection for a specific kind of
 * mispricing.  The bot loop iterates over markets and delegates detection
 * to the active strategy instances.
 */
export abstract class BaseStrategy {
  /** Human-readable name for logging */
  abstract readonly name: string;

  /**
   * Analyse a single market and return an opportunity if one is found.
   *
   * @param market      The market metadata
   * @param orderBooks  The YES + NO orderbooks for that market
   * @returns           An Opportunity object, or null if no edge is detected
   */
  abstract detectOpportunity(
    market: Market,
    orderBooks: MarketOrderBooks,
  ): Promise<Opportunity | null>;

  /**
   * Optional: strategy-specific validation run *before* execution.
   * Override in sub-classes to add guardrails.
   *
   * @returns true if the opportunity should be executed
   */
  async validateBeforeExecution(_opportunity: Opportunity): Promise<boolean> {
    return true;
  }
}
