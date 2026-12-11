import 'server-only';
import { getAddress, isAddress, zeroAddress, type Address, type Hex } from 'viem';
import { z } from 'zod';

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes'].includes(v.toLowerCase())));
const address = z
  .string()
  .refine((v) => isAddress(v, { strict: false }) && v.toLowerCase() !== zeroAddress, 'alamat kontrak tidak valid / 0x0')
  .transform((v) => getAddress(v));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DEMO_MODE: bool.default(false),

  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  SUPABASE_SCREENSHOT_BUCKET: z.string().default('screenshots'),
  SUPABASE_MEDIA_BUCKET: z.string().default('media'),

  ADMIN_API_KEY: z.string().min(16, 'ADMIN_API_KEY minimal 16 karakter'),
  // Email Google yang boleh membuka panel admin.
  ADMIN_EMAILS: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)),

  // Midtrans Snap. Sandbox default; set MIDTRANS_PRODUCTION=true hanya untuk live.
  MIDTRANS_SERVER_KEY: z.string().min(10, 'MIDTRANS_SERVER_KEY wajib (Midtrans dashboard > Settings > Access Keys)'),
  MIDTRANS_PRODUCTION: bool.default(false),
  // URL publik app untuk redirect setelah bayar. Kosong = origin request.
  APP_URL: z.string().url().optional(),
  // Vercel Cron mengirim `Authorization: Bearer <CRON_SECRET>`.
  CRON_SECRET: z.string().min(16).optional(),

  NEXT_PUBLIC_CHAIN_ID: z.coerce.number().int().default(84532),
  NEXT_PUBLIC_RPC_URL: z.string().url().default('https://sepolia.base.org'),
  // RPC khusus server (opsional, mis. RPC berbayar); default sama dengan RPC publik.
  RPC_URL: z.string().url().optional(),
  NEXT_PUBLIC_DEVICE_REGISTRY_ADDRESS: address,
  NEXT_PUBLIC_CAMPAIGN_ESCROW_ADDRESS: address,
  // Override verifyingContract domain EIP-712 PlayLog (default = DeviceRegistry sesuai PRD).
  PLAYLOG_VERIFYING_CONTRACT: z
    .string()
    .refine((v) => isAddress(v, { strict: false }))
    .transform((v) => getAddress(v))
    .optional(),
  AGGREGATOR_PRIVATE_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'harus 0x + 64 hex'),
  START_BLOCK: z.coerce.bigint().default(0n),

  PINATA_JWT: z.string().optional(),
  PINATA_GATEWAY_URL: z.string().url().default('https://gateway.pinata.cloud'),

  // Google Maps Places API (New), server-only & opsional.
  GOOGLE_MAPS_API_KEY: z.string().min(10).optional(),

  // AI vision Proof-of-Render (Lapis 3). Fitur mati total kecuali VISION_ENABLED=true + key diisi.
  OPENROUTER_API_KEY: z.string().min(10).optional(),
  VISION_MODEL: z.string().default('google/gemini-2.5-flash-lite'),
  VISION_ENABLED: bool.default(false),
  VISION_MAX_PER_RUN: z.coerce.number().int().positive().default(20),
  // Dedup: lewati verifikasi bila (campaign, device) sudah dicek dalam N menit terakhir.
  VISION_DEDUP_MINUTES: z.coerce.number().int().nonnegative().default(60),
});

function load() {
  // String kosong diperlakukan sebagai "tidak diisi".
  const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Environment tidak valid: ${issues}`);
  }
  const e = parsed.data;
  return {
    ...e,
    CHAIN_ID: e.NEXT_PUBLIC_CHAIN_ID,
    RPC_URL: e.RPC_URL ?? e.NEXT_PUBLIC_RPC_URL,
    DEVICE_REGISTRY_ADDRESS: e.NEXT_PUBLIC_DEVICE_REGISTRY_ADDRESS as Address,
    CAMPAIGN_ESCROW_ADDRESS: e.NEXT_PUBLIC_CAMPAIGN_ESCROW_ADDRESS as Address,
    PLAYLOG_VERIFYING_CONTRACT: (e.PLAYLOG_VERIFYING_CONTRACT ?? e.NEXT_PUBLIC_DEVICE_REGISTRY_ADDRESS) as Address,
    AGGREGATOR_PRIVATE_KEY: e.AGGREGATOR_PRIVATE_KEY as Hex,
    MIDTRANS_API: e.MIDTRANS_PRODUCTION ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com',
    MIDTRANS_SNAP: e.MIDTRANS_PRODUCTION ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com',
    // Vision hanya aktif bila di-toggle DAN key tersedia.
    VISION_READY: e.VISION_ENABLED && !!e.OPENROUTER_API_KEY,
  };
}

let cached: ReturnType<typeof load> | undefined;
/** Divalidasi saat pertama dipakai (bukan saat import) agar `next build` tidak butuh secret runtime. */
export function env() {
  cached ??= load();
  return cached;
}

/** Nilai yang dilonggarkan saat DEMO_MODE (PRD Backend §7.3). */
export function tuning() {
  const demo = env().DEMO_MODE;
  return {
    onlineTimeoutSec: demo ? 20 : 180,
    // Indexer lazy: sinkron ulang paling cepat tiap N ms (pengganti worker polling 3s/10s).
    indexerMinIntervalMs: demo ? 3_000 : 10_000,
    challengeEverySec: 30,
    challengeProbabilityPerHeartbeat: 1.5 / 60,
    challengeTtlSec: 600,
  };
}
