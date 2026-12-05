import 'server-only';
import { randomBytes } from 'node:crypto';
import { db, must, num } from '../db';
import { env, tuning } from '../env';
import { activePlaylistLinks } from './slots';

const none = { captureNonce: null, targetCampaignId: null };

async function issue(device: string, campaignId: number) {
  const nonce = `chg_${randomBytes(6).toString('hex')}`;
  const expiresAt = new Date(Date.now() + tuning().challengeTtlSec * 1000).toISOString();
  must(await db().from('capture_challenges').insert({ nonce, device_address: device, campaign_id: campaignId, expires_at: expiresAt }));
  return { captureNonce: nonce, targetCampaignId: campaignId };
}

/**
 * Random Challenge Screenshot (PRD Backend §3.2 #3):
 * Prioritas 1: kampanye aktif yang `firstPlayCaptured == false`.
 * Prioritas 2: challenge acak (DEMO_MODE 1x/30 detik, normal ~1-2x/jam) bila device online & HDMI tersambung.
 */
export async function maybeIssueChallenge(deviceAddress: string, hdmiConnected: boolean) {
  const device = must(
    await db().from('devices').select('registered_onchain, status, last_challenge_at').eq('address', deviceAddress).maybeSingle(),
  );
  if (!device || !device.registered_onchain || device.status !== 'ACTIVE') return none;

  const links = await activePlaylistLinks(deviceAddress);
  if (links.length === 0) return none;

  const firstPlay = links.find((l) => !l.firstPlayCaptured);
  if (firstPlay) return issue(deviceAddress, firstPlay.campaignId);

  if (!hdmiConnected) return none;
  const now = Date.now();
  const due = env().DEMO_MODE
    ? now - (device.last_challenge_at ? Date.parse(device.last_challenge_at) : 0) >= tuning().challengeEverySec * 1000
    : Math.random() < tuning().challengeProbabilityPerHeartbeat;
  if (!due) return none;
  must(await db().from('devices').update({ last_challenge_at: new Date(now).toISOString() }).eq('address', deviceAddress));
  const target = links[Math.floor(Math.random() * links.length)];
  return issue(deviceAddress, target.campaignId);
}

/** Validasi & konsumsi nonce (sekali pakai, belum expired, milik device & kampanye) secara atomik. */
export async function consumeChallenge(nonce: string, deviceAddress: string, campaignId: bigint): Promise<boolean> {
  const rows = must(
    await db()
      .from('capture_challenges')
      .update({ used: true })
      .eq('nonce', nonce)
      .eq('used', false)
      .eq('device_address', deviceAddress)
      .eq('campaign_id', num(campaignId))
      .gt('expires_at', new Date().toISOString())
      .select('nonce'),
  );
  return rows.length === 1;
}
