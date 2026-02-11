/**
 * Generate Polymarket CLOB API credentials using the official SDK.
 *
 * Uses L1 authentication (EIP-712 signing) to create or derive API keys.
 *
 * Usage:
 *   bun run src/scripts/generate-api-key.ts
 *
 * Requires POLYMARKET_PRIVATE_KEY in your .env file.
 * The generated credentials should be saved back to .env.
 */

import { ClobClient } from '@polymarket/clob-client';
// The SDK requires ethers v5 Wallet (with _signTypedData) — use its bundled version
// @ts-ignore — resolving nested dependency
import { Wallet } from '@polymarket/clob-client/node_modules/ethers';

const HOST = 'https://clob.polymarket.com';
const CHAIN_ID = 137; // Polygon mainnet

async function main(): Promise<void> {
  const privateKey = process.env.POLYMARKET_PRIVATE_KEY;

  if (!privateKey) {
    console.error('❌ Set POLYMARKET_PRIVATE_KEY in your .env file first');
    console.error('');
    console.error('Your private key can be exported from MetaMask:');
    console.error('  Account icon → Account details → Export private key');
    console.error('');
    console.error('Then add it to .env:');
    console.error('  POLYMARKET_PRIVATE_KEY=0xYOUR_KEY_HERE');
    process.exit(1);
  }

  // The SDK uses ethers v5 Wallet internally
  const signer = new Wallet(privateKey);
  console.log(`\n🔑 Generating CLOB API credentials for wallet: ${signer.address}\n`);

  // Create L1-authenticated client (no API creds yet — that's what we're generating)
  const client = new ClobClient(HOST, CHAIN_ID, signer);

  console.log('1️⃣  Signing EIP-712 message with your wallet...');
  console.log('2️⃣  Creating or deriving API credentials...');

  try {
    const apiCreds = await client.createOrDeriveApiKey() as unknown as Record<string, string>;

    const apiKey = apiCreds.apiKey ?? apiCreds.key;
    const secret = apiCreds.secret;
    const passphrase = apiCreds.passphrase;

    if (!apiKey || !secret || !passphrase) {
      console.error('❌ Unexpected response:', apiCreds);
      process.exit(1);
    }

    console.log('');
    console.log('✅ API credentials generated successfully!');
    console.log('');
    console.log('Add these lines to your .env file:');
    console.log('────────────────────────────────────────');
    console.log(`POLYMARKET_API_KEY=${apiKey}`);
    console.log(`POLYMARKET_API_SECRET=${secret}`);
    console.log(`POLYMARKET_API_PASSPHRASE=${passphrase}`);
    console.log('────────────────────────────────────────');
    console.log('');
    console.log('⚠️  Keep these credentials safe! Never share or commit them.');
    console.log('🚀 You can now set DRY_RUN=false to enable live trading.');
  } catch (err) {
    const error = err as Error;
    console.error(`❌ Failed to generate API credentials: ${error.message}`);
    console.error('');
    console.error('💡 Common causes:');
    console.error('   - Your wallet has not interacted with Polymarket yet');
    console.error('     (visit polymarket.com and make at least one action first)');
    console.error('   - Network issues (try again)');
    console.error('   - Invalid private key format (should start with 0x)');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('❌ Unexpected error:', err);
  process.exit(1);
});
