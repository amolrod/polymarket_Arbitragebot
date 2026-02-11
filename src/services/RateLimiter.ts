import { createLogger } from '../utils/logger.ts';

const log = createLogger('RateLimiter');

export class RateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RateLimitError';
  }
}

interface RateLimiterOptions {
  /** Maximum tokens in the bucket */
  maxTokens: number;
  /** Tokens refilled per second */
  refillRate: number;
  /** Maximum time (ms) to wait for a token before throwing */
  maxWaitMs?: number;
  /** Label for logging */
  label?: string;
}

/**
 * Token-bucket rate limiter.
 *
 * Tokens are consumed on each `acquire()` call. If no tokens are available
 * the caller is queued and unblocked as tokens are refilled.
 */
export class RateLimiter {
  private tokens: number;
  private readonly maxTokens: number;
  private readonly refillRate: number; // tokens per ms
  private readonly maxWaitMs: number;
  private readonly label: string;
  private lastRefill: number;
  private queue: Array<{
    tokens: number;
    resolve: () => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private refillInterval: ReturnType<typeof setInterval> | null = null;

  constructor(options: RateLimiterOptions) {
    this.maxTokens = options.maxTokens;
    this.refillRate = options.refillRate / 1_000; // convert to per-ms
    this.maxWaitMs = options.maxWaitMs ?? 30_000;
    this.label = options.label ?? 'default';
    this.tokens = this.maxTokens;
    this.lastRefill = Date.now();

    // Refill tokens every 100ms
    this.refillInterval = setInterval(() => this.refill(), 100);
    // Don't block Node.js from exiting
    if (this.refillInterval.unref) {
      this.refillInterval.unref();
    }
  }

  /**
   * Acquire `count` tokens. Resolves immediately if tokens are available,
   * otherwise waits until tokens are refilled or maxWaitMs is exceeded.
   */
  async acquire(count: number = 1): Promise<void> {
    this.refill();

    if (this.tokens >= count) {
      this.tokens -= count;
      return;
    }

    // Queue the request
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        // Remove from queue
        this.queue = this.queue.filter((q) => q.resolve !== resolve);
        reject(
          new RateLimitError(
            `[${this.label}] Timed out waiting for ${count} tokens after ${this.maxWaitMs}ms`,
          ),
        );
      }, this.maxWaitMs);

      this.queue.push({ tokens: count, resolve, reject, timer });

      log.debug(`[${this.label}] Queued request for ${count} tokens. Queue size: ${this.queue.length}`);
    });
  }

  /**
   * Refill tokens based on elapsed time and process queued requests.
   */
  private refill(): void {
    const now = Date.now();
    const elapsed = now - this.lastRefill;
    this.lastRefill = now;

    const newTokens = elapsed * this.refillRate;
    this.tokens = Math.min(this.maxTokens, this.tokens + newTokens);

    // Process queue
    while (this.queue.length > 0) {
      const next = this.queue[0];
      if (!next || this.tokens < next.tokens) break;

      this.queue.shift();
      this.tokens -= next.tokens;
      clearTimeout(next.timer);
      next.resolve();
    }
  }

  /**
   * Current available tokens (for monitoring).
   */
  get availableTokens(): number {
    this.refill();
    return Math.floor(this.tokens);
  }

  /**
   * Percentage of capacity used (0-100).
   */
  get utilizationPercent(): number {
    return Math.round(((this.maxTokens - this.availableTokens) / this.maxTokens) * 100);
  }

  /**
   * Clean up interval timer.
   */
  destroy(): void {
    if (this.refillInterval) {
      clearInterval(this.refillInterval);
      this.refillInterval = null;
    }

    // Reject all queued requests
    for (const q of this.queue) {
      clearTimeout(q.timer);
      q.reject(new RateLimitError(`[${this.label}] RateLimiter destroyed`));
    }
    this.queue = [];
  }
}
