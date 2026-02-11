import { z } from 'zod';

// Bun loads .env automatically — no need for dotenv

const envSchema = z
  .object({
    // Polymarket CLOB API credentials (required for LIVE trading only)
    // Generate these with: bun run src/scripts/generate-api-key.ts
    POLYMARKET_API_KEY: z.string().optional().default(''),
    POLYMARKET_API_SECRET: z.string().optional().default(''),
    POLYMARKET_API_PASSPHRASE: z.string().optional().default(''),

    // Wallet private key (required for LIVE trading only)
    POLYMARKET_PRIVATE_KEY: z.string().optional().default(''),
    POLYMARKET_CHAIN_ID: z.coerce.number().default(137),

    // Database (optional — bot works without it, just no persistence)
    DATABASE_URL: z.string().optional().default(''),

    // Bot Configuration
    MIN_LIQUIDITY: z.coerce.number().positive().default(5000),
    OPPORTUNITY_THRESHOLD: z.coerce.number().positive().default(0.025),
    MAX_POSITION_SIZE: z.coerce.number().positive().default(100),
    MAX_OPEN_POSITIONS: z.coerce.number().int().positive().default(3),
    SCAN_INTERVAL_MS: z.coerce.number().int().positive().default(15000),
    MAX_CONSECUTIVE_ERRORS: z.coerce.number().int().positive().default(3),
    STOP_LOSS_PERCENT: z.coerce.number().positive().default(5),
    MAX_SCAN_PAGES: z.coerce.number().int().positive().default(20),

    // Dry Run
    DRY_RUN: z
      .string()
      .default('true')
      .transform((v) => v === 'true'),

    // Monitoring
    LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
    ALERT_WEBHOOK_URL: z.string().optional(),
  })
  .refine(
    (data) => {
      // If DRY_RUN is false, require trading credentials
      if (!data.DRY_RUN) {
        if (!data.POLYMARKET_API_KEY) return false;
        if (!data.POLYMARKET_API_SECRET) return false;
        if (!data.POLYMARKET_API_PASSPHRASE) return false;
        if (!data.POLYMARKET_PRIVATE_KEY) return false;
      }
      return true;
    },
    {
      message:
        'LIVE trading requires POLYMARKET_API_KEY, POLYMARKET_API_SECRET, POLYMARKET_API_PASSPHRASE and POLYMARKET_PRIVATE_KEY. Generate them with: bun run src/scripts/generate-api-key.ts',
    },
  );

export type Environment = z.infer<typeof envSchema>;

function loadEnvironment(): Environment {
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    const formatted = result.error.format();
    console.error('❌ Invalid environment variables:');
    console.error(JSON.stringify(formatted, null, 2));
    process.exit(1);
  }

  return result.data;
}

export const env = loadEnvironment();
