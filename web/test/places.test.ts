import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { extractLocationLabel, isValidPhotoName, parsePlaceDetails, placePhotoProxyUrl } = await import('@/server/services/places');
const { inspectVenuePhoto, isOwnVenuePhotoUrl, MAX_VENUE_PHOTO_BYTES } = await import('@/server/storage/storage');
const { formatHourRanges } = await import('@/client/lib/format');

describe('places helpers', () => {
  it('validates Google Places v1 photo resource names', () => {
    expect(isValidPhotoName('places/ChIJN1t_tDeuEmsR/photos/AUGGfZk1234567890')).toBe(true);
    expect(isValidPhotoName('places/ChIJ1234567890/photos/../secret')).toBe(false);
    expect(isValidPhotoName('invalid/photo/name')).toBe(false);
    expect(isValidPhotoName('')).toBe(false);
  });

  it('builds safe relative proxy URL for photos', () => {
    const name = 'places/ChIJN1t_tDeuEmsR/photos/AUGGfZk1234567890';
    expect(placePhotoProxyUrl(name, 600)).toBe(
      '/api/places/photo?name=places%2FChIJN1t_tDeuEmsR%2Fphotos%2FAUGGfZk1234567890&w=600',
    );
  });

  it('extracts kecamatan + kota, dedupes, and falls back to formattedAddress', () => {
    expect(
      extractLocationLabel(
        [
          { longText: 'Kebayoran Baru', types: ['administrative_area_level_3'] },
          { longText: 'Kota Jakarta Selatan', types: ['administrative_area_level_2'] },
        ],
        'Jl. Senopati No. 1, Jakarta',
      ),
    ).toBe('Kebayoran Baru, Kota Jakarta Selatan');

    expect(
      extractLocationLabel(
        [
          { longText: 'Kota Bandung', types: ['locality'] },
          { longText: 'Kota Bandung', types: ['administrative_area_level_2'] },
        ],
        'Jl. Braga, Bandung',
      ),
    ).toBe('Kota Bandung');

    const longAddr = `${'A'.repeat(120)}, ${'B'.repeat(120)}, C`;
    expect(extractLocationLabel(undefined, longAddr).length).toBeLessThanOrEqual(200);
    expect(extractLocationLabel(undefined, 'Jl. Sudirman No. 5, Jakarta Pusat, DKI Jakarta')).toBe(
      'Jl. Sudirman No. 5, Jakarta Pusat',
    );
  });

  it('parses Places v1 detail response, limits to 5 valid photos, and handles missing fields', () => {
    const snap = parsePlaceDetails(
      {
        id: 'ChIJ1234567890abcd',
        displayName: { text: 'Warkop Maju' },
        formattedAddress: 'Jl. Merdeka No. 10, Bandung',
        addressComponents: [
          { longText: 'Sumur Bandung', types: ['administrative_area_level_3'] },
          { longText: 'Kota Bandung', types: ['administrative_area_level_2'] },
        ],
        location: { latitude: -6.914744, longitude: 107.60981 },
        googleMapsUri: 'https://maps.google.com/?cid=123',
        rating: 4.66,
        userRatingCount: 128,
        photos: [
          { name: 'places/ChIJ1234567890abcd/photos/PhotoNameValid01' },
          { name: 'bad/photo' },
          { name: 'places/ChIJ1234567890abcd/photos/PhotoNameValid02' },
          { name: 'places/ChIJ1234567890abcd/photos/PhotoNameValid03' },
          { name: 'places/ChIJ1234567890abcd/photos/PhotoNameValid04' },
          { name: 'places/ChIJ1234567890abcd/photos/PhotoNameValid05' },
          { name: 'places/ChIJ1234567890abcd/photos/PhotoNameValid06' },
        ],
        regularOpeningHours: {
          weekdayDescriptions: ['Senin: 08.00–22.00', 'Selasa: 08.00–22.00'],
        },
      },
      'fallbackId',
    );

    expect(snap).toEqual({
      googlePlaceId: 'ChIJ1234567890abcd',
      displayName: 'Warkop Maju',
      formattedAddress: 'Jl. Merdeka No. 10, Bandung',
      locationLabel: 'Sumur Bandung, Kota Bandung',
      lat: -6.914744,
      lng: 107.60981,
      googleMapsUri: 'https://maps.google.com/?cid=123',
      placeRating: 4.7,
      placeUserRatingsTotal: 128,
      placePhotoNames: [
        'places/ChIJ1234567890abcd/photos/PhotoNameValid01',
        'places/ChIJ1234567890abcd/photos/PhotoNameValid02',
        'places/ChIJ1234567890abcd/photos/PhotoNameValid03',
        'places/ChIJ1234567890abcd/photos/PhotoNameValid04',
        'places/ChIJ1234567890abcd/photos/PhotoNameValid05',
      ],
      placeOpeningHours: ['Senin: 08.00–22.00', 'Selasa: 08.00–22.00'],
    });

    const minimal = parsePlaceDetails({ googleMapsUri: 'http://insecure.example' }, 'ChIJFallback12345');
    expect(minimal).toEqual({
      googlePlaceId: 'ChIJFallback12345',
      displayName: '',
      formattedAddress: '',
      locationLabel: '',
      lat: null,
      lng: null,
      googleMapsUri: null,
      placeRating: null,
      placeUserRatingsTotal: null,
      placePhotoNames: [],
      placeOpeningHours: [],
    });
  });
});

describe('venue photo upload helpers', () => {
  it('validates JPEG and PNG headers and rejects unsupported/invalid/oversized files', () => {
    const jpg = Buffer.alloc(16);
    jpg[0] = 0xff;
    jpg[1] = 0xd8;
    jpg[2] = 0xff;
    expect(inspectVenuePhoto(jpg, 'image/jpeg').ext).toBe('jpg');

    const png = Buffer.alloc(16);
    png.writeUInt32BE(0x89504e47, 0);
    expect(inspectVenuePhoto(png, 'image/png').ext).toBe('png');

    const webp = Buffer.alloc(16);
    webp.write('RIFF', 0, 'latin1');
    webp.write('WEBP', 8, 'latin1');
    expect(() => inspectVenuePhoto(webp, 'image/webp')).toThrow();

    expect(() => inspectVenuePhoto(jpg, 'image/gif')).toThrow();
    expect(() => inspectVenuePhoto(Buffer.from('not-a-jpg-12345'), 'image/jpeg')).toThrow();
    const tooBig = Buffer.alloc(MAX_VENUE_PHOTO_BYTES + 1);
    tooBig[0] = 0xff;
    tooBig[1] = 0xd8;
    tooBig[2] = 0xff;
    expect(() => inspectVenuePhoto(tooBig, 'image/jpeg')).toThrow();
  });

  it('validates Supabase own venue photo URLs', () => {
    const supa = 'https://orrdeexxjmwwpkekjyrr.supabase.co';
    expect(isOwnVenuePhotoUrl(`${supa}/storage/v1/object/public/media/venues/0xabc123/deadbeef01.jpg`, supa, 'media')).toBe(
      true,
    );
    expect(isOwnVenuePhotoUrl('https://evil.example/storage/v1/object/public/media/venues/0xabc/a.jpg', supa, 'media')).toBe(
      false,
    );
    expect(isOwnVenuePhotoUrl(`${supa}/storage/v1/object/public/other/venues/0xabc/a.jpg`, supa, 'media')).toBe(false);
    expect(isOwnVenuePhotoUrl(`${supa}/storage/v1/object/public/media/venues/../a.jpg`, supa, 'media')).toBe(false);
  });
});

describe('formatHourRanges', () => {
  it('formats empty, single, contiguous, disjoint, and midnight hours', () => {
    expect(formatHourRanges([])).toBe('-');
    expect(formatHourRanges([9])).toBe('09:00-10:00');
    expect(formatHourRanges([11, 12, 13, 17, 18, 19, 20])).toBe('11:00-14:00, 17:00-21:00');
    expect(formatHourRanges([20, 18, 18, 23, -1, 24])).toBe('18:00-19:00, 20:00-21:00, 23:00-24:00');
  });
});
