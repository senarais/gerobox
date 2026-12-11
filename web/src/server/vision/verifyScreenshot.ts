import 'server-only';
import { db, must } from '../db';
import { env } from '../env';

/**
 * Lapis 3 (advisory): AI vision Proof-of-Render.
 * Verifikasi screenshot yang diunggah STB — apakah iklan benar-benar tampil di layar.
 * Non-blocking: dipanggil lewat `after()` setelah response upload dikirim, plus sapuan cron sebagai jaring aman.
 * Hasil disimpan di kolom `screenshots.vision_*`. Tidak pernah menggagalkan alur STB.
 */

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

export type VisionVerdict = 'PASS' | 'FAIL' | 'UNSURE' | 'SKIPPED';
type ModelVerdict = { verdict: 'PASS' | 'FAIL' | 'UNSURE'; reason: string };

const SYSTEM_PROMPT =
  'You are a fraud-detection assistant for a digital-signage ad network. ' +
  'You receive one screenshot captured from a TV screen that is supposed to display a specific advertisement. ' +
  'Decide whether that advertisement is genuinely rendered on screen. ' +
  'Reply with ONLY a JSON object: {"verdict":"PASS"|"FAIL"|"UNSURE","reason":"<max 15 words>"}. ' +
  'FAIL if: the screen is black/off, shows an error, a desktop/menu, or clearly unrelated content (e.g. YouTube UI, browser, other media). ' +
  'PASS if an advertisement matching the described campaign is visible on screen. ' +
  'UNSURE only if the image is too blurred/dark to tell.';

/** Parse output model -> verdict. Toleran terhadap code fence / teks tambahan di sekitar JSON. */
export function parseVisionVerdict(text: string): ModelVerdict {
  const s = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  const raw = a >= 0 && b > a ? s.slice(a, b + 1) : s;
  let obj: { verdict?: unknown; reason?: unknown };
  try {
    obj = JSON.parse(raw) as { verdict?: unknown; reason?: unknown };
  } catch {
    return { verdict: 'UNSURE', reason: 'Output model tidak dapat diparsing.' };
  }
  const verdict = obj.verdict === 'PASS' || obj.verdict === 'FAIL' || obj.verdict === 'UNSURE' ? obj.verdict : 'UNSURE';
  const reason = typeof obj.reason === 'string' ? obj.reason.trim().slice(0, 200) : '';
  return { verdict, reason };
}

/** Unduh bytes screenshot dari Supabase Storage memakai `storage_key` (`<bucket>/<path>`). */
async function downloadScreenshot(storageKey: string): Promise<Buffer> {
  const slash = storageKey.indexOf('/');
  if (slash <= 0) throw new Error(`storage_key tidak valid: ${storageKey}`);
  const bucket = storageKey.slice(0, slash);
  const path = storageKey.slice(slash + 1);
  const { data, error } = await db().storage.from(bucket).download(path);
  if (error || !data) throw new Error(`Unduh screenshot gagal: ${error?.message ?? 'no data'}`);
  return Buffer.from(await data.arrayBuffer());
}

async function callVision(dataUrl: string, context: string): Promise<ModelVerdict> {
  const e = env();
  const res = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${e.OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'X-Title': 'Gerobox Vision',
      ...(e.APP_URL ? { 'HTTP-Referer': e.APP_URL } : {}),
    },
    body: JSON.stringify({
      model: e.VISION_MODEL,
      temperature: 0,
      max_tokens: 200,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: context },
            { type: 'image_url', image_url: { url: dataUrl } },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`OpenRouter HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
  const content = data.choices?.[0]?.message?.content;
  return parseVisionVerdict(typeof content === 'string' ? content : JSON.stringify(content ?? ''));
}

async function mark(id: number, verdict: VisionVerdict, reason: string) {
  must(
    await db()
      .from('screenshots')
      .update({ vision_verdict: verdict, vision_reason: reason, vision_checked_at: new Date().toISOString() })
      .eq('id', id),
  );
}

/**
 * Verifikasi satu screenshot. Idempoten: lewati bila sudah punya verdict.
 * Dedup: bila (campaign, device) sudah diverifikasi dalam VISION_DEDUP_MINUTES terakhir, tandai SKIPPED.
 */
export async function verifyScreenshotById(id: number): Promise<VisionVerdict | null> {
  if (!env().VISION_READY) return null;
  const row = must(await db().from('screenshots').select('*').eq('id', id).maybeSingle());
  if (!row || row.vision_verdict !== null) return null;

  const dedupMin = env().VISION_DEDUP_MINUTES;
  if (dedupMin > 0) {
    const since = new Date(Date.now() - dedupMin * 60_000).toISOString();
    const recent = must(
      await db()
        .from('screenshots')
        .select('id')
        .eq('campaign_id', row.campaign_id)
        .eq('device_address', row.device_address)
        .neq('id', row.id)
        .gte('vision_checked_at', since)
        .limit(1),
    );
    if (recent.length > 0) {
      await mark(row.id, 'SKIPPED', `Sudah diverifikasi < ${dedupMin} menit lalu untuk kampanye ini.`);
      return 'SKIPPED';
    }
  }

  const campaign = must(
    await db().from('campaigns').select('title, format, media_type, duration_sec').eq('id', row.campaign_id).maybeSingle(),
  );
  const buf = await downloadScreenshot(row.storage_key);
  const context =
    `This is a screenshot from an in-store TV. Expected advertisement — ` +
    `title: "${campaign?.title ?? 'n/a'}", format: ${campaign?.format ?? 'FULLSCREEN'}, ` +
    `media: ${campaign?.media_type ?? 'IMAGE'}, duration: ${campaign?.duration_sec ?? 15}s. ` +
    `Is this advertisement genuinely shown on screen?`;
  const dataUrl = `data:image/jpeg;base64,${buf.toString('base64')}`;

  const { verdict, reason } = await callVision(dataUrl, context);
  await mark(row.id, verdict, reason);
  return verdict;
}

/** Sapuan cron: verifikasi screenshot yang belum punya verdict (maks `limit`). */
export async function runVisionSweep(limit: number): Promise<{ checked: number; failed: number }> {
  if (!env().VISION_READY) return { checked: 0, failed: 0 };
  const pending = must(
    await db()
      .from('screenshots')
      .select('id')
      .is('vision_verdict', null)
      .order('captured_at', { ascending: true })
      .limit(limit),
  );
  let checked = 0;
  let failed = 0;
  for (const { id } of pending) {
    try {
      const v = await verifyScreenshotById(id);
      if (v !== null) checked += 1;
    } catch (e) {
      failed += 1;
      console.error(`vision verify gagal (screenshot ${id}):`, e instanceof Error ? e.message : e);
    }
  }
  return { checked, failed };
}
