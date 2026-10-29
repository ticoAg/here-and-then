import { describe, expect, it } from 'vitest';
import {
  approximateLocation,
  computePublicFields,
  DEFAULT_PUBLIC_OPTIONS,
  effectivePublicSize,
  haversineMeters,
  narrowPublicOptions,
  narrowsPublicOptions,
  publicTime,
  type PublicOptions,
  type StoredPublicOptions,
  type PublicSourceRow,
} from '../src';

describe('DEFAULT_PUBLIC_OPTIONS', () => {
  it('is exact, with heading, date only, no device, long edge 2048', () => {
    expect(DEFAULT_PUBLIC_OPTIONS).toEqual({
      location: 'exact',
      heading: true,
      time: 'date',
      device: false,
      size: 'long2048',
    });
  });
});

describe('approximateLocation', () => {
  it('is deterministic and idempotent', () => {
    const p = { lat: 35.658584, lng: 139.745433 };
    expect(approximateLocation(p)).toEqual(approximateLocation({ ...p }));
    const once = approximateLocation(p);
    expect(approximateLocation(once)).toEqual(once);
  });

  it('puts points of the same cell on the same centre and stays within ~360 m', () => {
    const a = approximateLocation({ lat: 35.65801, lng: 139.74501 });
    const b = approximateLocation({ lat: 35.65811, lng: 139.74511 });
    expect(a).toEqual(b);
    for (const p of [
      { lat: 35.65801, lng: 139.74501 },
      { lat: 0.0001, lng: 0.0001 },
      { lat: -33.8688, lng: 151.2093 },
      { lat: 64.1466, lng: -21.9426 },
      { lat: -90, lng: -180 },
      { lat: 90, lng: 180 },
    ]) {
      expect(haversineMeters(p, approximateLocation(p))).toBeLessThan(400);
    }
  });

  it('separates points a cell apart and keeps ~500 m cells away from the equator', () => {
    const a = approximateLocation({ lat: 35.0, lng: 139.0 });
    const north = approximateLocation({ lat: 35.0 + 0.0046, lng: 139.0 });
    expect(haversineMeters(a, north)).toBeGreaterThan(450);
    expect(haversineMeters(a, north)).toBeLessThan(550);
    // Next cell to the east: about 500 m at 35 degrees too.
    let east = a;
    for (let d = 0.001; haversineMeters(a, east) < 1 && d < 0.1; d += 0.0005) {
      east = approximateLocation({ lat: 35.0, lng: 139.0 + d });
    }
    expect(haversineMeters(a, east)).toBeGreaterThan(400);
    expect(haversineMeters(a, east)).toBeLessThan(620);
  });

  it('clamps out-of-range input into the grid', () => {
    const edge = approximateLocation({ lat: 90, lng: 180 });
    expect(edge.lat).toBeLessThanOrEqual(90);
    expect(edge.lng).toBeLessThanOrEqual(180);
  });
});

describe('publicTime', () => {
  const t = Date.UTC(2026, 9, 28, 23, 30, 45, 123); // 2026-10-28 23:30:45.123 UTC

  it('truncates to the minute and gives the local date', () => {
    expect(publicTime(t, 540, 'minute')).toEqual({
      takenAt: Date.UTC(2026, 9, 28, 23, 30),
      date: '2026-10-29', // Tokyo is already on the next day
    });
  });

  it('gives only the date with date precision', () => {
    expect(publicTime(t, -420, 'date')).toEqual({ date: '2026-10-28' });
    expect(publicTime(t, null, 'date')).toEqual({ date: '2026-10-28' });
  });
});

describe('publicTime at the extremes', () => {
  it('never gives an invalid date, whatever instant and offset', () => {
    for (const takenAt of [8.64e15, -8.64e15, 0, 253_402_300_799_999, 253_402_300_800_000]) {
      for (const offset of [null, -1440, 1440]) {
        const { date } = publicTime(takenAt, offset, 'date');
        expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(Number.isNaN(Date.parse(date))).toBe(false);
      }
    }
    expect(publicTime(8.64e15, 1440, 'date').date).toBe('9999-12-31');
    expect(publicTime(-8.64e15, -1440, 'date').date).toBe('0000-01-01');
  });
});

describe('effectivePublicSize', () => {
  it('caps the original at what the replica holds', () => {
    expect(effectivePublicSize('original', 'long2048')).toBe('long2048');
    expect(effectivePublicSize('original', 'original')).toBe('original');
    expect(effectivePublicSize('long2048', 'original')).toBe('long2048');
  });
});

describe('computePublicFields', () => {
  const home = { lat: 34.05, lng: -118.25, radiusM: 500 };
  const row = (patch: Partial<PublicSourceRow> = {}): PublicSourceRow => ({
    storageState: 'cloudPublic',
    replicaState: 'uploaded',
    lat: 35.6586,
    lng: 139.7454,
    correctedLat: null,
    correctedLng: null,
    headingDeg: 370,
    correctedHeadingDeg: null,
    takenAt: Date.UTC(2026, 9, 28, 3, 15, 59),
    takenOffsetMin: 540,
    make: 'Google',
    model: 'Pixel 8',
    focalLengthMm: 6.9,
    publicLocation: 'exact',
    publicHeading: true,
    publicTime: 'date',
    publicDevice: false,
    ...patch,
  });

  it('applies the default options', () => {
    expect(computePublicFields(row(), [])).toEqual({
      visible: true,
      lat: 35.6586,
      lng: 139.7454,
      approx: false,
      headingDeg: 10,
      takenAt: null,
      takenOffsetMin: null,
      takenDate: '2026-10-28',
      make: null,
      model: null,
      focalLengthMm: null,
    });
  });

  it('shows minute precision, device and approximate location when chosen', () => {
    const f = computePublicFields(
      row({ publicLocation: 'approx500m', publicTime: 'minute', publicDevice: true }),
      [],
    );
    expect(f).toMatchObject({
      visible: true,
      approx: true,
      takenAt: Date.UTC(2026, 9, 28, 3, 15),
      takenOffsetMin: 540,
      make: 'Google',
      model: 'Pixel 8',
      focalLengthMm: 6.9,
    });
    expect({ lat: f.lat, lng: f.lng }).toEqual(
      approximateLocation({ lat: 35.6586, lng: 139.7454 }),
    );
  });

  it('hides the heading unless chosen, and prefers the corrected heading and position', () => {
    expect(computePublicFields(row({ publicHeading: false }), []).headingDeg).toBeNull();
    expect(computePublicFields(row({ publicHeading: null }), []).headingDeg).toBeNull();
    const f = computePublicFields(
      row({ correctedHeadingDeg: -90, correctedLat: 1, correctedLng: 2 }),
      [],
    );
    expect(f).toMatchObject({ headingDeg: 270, lat: 1, lng: 2 });
  });

  it('is not visible unless public, uploaded, published through the confirm page, and located', () => {
    expect(computePublicFields(row({ storageState: 'cloudPrivate' }), []).visible).toBe(false);
    expect(computePublicFields(row({ storageState: 'localOnly' }), []).visible).toBe(false);
    for (const replicaState of ['none', 'pendingUpload', 'pendingDelete', 'failed'] as const) {
      expect(computePublicFields(row({ replicaState }), []).visible).toBe(false);
    }
    expect(computePublicFields(row({ publicLocation: null }), []).visible).toBe(false);
    expect(computePublicFields(row({ publicTime: null }), []).visible).toBe(false);
    expect(computePublicFields(row({ lat: null, lng: null }), []).visible).toBe(false);
    // A half-filled correction does not apply: the original position is used.
    expect(computePublicFields(row({ correctedLat: 5, correctedLng: null }), []).lat).toBe(35.6586);
  });

  it('is not visible inside a privacy zone, judged on the exact corrected position', () => {
    const inside = { lat: 34.0501, lng: -118.2501 };
    expect(computePublicFields(row({ lat: inside.lat, lng: inside.lng }), [home]).visible).toBe(
      false,
    );
    expect(
      computePublicFields(row({ correctedLat: inside.lat, correctedLng: inside.lng }), [home])
        .visible,
    ).toBe(false);
    // The original is inside but the user corrected it elsewhere.
    expect(
      computePublicFields(
        row({ lat: inside.lat, lng: inside.lng, correctedLat: 35.6, correctedLng: 139.7 }),
        [home],
      ).visible,
    ).toBe(true);
    // Zones do not apply to someone else's far away photo.
    expect(computePublicFields(row(), [home]).visible).toBe(true);
  });

  it('hides everything when not visible', () => {
    expect(computePublicFields(row({ storageState: 'cloudPrivate' }), [])).toEqual({
      visible: false,
      lat: null,
      lng: null,
      approx: false,
      headingDeg: null,
      takenAt: null,
      takenOffsetMin: null,
      takenDate: null,
      make: null,
      model: null,
      focalLengthMm: null,
    });
  });

  it('has no date for a photo without a capture time', () => {
    expect(computePublicFields(row({ takenAt: null, takenOffsetMin: null }), [])).toMatchObject({
      visible: true,
      takenAt: null,
      takenDate: null,
    });
  });
});

describe('narrowPublicOptions', () => {
  const loose: StoredPublicOptions = {
    location: 'exact',
    heading: true,
    time: 'minute',
    device: true,
    size: 'original',
  };
  const strict: PublicOptions = {
    location: 'approx500m',
    heading: false,
    time: 'date',
    device: false,
    size: 'long2048',
  };

  it('takes the more private choice per field', () => {
    expect(narrowPublicOptions(loose, strict)).toEqual({ ...strict, size: 'original' });
    expect(
      narrowPublicOptions(loose, {
        ...DEFAULT_PUBLIC_OPTIONS,
        location: 'exact',
        heading: true,
        time: 'minute',
        device: true,
        size: 'original',
      }),
    ).toEqual(loose);
    expect(narrowPublicOptions(loose, { ...strict, time: 'minute', heading: true })).toEqual({
      ...strict,
      time: 'minute',
      heading: true,
      size: 'original',
    });
  });

  it('keeps the display size the photo was published with', () => {
    const shown: StoredPublicOptions = { ...loose, ...strict, size: 'original' };
    expect(narrowPublicOptions(shown, strict)).toEqual(shown);
    expect(narrowsPublicOptions(shown, strict)).toBe(false);
  });

  it('never widens what a photo already hides', () => {
    const hidden: StoredPublicOptions = { ...strict };
    expect(
      narrowPublicOptions(hidden, {
        ...strict,
        location: 'exact',
        heading: true,
        time: 'minute',
        device: true,
        size: 'original',
      }),
    ).toEqual(hidden);
    expect(narrowsPublicOptions(hidden, DEFAULT_PUBLIC_OPTIONS)).toBe(false);
  });

  it('leaves a photo without a location or time choice alone (it is not visible)', () => {
    const unset: StoredPublicOptions = { ...loose, location: null };
    expect(narrowPublicOptions(unset, strict)).toBe(unset);
    expect(narrowsPublicOptions({ ...loose, time: null }, strict)).toBe(false);
  });

  it('keeps empty heading, device and size columns empty', () => {
    const partial: StoredPublicOptions = {
      location: 'exact',
      time: 'minute',
      heading: null,
      device: null,
      size: null,
    };
    expect(narrowPublicOptions(partial, strict)).toEqual({
      ...partial,
      location: 'approx500m',
      time: 'date',
    });
  });
});
