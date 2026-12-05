import { existsSync, readFileSync } from 'node:fs';
import { getAddress, isAddress, zeroAddress, type Address, type Hex } from 'viem';
import { z } from 'zod';

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes'].includes(v.toLowerCase())));

const address = z
  .string()
  .refine((v) => isAddress(v, { strict: false }), 'invalid address')
  .transform((v) => getAddress(v));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  HOST: z.string().default('0.0.0.0'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  DEMO_MODE: bool.default(false),
  // URL publik backend ini; dipakai untuk URL file saat storage lokal (tanpa Pinata/Supabase).
  PUBLIC_BASE_URL: z.string().url().default('http://localhost:4000'),

  DATABASE_URL: z.string().min(1),
  DIRECT_URL: z.string().min(1),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET minimal 32 karakter'),
  ADMIN_API_KEY: z.string().min(16, 'ADMIN_API_KEY minimal 16 karakter'),
  ADMIN_WALLETS: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)),

  CHAIN_ID: z.coerce.number().int().default(84532),
  RPC_URL: z.string().url().default('https://sepolia.base.org'),
  DEVICE_REGISTRY_ADDRESS: address.optional(),
  CAMPAIGN_ESCROW_ADDRESS: address.optional(),
  MOCK_USDC_ADDRESS: address.optional(),
  // Override verifyingContract domain EIP-712 PlayLog (default = DEVICE_REGISTRY_ADDRESS sesuai PRD).
  PLAYLOG_VERIFYING_CONTRACT: address.optional(),
  AGGREGATOR_PRIVATE_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'AGGREGATOR_PRIVATE_KEY harus 0x + 64 hex'),
  START_BLOCK: z.coerce.bigint().optional(),
  DEPLOYMENTS_PATH: z.string().default('../contracts/deployments.json'),

  PINATA_JWT: z.string().optional(),
  PINATA_GATEWAY_URL: z.string().url().default('https://gateway.pinata.cloud'),

  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_SCREENSHOT_BUCKET: z.string().default('screenshots'),
});

function load() {
  // String kosong di .env diperlakukan sebagai "tidak diisi".
  const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Environment tidak valid:\n${issues}`);
  }
  const e = parsed.data;

  // Alamat kontrak: env > contracts/deployments.json (output Deploy.s.sol).
  let deployments: { startBlock?: number; contracts?: Record<string, string> } = {};
  if (existsSync(e.DEPLOYMENTS_PATH)) deployments = JSON.parse(readFileSync(e.DEPLOYMENTS_PATH, 'utf8'));
  const pick = (fromEnv: Address | undefined, name: string): Address => {
    if (fromEnv && fromEnv !== zeroAddress) return fromEnv;
    const v = deployments.contracts?.[name];
    if (v && isAddress(v) && v !== zeroAddress) return getAddress(v);
    throw new Error(`Alamat ${name} tidak diset (env atau ${e.DEPLOYMENTS_PATH}).`);
  };
  const deviceRegistry = pick(e.DEVICE_REGISTRY_ADDRESS, 'DeviceRegistry');

  return {
    ...e,
    DEVICE_REGISTRY_ADDRESS: deviceRegistry,
    CAMPAIGN_ESCROW_ADDRESS: pick(e.CAMPAIGN_ESCROW_ADDRESS, 'CampaignEscrow'),
    MOCK_USDC_ADDRESS: pick(e.MOCK_USDC_ADDRESS, 'MockUSDC'),
    PLAYLOG_VERIFYING_CONTRACT: e.PLAYLOG_VERIFYING_CONTRACT ?? deviceRegistry,
    AGGREGATOR_PRIVATE_KEY: e.AGGREGATOR_PRIVATE_KEY as Hex,
    START_BLOCK: e.START_BLOCK ?? BigInt(deployments.startBlock ?? 0),
    STORAGE_SUPABASE: Boolean(e.SUPABASE_URL && e.SUPABASE_SERVICE_ROLE_KEY),
  };
}

export const env = load();
export type Env = typeof env;

/** Nilai yang dilonggarkan saat DEMO_MODE (PRD Backend §7.3). */
export const tuning = {
  onlineTimeoutSec: env.DEMO_MODE ? 20 : 180,
  indexerIntervalMs: env.DEMO_MODE ? 3_000 : 10_000,
  challengeEverySec: 30, // DEMO_MODE: 1x per 30 detik
  challengeProbabilityPerHeartbeat: 1.5 / 60, // normal: ~1-2x/jam dengan heartbeat 60 detik
  challengeTtlSec: 600,
  settleIntervalMs: 60 * 60 * 1000, // cron settlement 1 jam
};
