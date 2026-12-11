import 'server-only';
import { z } from 'zod';
import { db, must } from '../db';
import { env } from '../env';
import { ApiError } from '../http';

const PLACES_BASE = 'https://places.googleapis.com/v1';
const PHOTO_NAME_RE = /^places\/[A-Za-z0-9_-]{10,255}\/photos\/[A-Za-z0-9_-]{10,512}$/;

export const zPlaceId = z.string().regex(/^[A-Za-z0-9_-]{10,255}$/, 'googlePlaceId tidak valid');
export const zSessionToken = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'sessionToken tidak valid');

export interface PlaceSuggestion {
  placeId: string;
  mainText: string;
  secondaryText: string;
  text: string;
}

export interface PlaceSnapshot {
  googlePlaceId: string;
  displayName: string;
  formattedAddress: string;
  locationLabel: string;
  lat: number | null;
  lng: number | null;
  googleMapsUri: string | null;
  placeRating: number | null;
  placeUserRatingsTotal: number | null;
  placePhotoNames: string[];
  placeOpeningHours: string[];
}

export const isValidPhotoName = (name: string): boolean => PHOTO_NAME_RE.test(name);

export const placePhotoProxyUrl = (photoName: string, width = 600): string =>
  `/api/places/photo?name=${encodeURIComponent(photoName)}&w=${width}`;

interface AddressComponent {
  longText?: string;
  shortText?: string;
  types?: string[];
}

/** Ambil label ringkas "Kecamatan, Kota" dari addressComponents atau fallback 2 bagian pertama formattedAddress. */
export function extractLocationLabel(components: AddressComponent[] | undefined, formattedAddress: string): string {
  const list = Array.isArray(components) ? components : [];
  const pick = (types: string[]) => {
    for (const t of types) {
      const found = list.find((c) => Array.isArray(c.types) && c.types.includes(t) && c.longText);
      if (found?.longText) return found.longText.trim();
    }
    return '';
  };

  const sub = pick(['administrative_area_level_3', 'sublocality_level_1', 'locality']);
  const city = pick(['administrative_area_level_2', 'administrative_area_level_1']);
  const parts = [sub, city].filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i);
  if (parts.length > 0) return parts.join(', ').slice(0, 200);

  return formattedAddress
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(', ')
    .slice(0, 200);
}

/** Parse respons Places API (New) `GET /v1/places/{id}` menjadi snapshot yang aman disimpan ke DB. */
export function parsePlaceDetails(raw: unknown, fallbackPlaceId: string): PlaceSnapshot {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const id = typeof r.id === 'string' && r.id ? r.id : fallbackPlaceId;
  const displayObj = r.displayName as { text?: unknown } | undefined;
  const displayName = typeof displayObj?.text === 'string' ? displayObj.text.trim() : '';
  const formattedAddress = typeof r.formattedAddress === 'string' ? r.formattedAddress.trim() : '';
  const components = Array.isArray(r.addressComponents) ? (r.addressComponents as AddressComponent[]) : undefined;
  const loc = r.location as { latitude?: unknown; longitude?: unknown } | undefined;
  const lat = typeof loc?.latitude === 'number' && Number.isFinite(loc.latitude) ? loc.latitude : null;
  const lng = typeof loc?.longitude === 'number' && Number.isFinite(loc.longitude) ? loc.longitude : null;
  const googleMapsUri = typeof r.googleMapsUri === 'string' && r.googleMapsUri.startsWith('https://') ? r.googleMapsUri : null;
  const placeRating = typeof r.rating === 'number' && Number.isFinite(r.rating) ? Math.round(r.rating * 10) / 10 : null;
  const placeUserRatingsTotal =
    typeof r.userRatingCount === 'number' && Number.isInteger(r.userRatingCount) ? r.userRatingCount : null;

  const rawPhotos = Array.isArray(r.photos) ? (r.photos as { name?: unknown }[]) : [];
  const placePhotoNames = rawPhotos
    .map((p) => (typeof p?.name === 'string' ? p.name : ''))
    .filter(isValidPhotoName)
    .slice(0, 5);

  const regHours = r.regularOpeningHours as { weekdayDescriptions?: unknown } | undefined;
  const placeOpeningHours = Array.isArray(regHours?.weekdayDescriptions)
    ? regHours.weekdayDescriptions.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 7)
    : [];

  return {
    googlePlaceId: id,
    displayName,
    formattedAddress,
    locationLabel: extractLocationLabel(components, formattedAddress),
    lat,
    lng,
    googleMapsUri,
    placeRating,
    placeUserRatingsTotal,
    placePhotoNames,
    placeOpeningHours,
  };
}

/** GET /api/places/autocomplete — cari tempat usaha di Indonesia via Google Places API (New). */
export async function autocompletePlaces(
  input: string,
  sessionToken?: string,
): Promise<{ configured: boolean; suggestions: PlaceSuggestion[] }> {
  const key = env().GOOGLE_MAPS_API_KEY;
  if (!key) return { configured: false, suggestions: [] };
  const q = input.trim();
  if (q.length < 2) return { configured: true, suggestions: [] };

  const res = await fetch(`${PLACES_BASE}/places:autocomplete`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask':
        'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat.mainText.text,suggestions.placePrediction.structuredFormat.secondaryText.text',
    },
    body: JSON.stringify({
      input: q,
      includedRegionCodes: ['id'],
      languageCode: 'id',
      ...(sessionToken ? { sessionToken } : {}),
    }),
  });
  if (!res.ok) {
    throw new ApiError(502, 'PLACES_UPSTREAM_ERROR', `Google Places autocomplete gagal (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as {
    suggestions?: {
      placePrediction?: {
        placeId?: string;
        text?: { text?: string };
        structuredFormat?: { mainText?: { text?: string }; secondaryText?: { text?: string } };
      };
    }[];
  };
  const suggestions: PlaceSuggestion[] = [];
  for (const item of data.suggestions ?? []) {
    const p = item.placePrediction;
    if (!p?.placeId) continue;
    const text = p.text?.text ?? '';
    const mainText = p.structuredFormat?.mainText?.text ?? text;
    const secondaryText = p.structuredFormat?.secondaryText?.text ?? '';
    suggestions.push({ placeId: p.placeId, mainText, secondaryText, text: text || mainText });
    if (suggestions.length >= 6) break;
  }
  return { configured: true, suggestions };
}

/** GET /api/places/:placeId — ambil detail tempat usaha dari Google Places API (New). */
export async function getPlaceDetails(
  placeId: string,
  sessionToken?: string,
  opts?: { includePreviewPhoto?: boolean },
): Promise<PlaceSnapshot & { previewPhotoUrl: string | null }> {
  const key = env().GOOGLE_MAPS_API_KEY;
  if (!key) throw new ApiError(503, 'PLACES_NOT_CONFIGURED', 'GOOGLE_MAPS_API_KEY belum dikonfigurasi.');

  const qs = new URLSearchParams({ languageCode: 'id' });
  if (sessionToken) qs.set('sessionToken', sessionToken);

  const res = await fetch(`${PLACES_BASE}/places/${encodeURIComponent(placeId)}?${qs}`, {
    headers: {
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask':
        'id,displayName,formattedAddress,addressComponents,location,googleMapsUri,rating,userRatingCount,photos,regularOpeningHours.weekdayDescriptions',
    },
  });
  if (res.status === 404) throw new ApiError(404, 'PLACE_NOT_FOUND', 'Tempat Google Maps tidak ditemukan.');
  if (!res.ok) throw new ApiError(502, 'PLACES_UPSTREAM_ERROR', `Google Places detail gagal (HTTP ${res.status}).`);

  const snap = parsePlaceDetails(await res.json(), placeId);
  let previewPhotoUrl: string | null = null;
  if (opts?.includePreviewPhoto && snap.placePhotoNames[0]) {
    try {
      const pr = await fetch(`${PLACES_BASE}/${snap.placePhotoNames[0]}/media?maxWidthPx=400&skipHttpRedirect=true`, {
        headers: { 'X-Goog-Api-Key': key },
      });
      if (pr.ok) {
        const pj = (await pr.json()) as { photoUri?: unknown };
        if (typeof pj.photoUri === 'string' && pj.photoUri.startsWith('https://')) previewPhotoUrl = pj.photoUri;
      }
    } catch {
      previewPhotoUrl = null;
    }
  }
  return { ...snap, previewPhotoUrl };
}

/** GET /api/places/photo?name=...&w=... — proxy foto tempat yang terdaftar di DB tanpa membocorkan API key. */
export async function proxyPlacePhoto(photoName: string, widthRaw?: string): Promise<Response> {
  if (!isValidPhotoName(photoName)) {
    throw new ApiError(400, 'INVALID_PHOTO_NAME', 'Nama foto Google Places tidak valid.');
  }
  const key = env().GOOGLE_MAPS_API_KEY;
  if (!key) throw new ApiError(503, 'PLACES_NOT_CONFIGURED', 'GOOGLE_MAPS_API_KEY belum dikonfigurasi.');

  const wParsed = widthRaw ? Number.parseInt(widthRaw, 10) : 600;
  const w = Number.isFinite(wParsed) ? Math.min(1200, Math.max(100, wParsed)) : 600;

  // Allowlist: hanya layani foto yang memang tersimpan di profil STB terdaftar (cegah open proxy).
  const matched = must(await db().from('devices').select('address').contains('place_photo_names', [photoName]).limit(1));
  if (matched.length === 0) throw new ApiError(404, 'PHOTO_NOT_FOUND', 'Foto tidak ditemukan.');

  const res = await fetch(`${PLACES_BASE}/${photoName}/media?maxWidthPx=${w}`, {
    headers: { 'X-Goog-Api-Key': key },
    redirect: 'follow',
  });
  if (!res.ok || !res.body) {
    throw new ApiError(res.status === 404 ? 404 : 502, 'PHOTO_FETCH_FAILED', `Gagal memuat foto tempat (HTTP ${res.status}).`);
  }
  return new Response(res.body, {
    status: 200,
    headers: {
      'content-type': res.headers.get('content-type') ?? 'image/jpeg',
      'cache-control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
    },
  });
}
