import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError } from 'fastify';
import { mkdirSync } from 'node:fs';
import { startChainIndexer } from './aggregator/chainIndexer.js';
import { startSettlementCron } from './aggregator/settler.js';
import { aggregatorAccount } from './chain/client.js';
import { env, tuning } from './config/env.js';
import { prisma } from './lib/db.js';
import { ApiError } from './lib/http.js';
import adminRoutes from './routes/admin.routes.js';
import authRoutes from './routes/auth.routes.js';
import campaignsRoutes from './routes/campaigns.routes.js';
import devicesRoutes from './routes/devices.routes.js';
import publicRoutes from './routes/public.routes.js';
import stbRoutes from './routes/stb.routes.js';
import { UPLOAD_DIR } from './storage/pinata.js';

export async function buildServer() {
  const app = Fastify({ logger: { level: env.NODE_ENV === 'production' ? 'info' : 'debug' }, trustProxy: true });

  // BigInt tidak bisa di-JSON-kan secara default; nilai moneter dikirim sebagai string integer.
  app.setReplySerializer((payload) => JSON.stringify(payload, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));

  app.setErrorHandler((err: FastifyError | ApiError, req, reply) => {
    if (err instanceof ApiError) {
      return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error(err);
    return reply.code(status).send({
      error: {
        code: status >= 500 ? 'INTERNAL_ERROR' : (err.code ?? 'BAD_REQUEST'),
        message: status >= 500 ? 'Terjadi kesalahan server.' : err.message,
      },
    });
  });
  app.setNotFoundHandler((req, reply) =>
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.url} tidak ada.` } }),
  );

  await app.register(cors, { origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()) });
  await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024, files: 1 } });
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_req, ctx) => new ApiError(429, 'RATE_LIMITED', `Terlalu banyak request, coba lagi dalam ${ctx.after}.`),
  });
  mkdirSync(UPLOAD_DIR, { recursive: true });
  await app.register(fastifyStatic, { root: UPLOAD_DIR, prefix: '/files/' });

  await app.register(publicRoutes);
  await app.register(authRoutes);
  await app.register(stbRoutes);
  await app.register(devicesRoutes);
  await app.register(campaignsRoutes);
  await app.register(adminRoutes);
  return app;
}

async function main() {
  const app = await buildServer();
  await app.listen({ port: env.PORT, host: env.HOST });
  app.log.info(
    {
      chainId: env.CHAIN_ID,
      deviceRegistry: env.DEVICE_REGISTRY_ADDRESS,
      campaignEscrow: env.CAMPAIGN_ESCROW_ADDRESS,
      playLogVerifyingContract: env.PLAYLOG_VERIFYING_CONTRACT,
      aggregator: aggregatorAccount.address,
      demoMode: env.DEMO_MODE,
      storage: { media: env.PINATA_JWT ? 'pinata' : 'local', screenshots: env.STORAGE_SUPABASE ? 'supabase' : 'local' },
    },
    'backend siap',
  );

  const stopIndexer = startChainIndexer(tuning.indexerIntervalMs, (m) => app.log.warn(m));
  const cron = startSettlementCron(tuning.settleIntervalMs, (m) => app.log.info(m));
  const shutdown = async () => {
    stopIndexer();
    clearInterval(cron);
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (process.env.VITEST === undefined) void main();
