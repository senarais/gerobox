import 'server-only';
import { z } from 'zod';
import { syncIfStale } from '../aggregator/indexer';
import { requireUser } from '../auth/guards';
import { operatorWrite } from '../chain/client';
import type { Tables } from '../database.types';
import { big, db, must, num } from '../db';
import { env, tuning } from '../env';
import { ApiError, iso, parse, readJson, zAddress, zHour, zIdr } from '../http';
import { usedSlotsByHour } from '../scheduler/slots';
import { availableSummary, hoursView, localDate } from '../scheduler/time';
import { isOwnVenuePhotoUrl, MAX_VENUE_PHOTOS } from '../storage/storage';
import { hostDevice, isUnlocked, publicDevice } from './dto';
import { getPlaceDetails, type PlaceSnapshot, zPlaceId, zSessionToken } from './places';

const zCategory = z.enum(['COFFEESHOP', 'WARKOP', 'BARBERSHOP', 'KLINIK', 'OTHER']);
const zTimezone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'timezone IANA tidak valid');
const zPrimeHours = z.array(zHour).max(24).transform((a) => [...new Set(a)].sort((x, y) => x - y));
const zClose = z.coerce.number().int().min(1).max(24);
const zMaxSlots = z.coerce.number().int().min(1).max(12);
const zVenuePhotoUrls = z
  .array(z.string().trim().refine((u) => isOwnVenuePhotoUrl(u), 'URL foto tempat tidak valid'))
  .max(MAX_VENUE_PHOTOS, `maksimal ${MAX_VENUE_PHOTOS} foto`)
  .transform((a) => [...new Set(a)]);

const emptyPlaceColumns = (): Partial<Tables<'devices'>> => ({
  google_place_id: null,
  formatted_address: null,
  lat: null,
  lng: null,
  google_maps_uri: null,
  place_rating: null,
  place_user_ratings_total: null,
  place_photo_names: [],
  place_opening_hours: [],
  place_synced_at: null,
});

const placeColumns = (p: PlaceSnapshot): Partial<Tables<'devices'>> => ({
  google_place_id: p.googlePlaceId,
  formatted_address: p.formattedAddress || null,
  lat: p.lat,
  lng: p.lng,
  google_maps_uri: p.googleMapsUri,
  place_rating: p.placeRating,
  place_user_ratings_total: p.placeUserRatingsTotal,
  place_photo_names: p.placePhotoNames,
  place_opening_hours: p.placeOpeningHours,
  place_synced_at: new Date().toISOString(),
});

/** Validasi profil venue setelah digabung (PRD Backend §3.3 B4). */
function assertVenueProfile(d: { open_hour: number; close_hour: number; regular_price: bigint; prime_price: bigint; max_slots_per_hour: number }) {
  if (!(d.open_hour < d.close_hour)) throw new ApiError(400, 'INVALID_HOURS', 'openHour harus lebih kecil dari closeHour.');
  if (d.regular_price <= 0n) throw new ApiError(400, 'INVALID_PRICE', 'regularPrice harus > 0.');
  if (d.prime_price < d.regular_price) throw new ApiError(400, 'INVALID_PRICE', 'primePrice harus >= regularPrice.');
  if (d.max_slots_per_hour < 1 || d.max_slots_per_hour > 12) throw new ApiError(400, 'INVALID_SLOTS', 'maxSlotsPerHour harus 1..12.');
}

/** GET /devices — katalog layar publik untuk pengiklan. */
export async function listDevices(url: URL) {
  const q = parse(
    z.object({
      category: zCategory.optional(),
      location: z.string().max(100).optional(),
      search: z.string().max(100).optional(),
      openAt: zHour.optional(),
      tier: z.enum(['REGULAR', 'PRIME']).optional(),
      status: z.enum(['UNPAIRED', 'ACTIVE', 'PAUSED', 'SUSPENDED', 'ALL']).default('ACTIVE'),
    }),
    Object.fromEntries(url.searchParams),
  );
  // Escape wildcard ILIKE & pemisah filter PostgREST dari input pengguna.
  const like = (s: string) => `%${s.replace(/[%_\\,()*]/g, (m) => `\\${m}`)}%`;
  let query = db().from('devices').select('*').order('created_at', { ascending: false }).limit(200);
  if (q.status !== 'ALL') query = query.eq('status', q.status);
  if (q.category) query = query.eq('category', q.category);
  if (q.location) query = query.ilike('location_label', like(q.location));
  if (q.search) query = query.or(`name.ilike.${like(q.search)},location_label.ilike.${like(q.search)},formatted_address.ilike.${like(q.search)}`);
  if (q.openAt !== undefined) query = query.lte('open_hour', q.openAt).gt('close_hour', q.openAt);
  const devices = must(await query);

  const out = [];
  for (const d of devices) {
    const summary = availableSummary(d, await usedSlotsByHour(d.address));
    if (q.tier === 'PRIME' && summary.primeAvailable === 0) continue;
    if (q.tier === 'REGULAR' && summary.regularAvailable === 0) continue;
    out.push({ ...publicDevice(d), availableSlotsSummary: summary });
  }
  return { devices: out };
}

/** GET /devices/:address/slots — ketersediaan 24 jam (dayparting). */
export async function deviceSlots(rawAddress: string, url: URL) {
  const address = parse(zAddress, rawAddress);
  const { date } = parse(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }), Object.fromEntries(url.searchParams));
  const d = must(await db().from('devices').select('*').eq('address', address).maybeSingle());
  if (!d) throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Device tidak ditemukan.');
  // Kuota berlaku harian; untuk tanggal mendatang kampanye yang sudah berakhir sebelum tanggal itu tidak dihitung.
  const today = localDate(Date.now(), d.timezone);
  const at = date && date > today ? new Date(`${date}T00:00:00Z`) : new Date();
  return {
    deviceAddress: d.address,
    date: date ?? today,
    timezone: d.timezone,
    openHour: d.open_hour,
    closeHour: d.close_hour,
    maxSlotsPerHour: d.max_slots_per_hour,
    hours: hoursView(d, await usedSlotsByHour(address, at)),
  };
}

/** POST /devices/:address/pairing-init — Host memulai pairing 2-langkah. */
export async function pairingInit(req: Request, rawAddress: string) {
  const caller = await requireUser(req);
  const address = parse(zAddress, rawAddress);
  const b = parse(
    z.object({
      pairingCode: z.string().regex(/^[A-Za-z0-9]{4,12}$/).transform((s) => s.toUpperCase()),
      name: z.string().trim().min(1).max(120),
      category: zCategory,
      locationLabel: z.string().trim().max(200).default(''),
      openHour: zHour,
      closeHour: zClose,
      primeHours: zPrimeHours,
      regularPrice: zIdr,
      primePrice: zIdr,
      timezone: zTimezone.default('Asia/Jakarta'),
      maxSlotsPerHour: zMaxSlots.default(12),
      googlePlaceId: zPlaceId.optional(),
      placeSessionToken: zSessionToken.optional(),
      venuePhotoUrls: zVenuePhotoUrls.default([]),
    }),
    await readJson(req),
  );
  assertVenueProfile({
    open_hour: b.openHour,
    close_hour: b.closeHour,
    regular_price: b.regularPrice,
    prime_price: b.primePrice,
    max_slots_per_hour: b.maxSlotsPerHour,
  });
  const existing = must(await db().from('devices').select('registered_onchain').eq('address', address).maybeSingle());
  if (existing?.registered_onchain) throw new ApiError(409, 'ALREADY_REGISTERED', 'Device sudah terdaftar on-chain.');

  const place = b.googlePlaceId ? await getPlaceDetails(b.googlePlaceId, b.placeSessionToken) : null;
  const locationLabel = b.locationLabel || place?.locationLabel || '';
  const photoNames = b.venuePhotoUrls.length > 0 ? b.venuePhotoUrls : (place?.placePhotoNames ?? []);

  must(
    await db()
      .from('devices')
      .upsert(
        {
          address,
          pending_host_address: caller.account,
          pairing_code: b.pairingCode,
          pairing_signature: null,
          pairing_initiated_at: new Date().toISOString(),
          name: b.name,
          category: b.category,
          location_label: locationLabel,
          open_hour: b.openHour,
          close_hour: b.closeHour,
          prime_hours: b.primeHours,
          regular_price: num(b.regularPrice),
          prime_price: num(b.primePrice),
          timezone: b.timezone,
          max_slots_per_hour: b.maxSlotsPerHour,
          ...(place ? placeColumns(place) : emptyPlaceColumns()),
          place_photo_names: photoNames,
        },
        { onConflict: 'address' },
      ),
  );
  return { status: 'WAITING_DEVICE_SIGNATURE', deviceAddress: address, registryAddress: env().DEVICE_REGISTRY_ADDRESS };
}

/** PATCH /devices/:address — Host pemilik atau Admin. */
export async function patchDevice(req: Request, rawAddress: string) {
  const caller = await requireUser(req);
  const address = parse(zAddress, rawAddress);
  const b = parse(
    z
      .object({
        name: z.string().trim().min(1).max(120),
        category: zCategory,
        locationLabel: z.string().trim().max(200),
        openHour: zHour,
        closeHour: zClose,
        primeHours: zPrimeHours,
        regularPrice: zIdr,
        primePrice: zIdr,
        maxSlotsPerHour: zMaxSlots,
        timezone: zTimezone,
        status: z.enum(['ACTIVE', 'PAUSED']),
        googlePlaceId: zPlaceId.nullable(),
        placeSessionToken: zSessionToken,
        venuePhotoUrls: zVenuePhotoUrls,
      })
      .partial()
      .strict(),
    await readJson(req),
  );
  const d = must(await db().from('devices').select('*').eq('address', address).maybeSingle());
  if (!d) throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Device tidak ditemukan.');
  if (!caller.isAdmin && d.host_address !== caller.account) throw new ApiError(403, 'NOT_DEVICE_HOST', 'Hanya host pemilik device atau admin.');
  if (b.status === 'ACTIVE' && !d.registered_onchain) throw new ApiError(409, 'NOT_REGISTERED', 'Device belum terdaftar on-chain.');

  const existingManualPhotos = (d.place_photo_names ?? []).filter((n) => n.startsWith('https://'));
  let placePatch: Partial<Tables<'devices'>> = {};
  let autoLocation: string | undefined;
  if (b.googlePlaceId === null) {
    placePatch = { ...emptyPlaceColumns(), place_photo_names: existingManualPhotos };
  } else if (b.googlePlaceId !== undefined && b.googlePlaceId !== d.google_place_id) {
    const place = await getPlaceDetails(b.googlePlaceId, b.placeSessionToken);
    placePatch = {
      ...placeColumns(place),
      place_photo_names: existingManualPhotos.length > 0 ? existingManualPhotos : place.placePhotoNames,
    };
    if (b.locationLabel === undefined && !d.location_label && place.locationLabel) {
      autoLocation = place.locationLabel;
    }
  }

  const patch: Partial<Tables<'devices'>> = {
    ...(b.name !== undefined && { name: b.name }),
    ...(b.category !== undefined && { category: b.category }),
    ...(b.locationLabel !== undefined ? { location_label: b.locationLabel } : autoLocation ? { location_label: autoLocation } : {}),
    ...(b.openHour !== undefined && { open_hour: b.openHour }),
    ...(b.closeHour !== undefined && { close_hour: b.closeHour }),
    ...(b.primeHours !== undefined && { prime_hours: b.primeHours }),
    ...(b.regularPrice !== undefined && { regular_price: num(b.regularPrice) }),
    ...(b.primePrice !== undefined && { prime_price: num(b.primePrice) }),
    ...(b.maxSlotsPerHour !== undefined && { max_slots_per_hour: b.maxSlotsPerHour }),
    ...(b.timezone !== undefined && { timezone: b.timezone }),
    ...(b.status !== undefined && { status: b.status }),
    ...placePatch,
    ...(b.venuePhotoUrls !== undefined && { place_photo_names: b.venuePhotoUrls }),
  };
  const merged = { ...d, ...patch };
  assertVenueProfile({ ...merged, regular_price: big(merged.regular_price), prime_price: big(merged.prime_price) });
  // Status aktif dicatat di DeviceRegistry (settle menolak device nonaktif); operator yang mengirim tx.
  if (b.status !== undefined && b.status !== d.status) await operatorWrite('registry', 'setActive', [address, b.status === 'ACTIVE']);
  return hostDevice(must(await db().from('devices').update(patch).eq('address', address).select('*').single()));
}

/** GET /hosts/me/devices — daftar box + saldo Rupiah host (login Google). */
export async function hostDevices(req: Request) {
  const { account: address } = await requireUser(req);
  await syncIfStale();
  const [devices, settlements, [balance], withdrawals] = await Promise.all([
    db().from('devices').select('*').or(`host_address.eq.${address},pending_host_address.eq.${address}`).order('created_at', { ascending: false }).then(must),
    db().from('settlements').select('*, devices(name)').eq('host_address', address).order('created_at', { ascending: false }).then(must),
    db().rpc('host_balance', { p_account: address }).then(must),
    db().from('withdrawals').select('*').eq('account_id', address).order('created_at', { ascending: false }).limit(50).then(must),
  ]);
  const now = Date.now();
  return {
    devices: devices.map(hostDevice),
    summary: {
      totalEarnedIdr: String(balance?.earned ?? 0),
      pendingIdr: String(balance?.pending ?? 0),
      withdrawnIdr: String(balance?.withdrawn ?? 0),
      availableIdr: String(balance?.available ?? 0),
    },
    payouts: settlements.map((s) => ({
      id: String(s.id),
      payoutIdOnchain: String(s.payout_id_onchain),
      campaignId: String(s.campaign_id),
      deviceAddress: s.device_address,
      venueName: (s.devices as { name: string } | null)?.name ?? null,
      plays: s.plays,
      amountIdr: String(s.host_amount),
      proofRoot: s.proof_root,
      unlockAt: iso(s.unlock_at),
      disputed: s.disputed,
      slashed: s.slashed,
      unlocked: isUnlocked(s, now),
      txHash: s.tx_hash,
    })),
    withdrawals: withdrawals.map(withdrawalDto),
  };
}

export const withdrawalDto = (w: Tables<'withdrawals'>) => ({
  id: String(w.id),
  email: w.email,
  amountIdr: String(w.amount_idr),
  bankName: w.bank_name,
  accountNumber: w.account_number,
  accountHolder: w.account_holder,
  status: w.status,
  note: w.note,
  createdAt: w.created_at,
  processedAt: w.processed_at,
});

/** POST /withdrawals — host minta tarik saldo ke rekening (diproses manual admin). */
export async function requestWithdrawal(req: Request) {
  const s = await requireUser(req);
  const b = parse(
    z.object({
      amountIdr: zIdr.refine((v) => v >= 10_000n, 'minimal Rp10.000'),
      bankName: z.string().trim().min(2).max(60),
      accountNumber: z.string().trim().regex(/^[0-9]{5,20}$/, 'nomor rekening angka 5-20 digit'),
      accountHolder: z.string().trim().min(2).max(100),
    }),
    await readJson(req),
  );
  const { data, error } = await db().rpc('request_withdrawal', {
    w: {
      account_id: s.account,
      email: s.email,
      amount_idr: b.amountIdr.toString(),
      bank_name: b.bankName,
      account_number: b.accountNumber,
      account_holder: b.accountHolder,
    },
  });
  if (error?.message === 'INSUFFICIENT_BALANCE') {
    throw new ApiError(409, 'INSUFFICIENT_BALANCE', 'Saldo tersedia tidak cukup.', JSON.parse(error.details || '{}'));
  }
  if (error) throw new ApiError(500, 'DB_ERROR', `Database error: ${error.message}`);
  return withdrawalDto(data);
}

/** GET /public/stats — counter Landing Page, data real only. */
export async function publicStats() {
  await syncIfStale();
  const [stats, recent] = await Promise.all([
    db().rpc('public_stats', { p_online_sec: tuning().onlineTimeoutSec }).then(must),
    db()
      .from('play_logs')
      .select('id, campaign_id, device_address, played_at, screenshot_url, devices(name), settlements(proof_root, tx_hash)')
      .eq('status', 'VALID')
      .order('created_at', { ascending: false })
      .limit(10)
      .then(must),
  ]);
  return {
    ...(stats as Record<string, unknown>),
    recentProofs: recent.map((l) => {
      const st = l.settlements as { proof_root: string; tx_hash: string } | null;
      return {
        logId: String(l.id),
        campaignId: String(l.campaign_id),
        deviceAddress: l.device_address,
        venueName: (l.devices as { name: string } | null)?.name ?? null,
        playedAt: l.played_at,
        screenshotUrl: l.screenshot_url,
        proofRoot: st?.proof_root ?? null,
        txHash: st?.tx_hash ?? null,
      };
    }),
  };
}
