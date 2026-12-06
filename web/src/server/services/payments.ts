import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { keccak256, parseEventLogs, stringToHex, type Hex } from 'viem';
import { z } from 'zod';
import { requireUser } from '../auth/guards';
import { CampaignEscrowAbi, chain, operatorWrite } from '../chain/client';
import type { Tables } from '../database.types';
import { db, must } from '../db';
import { env } from '../env';
import { ApiError, parse, readJson } from '../http';

type Payment = Tables<'payments'>;

/** Metadata kampanye yang disimpan sampai pembayaran lunas (kolom = parameter RPC register_campaign). */
export interface CampaignDraft {
  title: string;
  media_cid: string;
  media_url: string;
  media_hash: string;
  media_type: 'VIDEO' | 'IMAGE';
  format: 'FULLSCREEN' | 'LBAR';
  duration_sec: number;
  slot_tier: 'REGULAR' | 'PRIME';
  slot_start_hour: number;
  slot_end_hour: number;
  slots_per_hour: number;
  price_per_play: string;
  budget: string;
  ends_at: string;
  devices: string[];
}

const basicAuth = () => `Basic ${Buffer.from(`${env().MIDTRANS_SERVER_KEY}:`).toString('base64')}`;

async function midtrans<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: basicAuth() },
  });
  const body = (await res.json().catch(() => null)) as T & { error_messages?: string[]; status_message?: string };
  if (!res.ok) {
    throw new ApiError(502, 'MIDTRANS_ERROR', `Midtrans: ${body?.error_messages?.join('; ') ?? body?.status_message ?? res.status}`);
  }
  return body;
}

/** Buat order PENDING + Snap token. Dipanggil POST /campaigns setelah validasi device & slot. */
export async function createSnapOrder(p: { account: string; email: string; grossIdr: bigint; draft: CampaignDraft; origin: string }) {
  const orderId = `ADS-${Date.now()}-${randomBytes(3).toString('hex')}`;
  must(
    await db().from('payments').insert({
      order_id: orderId,
      account_id: p.account,
      email: p.email,
      gross_idr: Number(p.grossIdr),
      draft: p.draft as never,
    }),
  );
  const snap = await midtrans<{ token: string; redirect_url: string }>(`${env().MIDTRANS_SNAP}/snap/v1/transactions`, {
    method: 'POST',
    body: JSON.stringify({
      transaction_details: { order_id: orderId, gross_amount: Number(p.grossIdr) },
      item_details: [{ id: 'ad-budget', name: `Budget iklan: ${p.draft.title}`.slice(0, 50), price: Number(p.grossIdr), quantity: 1 }],
      customer_details: { email: p.email },
      // Bayar harus selesai sebelum endsAt (createCampaign menolak endsAt yang sudah lewat).
      expiry: { unit: 'minutes', duration: Math.max(5, Math.min(60, Math.floor((Date.parse(p.draft.ends_at) - Date.now()) / 60_000) - 3)) },
      callbacks: { finish: `${env().APP_URL ?? p.origin}/advertiser?order=${orderId}` },
    }),
  });
  return { orderId, snapToken: snap.token, redirectUrl: snap.redirect_url };
}

type MidtransStatus = { order_id: string; transaction_status: string; fraud_status?: string; gross_amount: string; status_code: string };

export const isPaid = (s: Pick<MidtransStatus, 'transaction_status' | 'fraud_status'>) =>
  s.transaction_status === 'settlement' || (s.transaction_status === 'capture' && (s.fraud_status ?? 'accept') === 'accept');
const isDead = (s: Pick<MidtransStatus, 'transaction_status'>) => ['deny', 'cancel', 'expire', 'failure'].includes(s.transaction_status);

/** signature_key = SHA512(order_id + status_code + gross_amount + ServerKey). */
export function midtransSignatureOk(b: { order_id: string; status_code: string; gross_amount: string; signature_key: string }, serverKey: string) {
  const expected = createHash('sha512').update(`${b.order_id}${b.status_code}${b.gross_amount}${serverKey}`).digest('hex');
  return expected === b.signature_key;
}

/**
 * Sumber kebenaran = GET /v2/{order}/status ke Midtrans (bukan isi notifikasi).
 * Idempoten: aman dipanggil berulang dari webhook maupun polling client.
 */
export async function refreshOrder(orderId: string): Promise<Payment> {
  const row = must(await db().from('payments').select('*').eq('order_id', orderId).maybeSingle());
  if (!row) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order tidak ditemukan.');
  if (row.status !== 'PENDING' && row.status !== 'PAID' && row.status !== 'FAILED_ONCHAIN' && row.status !== 'SUBMITTING') return row;

  if (row.status === 'PENDING') {
    const st = await midtrans<MidtransStatus>(`${env().MIDTRANS_API}/v2/${encodeURIComponent(orderId)}/status`).catch((e) => {
      // 404 = user belum memilih metode bayar di Snap.
      if (e instanceof ApiError) return null;
      throw e;
    });
    // Belum memilih metode bayar: Midtrans menjawab status_code "404" (kadang dengan HTTP 200).
    if (!st || st.status_code === '404' || !st.transaction_status) return row;
    if (Math.round(Number(st.gross_amount)) !== row.gross_idr) throw new ApiError(409, 'AMOUNT_MISMATCH', 'Nominal Midtrans tidak cocok dengan order.');
    const next = isPaid(st) ? 'PAID' : isDead(st) ? 'EXPIRED' : 'PENDING';
    must(
      await db()
        .from('payments')
        .update({ status: next, midtrans_status: st.transaction_status, updated_at: new Date().toISOString() })
        .eq('order_id', orderId)
        .eq('status', 'PENDING'),
    );
    if (next !== 'PAID') return must(await db().from('payments').select('*').eq('order_id', orderId).single());
  }
  return activateOrder(orderId);
}

const STALE_SUBMIT_MS = 2 * 60_000;

/** Order lunas -> CampaignEscrow.createCampaign() oleh operator -> metadata kampanye ke DB. */
export async function activateOrder(orderId: string): Promise<Payment> {
  const now = new Date();
  const stale = new Date(now.getTime() - STALE_SUBMIT_MS).toISOString();
  // Klaim atomik: hanya satu proses yang mengirim tx untuk order ini.
  const [p] = must(
    await db()
      .from('payments')
      .update({ status: 'SUBMITTING', updated_at: now.toISOString() })
      .eq('order_id', orderId)
      .or(`status.in.(PAID,FAILED_ONCHAIN),and(status.eq.SUBMITTING,updated_at.lt.${stale})`)
      .select('*'),
  );
  if (!p) return must(await db().from('payments').select('*').eq('order_id', orderId).single());

  const d = p.draft as unknown as CampaignDraft;
  const setRow = async (patch: Partial<Payment>) =>
    must(await db().from('payments').update({ ...patch, updated_at: new Date().toISOString() }).eq('order_id', orderId).select('*').single());

  try {
    const { publicClient } = chain();
    // tx_hash tersimpan = tx sebelumnya sudah terkirim; tunggu, jangan kirim ulang (cegah kampanye ganda).
    const receipt = p.tx_hash
      ? await publicClient.waitForTransactionReceipt({ hash: p.tx_hash as Hex, timeout: 60_000 })
      : (
          await operatorWrite(
            'escrow',
            'createCampaign',
            [
              p.account_id,
              d.media_hash,
              BigInt(d.budget),
              BigInt(d.price_per_play),
              BigInt(Math.floor(Date.parse(d.ends_at) / 1000)),
              keccak256(stringToHex(orderId)),
            ],
            async (hash) => void (await setRow({ tx_hash: hash })),
          )
        ).receipt;
    if (receipt.status !== 'success') {
      await setRow({ tx_hash: null });
      throw new Error(`createCampaign revert: ${receipt.transactionHash}`);
    }
    const [ev] = parseEventLogs({ abi: CampaignEscrowAbi, logs: receipt.logs, eventName: 'CampaignCreated' }) as unknown as {
      args: { campaignId: bigint };
    }[];
    if (!ev) throw new Error(`Event CampaignCreated tidak ada di ${receipt.transactionHash}`);
    const campaignId = ev.args.campaignId.toString();

    const { devices, ...c } = d;
    const { error } = await db().rpc('register_campaign', {
      c: { ...c, id: campaignId, advertiser: p.account_id, status: 'ACTIVE', tx_hash: receipt.transactionHash },
      p_devices: devices,
    });
    if (error && error.message !== 'CAMPAIGN_ALREADY_REGISTERED') {
      // shortcut: kuota slot penuh setelah bayar -> admin refund manual via dashboard Midtrans.
      if (error.message === 'SLOT_CAPACITY_EXCEEDED') {
        await operatorWrite('escrow', 'setActive', [BigInt(campaignId), false]).catch(() => null);
        return setRow({ status: 'NEEDS_REFUND', campaign_id: Number(campaignId), error: `SLOT_CAPACITY_EXCEEDED ${error.details ?? ''}` });
      }
      throw new Error(error.message);
    }
    return setRow({ status: 'ACTIVE', campaign_id: Number(campaignId), error: null });
  } catch (e) {
    await setRow({ status: 'FAILED_ONCHAIN', error: e instanceof Error ? e.message.slice(0, 500) : String(e) });
    throw e;
  }
}

/** POST /payments/midtrans-webhook — Payment Notification URL di dashboard Midtrans. */
export async function midtransWebhook(req: Request) {
  const b = parse(
    z.object({ order_id: z.string().max(64), status_code: z.string(), gross_amount: z.string(), signature_key: z.string() }).passthrough(),
    await readJson(req),
  );
  if (!midtransSignatureOk(b, env().MIDTRANS_SERVER_KEY)) throw new ApiError(401, 'INVALID_SIGNATURE', 'signature_key tidak valid.');
  // Order bukan milik app ini (mis. tes notifikasi dashboard) -> 200 agar Midtrans tidak retry terus.
  const exists = must(await db().from('payments').select('order_id').eq('order_id', b.order_id).maybeSingle());
  if (!exists) return { ok: true, ignored: true };
  // Gagal on-chain -> 500 supaya Midtrans mengirim ulang notifikasi (retry otomatis).
  const p = await refreshOrder(b.order_id);
  return { ok: true, status: p.status };
}

export const paymentDto = (p: Payment) => ({
  orderId: p.order_id,
  status: p.status,
  midtransStatus: p.midtrans_status,
  grossIdr: String(p.gross_idr),
  title: (p.draft as unknown as CampaignDraft).title,
  campaignId: p.campaign_id ? String(p.campaign_id) : null,
  txHash: p.tx_hash,
  error: p.error,
  createdAt: p.created_at,
});

/** GET /payments/:orderId — client polling setelah Snap ditutup (juga jalan tanpa webhook di localhost). */
export async function paymentStatus(req: Request, orderId: string) {
  const s = await requireUser(req);
  const row = must(await db().from('payments').select('account_id').eq('order_id', orderId).maybeSingle());
  if (!row || row.account_id !== s.account) throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order tidak ditemukan.');
  return paymentDto(await refreshOrder(orderId).catch(async (e) => {
    console.error('refreshOrder', e);
    return must(await db().from('payments').select('*').eq('order_id', orderId).single());
  }));
}

/** GET /payments — order milik user (menunggu bayar / gagal / perlu refund). */
export async function listPayments(req: Request) {
  const s = await requireUser(req);
  const rows = must(await db().from('payments').select('*').eq('account_id', s.account).order('created_at', { ascending: false }).limit(50));
  return { payments: rows.map(paymentDto) };
}

