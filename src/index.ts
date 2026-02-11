import { TradingBot } from './bot.ts';

// Bun supports top-level await natively
const bot = new TradingBot();
await bot.start();
