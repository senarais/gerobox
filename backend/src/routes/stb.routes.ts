import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Address, Hex } from 'viem';
import { z } from 'zod';
import { isDeviceActiveOnchain, readDeviceOnchain } from '../chain/client.js';
import { env } from '../config/env.js';
import { prisma } from '../lib/db.js';
import { ApiError, nowSec, parse, zAddress, zBytes32, ZERO_BYTES32 } from '../lib/http.js';
import { activePlaylistLinks, consumeChallenge, maybeIssueChallenge } from '../scheduler/challengeManager.js';
import { hourStartSec } from '../scheduler/slotAvailability.js';
import { sha256Hex } from '../storage/pinata.js';
import { storeScreenshot } from '../storage/screenshotStore.js';
import { verifyPairingSignature } from '../verify/pairing.js';
import { evaluatePlayLog, type PlayLogPayload } from '../verify/playLogVerifier.js';

const INT64_MAX = 9_223_372_036_854_775_807n;
const INT32_MAX = 2_147_483_647;
const MAX_SCREENSHOT_BYTES = 200 * 1024;

const zSig = z.string().regex(/^0x[0-9a-fA-F]{130}$/, 'signature harus 65 byte');
const zUint = (max: bigint) =>
  z
    .union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)])
    .transform((v) => BigInt(v))
    .refine((v) => v <= max, 'di luar batas');
const truncate = (max: number) => z.string().transform((s) => s.slice(0, max));

const zParams = z.object({ address: zAddress });

/** Body `POST /heartbeat` (EXACT ApiClient.kt:80-91). */
const zHeartbeat = z.object({
  device: zAddress.optional(),
  hdmiConnected: z.boolean(),
  hpdRaw: truncate(16).optional(),
  edidLabel: truncate(120).optional(),
  edidHash: zBytes32.optional(),
  wifiSsid: truncate(64).optional(),
  wifiBssidHash: zBytes32.optional(),
  appVersion: truncate(32).optional(),
  cacheBytes: zUint(INT64_MAX).optional(),
  timestampSec: z.number().optional(),
});

/** Satu elemen `logs[]` (EXACT ApiClient.kt:137-139 & Models.kt:5-64). */
const zSignedLog = z.object({
  payload: z.object({
    campaignId: zUint(INT64_MAX),
    device: zAddress,
    mediaHash: zBytes32,
    playedAt: zUint(INT64_MAX),
    durationSec: z.number().int().min(0).max(INT32_MAX),
    seq: zUint(INT64_MAX),
    hdmiConnected: z.boolean(),
    edidHash: zBytes32,
    wifiBssidHash: zBytes32,
    screenshotHash: zBytes32,
  }),
  signature: zSig,
  uploaded: z.boolean().optional(),
});

// Rate limit per IP + deviceAddress (PRD Backend §3.1).
const stbRateLimit = (max: number) => ({
  rateLimit: {
    max: env.DEMO_MODE ? max * 4 : max,
    timeWindow: '1 minute',
    keyGenerator: (req: FastifyRequest) => `${req.ip}:${(req.params as { address?: string })?.address ?? ''}`,
  },
});

export default async function stbRoutes(app: FastifyInstance) {
  // 1. GET /devices/:address/pairing-status — dipoll STB (3 detik) & Web Host (2 detik).
  app.get('/devices/:address/pairing-status', { config: stbRateLimit(120) }, async (req) => {
    const { address } = parse(zParams, req.params);
    const d = await prisma.device.findUnique({ where: { address } });
    if (!d) {
      return {
        registered: false,
        hostAddress: null,
        registryAddress: env.DEVICE_REGISTRY_ADDRESS,
        signature: null,
        edidHash: null,
        wifiBssidHash: null,
      };
    }
    let registered = d.registeredOnchain;
    let hostAddress = registered ? d.hostAddress : d.pendingHostAddress;
    // Fallback bila indexer belum mengejar: DeviceRegistry.hostOf(device) != 0x0.
    if (!registered && d.pairingSignature) {
      const onchain = await readDeviceOnchain(address as Address).catch(() => null);
      if (onchain && onchain.host !== '0x0000000000000000000000000000000000000000') {
        registered = true;
        hostAddress = onchain.host.toLowerCase();
        await prisma.device.update({
          where: { address },
          data: {
            registeredOnchain: true,
            hostAddress,
            status: onchain.active ? 'ACTIVE' : 'PAUSED',
            registeredAt: new Date(Number(onchain.registeredAt) * 1000),
            pendingHostAddress: null,
          },
        });
      }
    }
    return {
      registered,
      hostAddress,
      registryAddress: env.DEVICE_REGISTRY_ADDRESS,
      signature: d.pairingSignature,
      edidHash: d.edidHash,
      wifiBssidHash: d.wifiBssidHash,
    };
  });

  // 2. POST /devices/:address/pairing-signature — STB kirim signature EIP-191 pairing.
  app.post('/devices/:address/pairing-signature', { config: stbRateLimit(30) }, async (req) => {
    const { address } = parse(zParams, req.params);
    const body = parse(
      z.object({ device: zAddress, hostAddress: zAddress, signature: zSig, edidHash: zBytes32, wifiBssidHash: zBytes32 }),
      req.body,
    );
    if (body.device !== address) throw new ApiError(400, 'DEVICE_MISMATCH', 'Field device tidak sama dengan path address.');

    const d = await prisma.device.findUnique({ where: { address } });
    if (!d || !d.pendingHostAddress) throw new ApiError(409, 'NO_PENDING_PAIRING', 'Host belum memanggil pairing-init.');
    if (d.registeredOnchain) throw new ApiError(409, 'ALREADY_REGISTERED', 'Device sudah terdaftar on-chain.');
    if (d.pendingHostAddress !== body.hostAddress) {
      throw new ApiError(409, 'HOST_MISMATCH', 'hostAddress tidak cocok dengan pairing-init terakhir.');
    }
    const ok = await verifyPairingSignature({
      device: address as Address,
      hostAddress: body.hostAddress as Address,
      chainId: env.CHAIN_ID,
      registryAddress: env.DEVICE_REGISTRY_ADDRESS,
      signature: body.signature as Hex,
    });
    if (!ok) throw new ApiError(400, 'INVALID_SIGNATURE', 'Signature pairing tidak valid untuk device ini.');

    await prisma.device.update({
      where: { address },
      data: { pairingSignature: body.signature.toLowerCase(), edidHash: body.edidHash, wifiBssidHash: body.wifiBssidHash },
    });
    return { ok: true, device: address, status: 'SIGNATURE_STORED' };
  });

  // 3. POST /heartbeat (+ alias /devices/:address/heartbeat).
  const heartbeat = async (req: FastifyRequest) => {
    const body = parse(zHeartbeat, req.body);
    const pathAddr = (req.params as { address?: string }).address;
    const fromPath = pathAddr ? parse(zParams, req.params).address : undefined;
    if (fromPath && body.device && fromPath !== body.device) {
      throw new ApiError(400, 'DEVICE_MISMATCH', 'Field device tidak sama dengan path address.');
    }
    const address = fromPath ?? body.device;
    if (!address) throw new ApiError(400, 'VALIDATION_ERROR', 'Field device wajib diisi.');

    const telemetry = {
      lastHdmiState: body.hdmiConnected,
      lastHpdRaw: body.hpdRaw,
      edidLabel: body.edidLabel,
      wifiSsid: body.wifiSsid,
      appVersion: body.appVersion,
      cacheBytes: body.cacheBytes,
      lastHeartbeatAt: new Date(),
    };
    const existing = await prisma.device.findUnique({ where: { address } });
    // Anomali: hash berubah dari profil onboarding (keduanya bukan ZERO_BYTES32).
    const changed = (incoming?: string, onboarding?: string | null) =>
      !!incoming && incoming !== ZERO_BYTES32 && !!onboarding && onboarding !== ZERO_BYTES32 && incoming !== onboarding;
    const anomaly =
      !!existing?.registeredOnchain &&
      (changed(body.edidHash, existing.edidHash) || changed(body.wifiBssidHash, existing.wifiBssidHash));

    await prisma.device.upsert({
      where: { address },
      create: { address, ...telemetry },
      update: { ...telemetry, ...(anomaly ? { anomalyFlag: true } : {}) },
    });
    const challenge = await maybeIssueChallenge(address, body.hdmiConnected);
    return { serverTimestampSec: nowSec(), ...challenge };
  };
  app.post('/heartbeat', { config: stbRateLimit(60) }, heartbeat);
  app.post('/devices/:address/heartbeat', { config: stbRateLimit(60) }, heartbeat);

  // 4. GET /devices/:address/playlist (EXACT Models.kt:66-114).
  app.get('/devices/:address/playlist', { config: stbRateLimit(60) }, async (req) => {
    const { address } = parse(zParams, req.params);
    const d = await prisma.device.findUnique({ where: { address } });
    if (!d) throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Device belum terdaftar.');
    const links = await activePlaylistLinks(address);
    return {
      openHour: d.openHour,
      closeHour: d.closeHour,
      venueName: d.name,
      campaigns: links.map(({ campaign: c }) => ({
        id: Number(c.id),
        mediaUrl: c.mediaUrl,
        mediaHash: c.mediaHash,
        mediaType: c.mediaType,
        durationSec: c.durationSec,
        slotStartHour: c.slotStartHour,
        slotEndHour: c.slotEndHour,
        format: c.format, // "FULLSCREEN" | "LBAR"
      })),
    };
  });

  // 5. POST /logs — batch PlayLog, 7 aturan verifikasi. Selalu 200 agar LogQueue STB tidak retry log yang ditolak.
  app.post('/logs', { config: stbRateLimit(120), bodyLimit: 2 * 1024 * 1024 }, async (req) => {
    const { logs } = parse(z.object({ logs: z.array(z.unknown()).max(500) }), req.body);

    type Item = { payload: PlayLogPayload; signature: Hex };
    const results: { seq: number | null; status: 'VALID' | 'REJECTED'; rejectReason: string | null }[] = [];
    const items: Item[] = [];
    for (const raw of logs) {
      const r = zSignedLog.safeParse(raw);
      if (r.success) {
        items.push({ payload: r.data.payload as PlayLogPayload, signature: r.data.signature as Hex });
      } else {
        // Bentuk tidak valid -> tidak mungkin punya signature sah; ditolak tanpa disimpan (kolom/FK tidak terpenuhi).
        const seq = Number((raw as { payload?: { seq?: unknown } })?.payload?.seq);
        results.push({ seq: Number.isFinite(seq) ? seq : null, status: 'REJECTED', rejectReason: 'INVALID_SIGNATURE' });
      }
    }
    items.sort((a, b) => (a.payload.seq < b.payload.seq ? -1 : a.payload.seq > b.payload.seq ? 1 : 0));

    // Status DeviceRegistry on-chain, sekali per device per batch. Gagal RPC -> 5xx agar STB mengirim ulang.
    const onchainActive = new Map<string, boolean>();
    for (const dev of new Set(items.map((i) => i.payload.device))) {
      const row = await prisma.device.findUnique({ where: { address: dev }, select: { registeredOnchain: true } });
      onchainActive.set(dev, row?.registeredOnchain ? await isDeviceActiveOnchain(dev) : false);
    }

    for (const { payload: p, signature } of items) {
      const res = await prisma.$transaction(async (tx) => {
        // Row lock: dua batch paralel dari device yang sama tidak bisa balapan lastSeq.
        await tx.$queryRaw`SELECT address FROM devices WHERE address = ${p.device} FOR UPDATE`;
        const device = await tx.device.findUnique({ where: { address: p.device } });
        const campaign = await tx.campaign.findUnique({ where: { id: p.campaignId } });
        const linked =
          !!device &&
          !!campaign &&
          !!(await tx.campaignDevice.findUnique({
            where: { campaignId_deviceAddress: { campaignId: p.campaignId, deviceAddress: p.device } },
          }));
        const hs = BigInt(hourStartSec(Number(p.playedAt)));
        const validInHour = device
          ? await tx.playLog.count({
              where: { deviceAddress: p.device, status: 'VALID', playedAt: { gte: hs, lt: hs + 3600n } },
            })
          : 0;

        const v = await evaluatePlayLog(p, signature, {
          chainId: env.CHAIN_ID,
          verifyingContract: env.PLAYLOG_VERIFYING_CONTRACT,
          demoMode: env.DEMO_MODE,
          devMode: env.DEMO_MODE || env.NODE_ENV !== 'production',
          serverNowSec: nowSec(),
          device,
          onchainActive: onchainActive.get(p.device) ?? false,
          campaign,
          linked,
          validInHour,
        });

        // FK play_logs -> devices & campaigns: log tanpa device/kampanye di DB tidak dapat disimpan.
        if (device && campaign) {
          const shot =
            p.screenshotHash !== ZERO_BYTES32
              ? await tx.screenshot.findFirst({
                  where: { deviceAddress: p.device, sha256: p.screenshotHash },
                  orderBy: { capturedAt: 'desc' },
                })
              : null;
          await tx.playLog.create({
            data: {
              deviceAddress: p.device,
              campaignId: p.campaignId,
              seq: p.seq,
              playedAt: p.playedAt,
              durationSec: p.durationSec,
              hdmiConnected: p.hdmiConnected,
              mediaHash: p.mediaHash,
              edidHash: p.edidHash,
              wifiBssidHash: p.wifiBssidHash,
              screenshotHash: p.screenshotHash,
              screenshotUrl: shot?.url ?? null,
              signature: signature.toLowerCase(),
              status: v.reason ? 'REJECTED' : 'VALID',
              rejectReason: v.reason,
            },
          });
          if (linked && p.screenshotHash !== ZERO_BYTES32) {
            await tx.campaignDevice.update({
              where: { campaignId_deviceAddress: { campaignId: p.campaignId, deviceAddress: p.device } },
              data: { firstPlayCaptured: true },
            });
          }
        }
        // lastSeq/lastPlayedAt HANYA diupdate untuk log VALID (anti-DoS seq raksasa).
        if (device && !v.reason) {
          await tx.device.update({ where: { address: p.device }, data: { lastSeq: p.seq, lastPlayedAt: p.playedAt } });
        }
        if (device && v.anomaly) await tx.device.update({ where: { address: p.device }, data: { anomalyFlag: true } });
        return v;
      });
      results.push({ seq: Number(p.seq), status: res.reason ? 'REJECTED' : 'VALID', rejectReason: res.reason });
    }

    const valid = results.filter((r) => r.status === 'VALID').length;
    return { processed: results.length, valid, rejected: results.length - valid, results };
  });

  // 6. POST /screenshots — multipart dari ScreenCapturer.kt (First-Play Capture / Random Challenge).
  app.post('/screenshots', { config: stbRateLimit(30) }, async (req, reply) => {
    const fields: Record<string, string> = {};
    let file: Buffer | null = null;
    try {
      for await (const part of req.parts({ limits: { fileSize: MAX_SCREENSHOT_BYTES, files: 1, fields: 10 } })) {
        if (part.type === 'file') {
          const buf = await part.toBuffer();
          if (part.fieldname === 'file') file = buf;
        } else {
          fields[part.fieldname] = String(part.value);
        }
      }
    } catch (e) {
      if ((e as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') {
        throw new ApiError(413, 'FILE_TOO_LARGE', 'Screenshot maksimal 200 KB.');
      }
      throw e;
    }
    const f = parse(
      z.object({
        device: zAddress,
        campaignId: z.string().regex(/^\d{1,18}$/).transform((v) => BigInt(v)),
        sha256: zBytes32,
        nonce: z.string().max(64).optional(),
      }),
      fields,
    );
    if (!file || file.length === 0) throw new ApiError(400, 'FILE_REQUIRED', 'Part "file" (JPEG) wajib ada.');
    if (!(file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff)) {
      throw new ApiError(400, 'INVALID_JPEG', 'File bukan JPEG (magic bytes FF D8 FF).');
    }
    const actual = sha256Hex(file);
    if (actual !== f.sha256) {
      throw new ApiError(400, 'HASH_MISMATCH', 'SHA-256 file tidak cocok dengan field sha256.', { expected: f.sha256, actual });
    }
    const link = await prisma.campaignDevice.findUnique({
      where: { campaignId_deviceAddress: { campaignId: f.campaignId, deviceAddress: f.device } },
    });
    if (!link) throw new ApiError(404, 'CAMPAIGN_NOT_LINKED', 'Kampanye tidak terhubung ke device ini.');
    if (f.nonce && !consumeChallenge(f.nonce, f.device, f.campaignId)) {
      throw new ApiError(400, 'INVALID_CHALLENGE', 'captureNonce tidak dikenal, sudah dipakai, atau kedaluwarsa.');
    }

    const { storageKey, url } = await storeScreenshot(file, f.device, f.campaignId, f.sha256);
    const shot = await prisma.screenshot.create({
      data: {
        deviceAddress: f.device,
        campaignId: f.campaignId,
        sha256: f.sha256,
        nonce: f.nonce ?? null,
        storageKey,
        url,
        sizeBytes: file.length,
      },
    });
    // Backfill play_logs yang masuk lebih dulu dengan screenshot_hash yang sama.
    await prisma.playLog.updateMany({
      where: { deviceAddress: f.device, screenshotHash: f.sha256, screenshotUrl: null },
      data: { screenshotUrl: url },
    });
    return reply.code(201).send({ id: shot.id.toString(), url, sha256: f.sha256, sizeBytes: file.length });
  });
}
