import { describe, expect, it } from 'vitest';
import {
  circleRing,
  countStricterPublic,
  DEFAULT_PUBLIC_OPTIONS,
  haversineMeters,
  initialPublicOptions,
  previewPublish,
  publishOutcome,
  planStorageChange,
  validateZoneDraft,
  zoomForRadius,
  type PublishPhoto,
  type ReplicaQuality,
  type ReplicaState,
  type StorageState,
} from '../src';

const far = { lat: 35.68, lng: 139.76 };
const homePoint = { lat: 34.05, lng: -118.25 };
const home = { ...homePoint, radiusM: 500, name: '家' };
const work = { lat: 40.7, lng: -74, radiusM: 300, name: '公司' };

const photo = (
  id: string,
  storageState: StorageState,
  replicaState: ReplicaState,
  point: PublishPhoto['point'] = far,
  replicaQuality: ReplicaQuality | null = null,
): PublishPhoto => ({ id, storageState, replicaState, point, replicaQuality });

describe('initialPublicOptions', () => {
  it('matches the prototype defaults with the default settings', () => {
    expect(
      initialPublicOptions({ publicDefaultLocation: 'exact', publicHideDevice: true }),
    ).toEqual(DEFAULT_PUBLIC_OPTIONS);
  });

  it('takes the location precision and device visibility from the settings', () => {
    expect(
      initialPublicOptions({ publicDefaultLocation: 'approx500m', publicHideDevice: false }),
    ).toEqual({ ...DEFAULT_PUBLIC_OPTIONS, location: 'approx500m', device: true });
  });
});

describe('previewPublish', () => {
  const photos = [
    photo('local-1', 'localOnly', 'none'),
    photo('local-2', 'localOnly', 'none'),
    photo('local-home', 'localOnly', 'none', homePoint),
    photo('private', 'cloudPrivate', 'uploaded'),
    photo('private-home', 'cloudPrivate', 'uploaded', { lat: 34.0501, lng: -118.2501 }),
    photo('public', 'cloudPublic', 'uploaded'),
    photo('no-position', 'localOnly', 'none', null),
  ];

  it('counts what will be published, uploaded and skipped', () => {
    const preview = previewPublish({ photos, zones: [home, work], newReplicaQuality: 'original' });
    expect(preview).toMatchObject({
      selected: 7,
      publishable: 4, // local-1, local-2, private, no-position
      uploads: 3, // local-1, local-2, no-position
      skipped: 2,
      skippedZoneNames: ['家'],
      alreadyPublic: 1,
      withoutPosition: 1,
    });
  });

  it('does not count skipped photos as uploads', () => {
    const preview = previewPublish({
      photos: [photo('a', 'localOnly', 'none', homePoint)],
      zones: [home],
      newReplicaQuality: 'original',
    });
    expect(preview).toMatchObject({ publishable: 0, uploads: 0, skipped: 1 });
  });

  it('names each zone that skips a photo once, in the order of the zones', () => {
    const preview = previewPublish({
      photos: [
        photo('w1', 'cloudPrivate', 'uploaded', { lat: 40.7001, lng: -74 }),
        photo('w2', 'cloudPrivate', 'uploaded', { lat: 40.7002, lng: -74 }),
        photo('h1', 'cloudPrivate', 'uploaded', homePoint),
      ],
      zones: [home, work],
      newReplicaQuality: 'original',
    });
    expect(preview.skippedZoneNames).toEqual(['家', '公司']);
    expect(preview.skipped).toBe(3);
  });

  it('agrees with planStorageChange on the counts', () => {
    const preview = previewPublish({ photos, zones: [home], newReplicaQuality: 'original' });
    const { summary } = planStorageChange({ photos, target: 'cloudPublic', zones: [home] });
    expect(preview.publishable).toBe(summary.publish + summary.uploadAndPublish);
    expect(preview.uploads).toBe(summary.upload + summary.uploadAndPublish);
    expect(preview.skipped).toBe(summary.skippedPrivacyZone);
    expect(preview.selected).toBe(summary.total);
  });

  it('is empty for an empty selection', () => {
    expect(previewPublish({ photos: [], zones: [home], newReplicaQuality: 'original' })).toEqual({
      selected: 0,
      publishable: 0,
      uploads: 0,
      skipped: 0,
      skippedZoneNames: [],
      alreadyPublic: 0,
      withoutPosition: 0,
      cappedBy2048Copy: 0,
    });
  });

  describe('photos whose copy is limited to 2048 px', () => {
    const capped = (list: PublishPhoto[], quality: ReplicaQuality) =>
      previewPublish({ photos: list, zones: [], newReplicaQuality: quality }).cappedBy2048Copy;

    it('counts existing 2048 px copies and new uploads made at 2048 px', () => {
      const list = [
        photo('existing-small', 'cloudPrivate', 'uploaded', far, 'long2048'),
        photo('existing-full', 'cloudPrivate', 'uploaded', far, 'original'),
        photo('queued-small', 'cloudPrivate', 'pendingUpload', far, 'long2048'),
        photo('new', 'localOnly', 'none'),
      ];
      expect(capped(list, 'original')).toBe(2);
      expect(capped(list, 'long2048')).toBe(3);
    });

    it('ignores photos that are not published by this action', () => {
      const list = [
        photo('public', 'cloudPublic', 'uploaded', far, 'long2048'),
        photo('zone', 'cloudPrivate', 'uploaded', homePoint, 'long2048'),
      ];
      expect(
        previewPublish({ photos: list, zones: [home], newReplicaQuality: 'original' })
          .cappedBy2048Copy,
      ).toBe(0);
    });
  });
});

describe('publishOutcome', () => {
  it('says how many are public, how many were uploaded and how many were skipped', () => {
    const { summary } = planStorageChange({
      photos: [
        photo('a', 'localOnly', 'none'),
        photo('b', 'cloudPrivate', 'uploaded'),
        photo('c', 'cloudPrivate', 'uploaded'),
        photo('d', 'cloudPrivate', 'uploaded', homePoint),
      ],
      target: 'cloudPublic',
      zones: [home],
    });
    expect(publishOutcome(summary)).toEqual({ published: 3, uploaded: 1, skippedPrivacyZone: 1 });
  });
});

describe('validateZoneDraft', () => {
  const draft = { name: ' 家 ', lat: 34.05, lng: -118.25, radiusM: 500 };

  it('accepts a valid draft and trims the name', () => {
    expect(validateZoneDraft(draft)).toEqual({
      ok: true,
      zone: { name: '家', lat: 34.05, lng: -118.25, radiusM: 500 },
    });
  });

  it('rejects an empty or too long name', () => {
    expect(validateZoneDraft({ ...draft, name: '   ' })).toEqual({ ok: false, problem: 'name' });
    expect(validateZoneDraft({ ...draft, name: 'x'.repeat(31) })).toEqual({
      ok: false,
      problem: 'name',
    });
  });

  it('rejects a missing or impossible centre', () => {
    expect(validateZoneDraft({ ...draft, lat: null })).toEqual({ ok: false, problem: 'center' });
    expect(validateZoneDraft({ ...draft, lng: null })).toEqual({ ok: false, problem: 'center' });
    expect(validateZoneDraft({ ...draft, lat: 91 })).toEqual({ ok: false, problem: 'center' });
    expect(validateZoneDraft({ ...draft, lng: Number.NaN })).toEqual({
      ok: false,
      problem: 'center',
    });
  });

  it('rejects a radius outside 50 m to 5 km', () => {
    for (const radiusM of [0, 49, 5001, Number.NaN, -10]) {
      expect(validateZoneDraft({ ...draft, radiusM })).toEqual({ ok: false, problem: 'radius' });
    }
    expect(validateZoneDraft({ ...draft, radiusM: 50 }).ok).toBe(true);
    expect(validateZoneDraft({ ...draft, radiusM: 5000 }).ok).toBe(true);
  });
});

describe('circleRing', () => {
  it.each([
    [{ lat: 34.05, lng: -118.25 }, 500],
    [{ lat: 64.1, lng: -21.9 }, 1000],
    [{ lat: -17.7, lng: 179.99 }, 300],
  ])('has every point at the radius from the centre (%j, %d m)', (center, radiusM) => {
    const ring = circleRing(center, radiusM);
    expect(ring).toHaveLength(65);
    expect(ring[64]).toEqual(ring[0]);
    for (const p of ring) {
      expect(haversineMeters(center, { lat: p.lat, lng: ((p.lng + 540) % 360) - 180 })).toBeCloseTo(
        radiusM,
        0,
      );
    }
  });

  it('keeps longitudes continuous across the antimeridian', () => {
    const lngs = circleRing({ lat: 0, lng: 179.999 }, 1000).map((p) => p.lng);
    expect(Math.max(...lngs)).toBeGreaterThan(180);
    expect(Math.max(...lngs) - Math.min(...lngs)).toBeLessThan(0.1);
  });
});

describe('zoomForRadius', () => {
  it('zooms in for small circles and out for big ones', () => {
    const small = zoomForRadius(35, 100, 300);
    const big = zoomForRadius(35, 1000, 300);
    expect(small).toBeGreaterThan(big);
    // Ten times the radius is about 3.3 zoom levels.
    expect(small - big).toBeCloseTo(Math.log2(10), 5);
  });

  it('gives a circle of the requested share of the map', () => {
    const zoom = zoomForRadius(0, 500, 300, { fraction: 0.5 });
    const metersPerPixel = 40_075_016.686 / 256 / 2 ** zoom;
    expect((2 * 500) / metersPerPixel).toBeCloseTo(150, 3);
  });

  it('is wider at the same zoom nearer the poles, so it zooms in less', () => {
    expect(zoomForRadius(60, 500, 300)).toBeLessThan(zoomForRadius(0, 500, 300));
  });

  it('stays within the limits', () => {
    expect(zoomForRadius(0, 1, 300)).toBe(18);
    expect(zoomForRadius(0, 1e9, 300)).toBe(3);
    expect(zoomForRadius(0, 0, 300)).toBe(18);
  });
});

describe('countStricterPublic', () => {
  const loose = {
    location: 'exact',
    heading: true,
    time: 'minute',
    device: true,
    size: 'original',
  } as const;
  const strict = {
    location: 'approx500m',
    heading: false,
    time: 'date',
    device: false,
    size: 'long2048',
  } as const;

  it('counts public photos whose choices would get stricter', () => {
    const photos = [
      { ...photo('a', 'cloudPublic', 'uploaded'), publicChoices: loose },
      { ...photo('b', 'cloudPublic', 'uploaded'), publicChoices: strict },
      { ...photo('c', 'cloudPrivate', 'uploaded'), publicChoices: loose },
      photo('d', 'cloudPublic', 'uploaded'),
      { ...photo('e', 'cloudPublic', 'uploaded'), publicChoices: { ...loose, device: false } },
    ];
    expect(countStricterPublic(photos, strict)).toBe(2);
    expect(countStricterPublic(photos, DEFAULT_PUBLIC_OPTIONS)).toBe(2);
    expect(countStricterPublic(photos, loose)).toBe(0);
  });
});
