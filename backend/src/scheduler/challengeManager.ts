import { randomBytes } from 'node:crypto';
import { env, tuning } from '../config/env.js';
import { prisma } from '../lib/db.js';

interface Challenge {
  device: string;
  campaignId: bigint;
  expiresAt: number;
}

// shortcut: challenge disimpan in-memory (hilang saat restart, 1 instance); upgrade ke tabel DB bila multi-instance.
const challenges = new Map<string, Challenge>();
const lastRandomChallengeAt = new Map<string, number>();

function purgeExpired(now: number) {
  for (const [nonce, c] of challenges) if (c.expiresAt <= now) challenges.delete(nonce);
}

function issue(device: string, campaignId: bigint, now: number) {
  const nonce = `chg_${randomBytes(6).toString('hex')}`;
  challenges.set(nonce, { device, campaignId, expiresAt: now + tuning.challengeTtlSec * 1000 });
  return { captureNonce: nonce, targetCampaignId: Number(campaignId) };
}

/** Kampanye yang sedang masuk playlist device (sama dengan filter GET /devices/:address/playlist). */
export async function activePlaylistLinks(deviceAddress: string) {
  const links = await prisma.campaignDevice.findMany({
    where: { deviceAddress, campaign: { status: 'ACTIVE', endsAt: { gt: new Date() } } },
    include: { campaign: true },
    orderBy: { campaignId: 'asc' },
  });
  return links.filter((l) => l.campaign.budget - l.campaign.spentAmount >= l.campaign.pricePerPlay);
}

/**
 * Random Challenge Screenshot (PRD Backend §3.2 #3):
 * Prioritas 1: kampanye aktif yang `firstPlayCaptured == false`.
 * Prioritas 2: challenge acak (DEMO_MODE 1x/30 detik, normal ~1-2x/jam) bila device online & HDMI tersambung.
 */
export async function maybeIssueChallenge(deviceAddress: string, hdmiConnected: boolean) {
  const none = { captureNonce: null, targetCampaignId: null };
  const device = await prisma.device.findUnique({ where: { address: deviceAddress } });
  if (!device || !device.registeredOnchain || device.status !== 'ACTIVE') return none;

  const links = await activePlaylistLinks(deviceAddress);
  if (links.length === 0) return none;
  const now = Date.now();
  purgeExpired(now);

  const firstPlay = links.find((l) => !l.firstPlayCaptured);
  if (firstPlay) return issue(deviceAddress, firstPlay.campaignId, now);

  if (!hdmiConnected) return none;
  const due = env.DEMO_MODE
    ? now - (lastRandomChallengeAt.get(deviceAddress) ?? 0) >= tuning.challengeEverySec * 1000
    : Math.random() < tuning.challengeProbabilityPerHeartbeat;
  if (!due) return none;
  lastRandomChallengeAt.set(deviceAddress, now);
  const target = links[Math.floor(Math.random() * links.length)];
  return issue(deviceAddress, target.campaignId, now);
}

/** Validasi & konsumsi nonce untuk POST /screenshots (sekali pakai, belum expired, milik device & kampanye). */
export function consumeChallenge(nonce: string, deviceAddress: string, campaignId: bigint): boolean {
  const c = challenges.get(nonce);
  if (!c || c.expiresAt <= Date.now() || c.device !== deviceAddress || c.campaignId !== campaignId) return false;
  challenges.delete(nonce);
  return true;
}
