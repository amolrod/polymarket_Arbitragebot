import { env } from '../config/environment.ts';

type LogLevel = 'error' | 'warn' | 'info' | 'debug';

const LOG_LEVELS: Record<LogLevel, number> = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

const COLORS: Record<LogLevel, string> = {
  error: '\x1b[31m', // red
  warn: '\x1b[33m',  // yellow
  info: '\x1b[36m',  // cyan
  debug: '\x1b[90m', // gray
};

const RESET = '\x1b[0m';

const currentLevel = LOG_LEVELS[env.LOG_LEVEL];

function formatTimestamp(): string {
  return new Date().toISOString();
}

function shouldLog(level: LogLevel): boolean {
  return LOG_LEVELS[level] <= currentLevel;
}

function formatMessage(
  level: LogLevel,
  service: string,
  message: string,
  meta?: Record<string, unknown>,
): string {
  const ts = formatTimestamp();
  const color = COLORS[level];
  const metaStr = meta && Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
  return `${color}${ts} [${level.toUpperCase().padEnd(5)}] [${service}]${RESET} ${message}${metaStr}`;
}

export interface Logger {
  error(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  debug(message: string, meta?: Record<string, unknown>): void;
}

/**
 * Create a lightweight structured logger.
 * Uses Bun's native console (extremely fast) with coloured output.
 */
export function createLogger(service: string): Logger {
  return {
    error(message: string, meta?: Record<string, unknown>) {
      if (shouldLog('error')) {
        console.error(formatMessage('error', service, message, meta));
      }
    },
    warn(message: string, meta?: Record<string, unknown>) {
      if (shouldLog('warn')) {
        console.warn(formatMessage('warn', service, message, meta));
      }
    },
    info(message: string, meta?: Record<string, unknown>) {
      if (shouldLog('info')) {
        console.log(formatMessage('info', service, message, meta));
      }
    },
    debug(message: string, meta?: Record<string, unknown>) {
      if (shouldLog('debug')) {
        console.debug(formatMessage('debug', service, message, meta));
      }
    },
  };
}

/**
 * Send an alert to the configured webhook (Slack / Discord).
 */
export async function sendAlert(title: string, message: string): Promise<void> {
  if (!env.ALERT_WEBHOOK_URL) return;

  try {
    await fetch(env.ALERT_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: `🚨 *${title}*\n${message}`,
        content: `🚨 **${title}**\n${message}`,
      }),
    });
  } catch {
    console.error('Failed to send alert webhook');
  }
}
