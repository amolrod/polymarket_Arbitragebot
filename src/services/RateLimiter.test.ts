import { describe, it, expect, afterEach } from 'bun:test';
import { RateLimiter, RateLimitError } from './RateLimiter.ts';

describe('RateLimiter', () => {
  let limiter: RateLimiter;

  afterEach(() => {
    limiter?.destroy();
  });

  it('should allow immediate acquisition when tokens available', async () => {
    limiter = new RateLimiter({ maxTokens: 10, refillRate: 10, label: 'test' });
    await expect(limiter.acquire(1)).resolves.toBeUndefined();
  });

  it('should report available tokens', () => {
    limiter = new RateLimiter({ maxTokens: 100, refillRate: 100, label: 'test' });
    expect(limiter.availableTokens).toBeLessThanOrEqual(100);
  });

  it('should consume tokens', async () => {
    limiter = new RateLimiter({ maxTokens: 5, refillRate: 1, label: 'test' });

    for (let i = 0; i < 5; i++) {
      await limiter.acquire(1);
    }

    expect(limiter.availableTokens).toBe(0);
  });

  it('should reject when wait exceeds timeout', async () => {
    limiter = new RateLimiter({
      maxTokens: 1,
      refillRate: 0.001, // very slow refill
      maxWaitMs: 50,
      label: 'test',
    });

    // Exhaust all tokens
    await limiter.acquire(1);

    // This should timeout
    await expect(limiter.acquire(1)).rejects.toThrow(RateLimitError);
  });

  it('should refill tokens over time', async () => {
    limiter = new RateLimiter({
      maxTokens: 10,
      refillRate: 1000, // 1000/sec
      label: 'test',
    });

    // Consume all tokens
    for (let i = 0; i < 10; i++) {
      await limiter.acquire(1);
    }

    // Wait for refill
    await new Promise((r) => setTimeout(r, 150));

    // Should have some tokens back
    expect(limiter.availableTokens).toBeGreaterThan(0);
  });

  it('should clean up on destroy', () => {
    limiter = new RateLimiter({ maxTokens: 10, refillRate: 10, label: 'test' });
    expect(() => limiter.destroy()).not.toThrow();
  });
});
