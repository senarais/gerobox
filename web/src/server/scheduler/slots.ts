import 'server-only';
import type { Tables } from '../database.types';
import { big, db, must } from '../db';

type Campaign = Tables<'campaigns'>;

/** Kampanye ACTIVE, belum berakhir pada `at`, dan sisa anggaran >= price_per_play (PRD Backend §5.2). */
const counts = (c: Campaign, at: Date) =>
  c.status === 'ACTIVE' && new Date(c.ends_at) > at && big(c.budget) - big(c.spent_amount) >= big(c.price_per_play);

/** Link campaign_devices + kampanye untuk satu device. */
async function linksOf(deviceAddress: string) {
  return must(
    await db()
      .from('campaign_devices')
      .select('campaign_id, first_play_captured, campaigns!inner(*)')
      .eq('device_address', deviceAddress)
      .order('campaign_id'),
  ).map((l) => ({ campaignId: l.campaign_id, firstPlayCaptured: l.first_play_captured, campaign: l.campaigns as Campaign }));
}

/** usedSlots(D, h) untuk h = 0..23. */
export async function usedSlotsByHour(deviceAddress: string, at: Date = new Date()): Promise<number[]> {
  const used = new Array<number>(24).fill(0);
  for (const { campaign: c } of await linksOf(deviceAddress)) {
    if (!counts(c, at)) continue;
    for (let h = c.slot_start_hour; h <= c.slot_end_hour; h++) used[h] += c.slots_per_hour;
  }
  return used;
}

/** Kampanye yang sedang masuk playlist device (sama dengan filter GET /devices/:address/playlist). */
export async function activePlaylistLinks(deviceAddress: string) {
  const now = new Date();
  return (await linksOf(deviceAddress)).filter((l) => counts(l.campaign, now));
}
