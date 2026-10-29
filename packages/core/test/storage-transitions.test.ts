import { describe, expect, it } from 'vitest';
import {
  countInPrivacyZones,
  countReplicasToDelete,
  countWithServerState,
  DEFAULT_PUBLIC_OPTIONS,
  planStorageChange,
  planZoneEnforcement,
  publicPhotosInZones,
  type ReplicaState,
  type StorageState,
  type TransitionPhoto,
} from '../src';

const home = { lat: 34.05, lng: -118.25, radiusM: 500 };
const far = { lat: 35.68, lng: 139.76 };
const inHome = { lat: 34.0501, lng: -118.2501 };

const photo = (
  id: string,
  storageState: StorageState,
  replicaState: ReplicaState,
  point: TransitionPhoto['point'] = far,
): TransitionPhoto => ({ id, storageState, replicaState, point });

const byId = (plan: ReturnType<typeof planStorageChange>) =>
  Object.fromEntries(plan.photos.map((p) => [p.id, p]));

describe('planStorageChange: the transition table', () => {
  const photos = [
    photo('local', 'localOnly', 'none'),
    photo('private', 'cloudPrivate', 'uploaded'),
    photo('public', 'cloudPublic', 'uploaded'),
  ];

  it('local -> private uploads; private -> private is unchanged; public -> private unpublishes and keeps the replica', () => {
    const plan = planStorageChange({ photos, target: 'cloudPrivate', zones: [] });
    expect(byId(plan)).toEqual({
      local: {
        id: 'local',
        action: 'upload',
        storageState: 'cloudPrivate',
        replicaState: 'pendingUpload',
      },
      private: {
        id: 'private',
        action: 'unchanged',
        storageState: 'cloudPrivate',
        replicaState: 'uploaded',
      },
      public: {
        id: 'public',
        action: 'unpublish',
        storageState: 'cloudPrivate',
        replicaState: 'uploaded',
      },
    });
    expect(plan.summary).toEqual({
      total: 3,
      upload: 1,
      publish: 0,
      uploadAndPublish: 0,
      unpublish: 1,
      deleteReplica: 0,
      skippedPrivacyZone: 0,
      unchanged: 1,
    });
    expect(plan.publicOptions).toBeNull();
  });

  it('local -> public uploads then publishes; private -> public publishes without a new upload', () => {
    const plan = planStorageChange({ photos, target: 'cloudPublic', zones: [] });
    expect(byId(plan)).toMatchObject({
      local: {
        action: 'uploadAndPublish',
        storageState: 'cloudPublic',
        replicaState: 'pendingUpload',
      },
      private: { action: 'publish', storageState: 'cloudPublic', replicaState: 'uploaded' },
      public: { action: 'unchanged', storageState: 'cloudPublic', replicaState: 'uploaded' },
    });
    expect(plan.summary).toMatchObject({ uploadAndPublish: 1, publish: 1, unchanged: 1 });
    expect(plan.publicOptions).toEqual(DEFAULT_PUBLIC_OPTIONS);
  });

  it('private and public -> local delete the replica', () => {
    const plan = planStorageChange({ photos, target: 'localOnly', zones: [] });
    expect(byId(plan)).toMatchObject({
      local: { action: 'unchanged', replicaState: 'none' },
      private: {
        action: 'deleteReplica',
        storageState: 'localOnly',
        replicaState: 'pendingDelete',
      },
      public: { action: 'deleteReplica', storageState: 'localOnly', replicaState: 'pendingDelete' },
    });
    expect(plan.summary.deleteReplica).toBe(2);
  });

  it('judges every photo on its own and the summary adds up to the total', () => {
    const many = [
      ...photos,
      photo('local2', 'localOnly', 'none'),
      photo('private2', 'cloudPrivate', 'pendingUpload'),
    ];
    for (const target of ['localOnly', 'cloudPrivate', 'cloudPublic'] as const) {
      const { summary } = planStorageChange({ photos: many, target, zones: [] });
      const { total, ...parts } = summary;
      expect(total).toBe(5);
      expect(Object.values(parts).reduce((a, b) => a + b, 0)).toBe(5);
    }
  });
});

describe('planStorageChange: privacy zones', () => {
  it('skips photos inside a zone when the target is public and keeps their state', () => {
    const plan = planStorageChange({
      photos: [
        photo('a', 'localOnly', 'none', inHome),
        photo('b', 'cloudPrivate', 'uploaded', inHome),
        photo('c', 'localOnly', 'none'),
      ],
      target: 'cloudPublic',
      zones: [home],
    });
    expect(byId(plan)).toEqual({
      a: { id: 'a', action: 'skippedPrivacyZone', storageState: 'localOnly', replicaState: 'none' },
      b: {
        id: 'b',
        action: 'skippedPrivacyZone',
        storageState: 'cloudPrivate',
        replicaState: 'uploaded',
      },
      c: {
        id: 'c',
        action: 'uploadAndPublish',
        storageState: 'cloudPublic',
        replicaState: 'pendingUpload',
      },
    });
    expect(plan.summary).toMatchObject({ skippedPrivacyZone: 2, uploadAndPublish: 1 });
  });

  it('lets photos inside a zone go to private and local', () => {
    const photos = [photo('a', 'localOnly', 'none', inHome)];
    expect(
      planStorageChange({ photos, target: 'cloudPrivate', zones: [home] }).summary.upload,
    ).toBe(1);
  });

  it('does not skip a photo without a position (it is just never on the map)', () => {
    const plan = planStorageChange({
      photos: [photo('a', 'cloudPrivate', 'uploaded', null)],
      target: 'cloudPublic',
      zones: [home],
    });
    expect(plan.summary.publish).toBe(1);
  });

  it('counts photos in zones and finds the public ones a zone change takes off the map', () => {
    const photos = [
      photo('a', 'cloudPublic', 'uploaded', inHome),
      photo('b', 'cloudPrivate', 'uploaded', inHome),
      photo('c', 'cloudPublic', 'uploaded'),
      photo('d', 'localOnly', 'none', null),
    ];
    expect(countInPrivacyZones(photos, [home])).toBe(2);
    expect(countInPrivacyZones(photos, [])).toBe(0);
    expect(publicPhotosInZones(photos, [home])).toEqual(['a']);
    const plan = planZoneEnforcement(photos, [home]);
    expect(plan.photos).toEqual([
      { id: 'a', action: 'unpublish', storageState: 'cloudPrivate', replicaState: 'uploaded' },
    ]);
    expect(plan.summary.unpublish).toBe(1);
  });
});

describe('replica state', () => {
  it('queues an upload for none, failed and pendingDelete; keeps uploaded and pendingUpload', () => {
    const states: ReplicaState[] = ['none', 'pendingUpload', 'uploaded', 'pendingDelete', 'failed'];
    const plan = planStorageChange({
      photos: states.map((s) => photo(s, 'cloudPrivate', s)),
      target: 'cloudPublic',
      zones: [],
    });
    expect(plan.photos.map((p) => p.replicaState)).toEqual([
      'pendingUpload',
      'pendingUpload',
      'uploaded',
      'pendingUpload',
      'pendingUpload',
    ]);
  });

  it('queues a delete for any replica state but none when going local', () => {
    const states: ReplicaState[] = ['none', 'pendingUpload', 'uploaded', 'pendingDelete', 'failed'];
    const plan = planStorageChange({
      photos: states.map((s) => photo(s, 'cloudPrivate', s)),
      target: 'localOnly',
      zones: [],
    });
    expect(plan.photos.map((p) => p.replicaState)).toEqual([
      'none',
      'pendingDelete',
      'pendingDelete',
      'pendingDelete',
      'pendingDelete',
    ]);
  });

  it('records the replica quality and the chosen public options in the plan', () => {
    const options = { ...DEFAULT_PUBLIC_OPTIONS, location: 'approx500m' as const, device: true };
    const plan = planStorageChange({
      photos: [],
      target: 'cloudPublic',
      zones: [],
      publicOptions: options,
      replicaQuality: 'long2048',
    });
    expect(plan.publicOptions).toEqual(options);
    expect(plan.replicaQuality).toBe('long2048');
    expect(
      planStorageChange({ photos: [], target: 'cloudPrivate', zones: [] }).replicaQuality,
    ).toBe('original');
  });

  it('counts the replicas that going local would delete', () => {
    const photos = [
      photo('a', 'cloudPrivate', 'uploaded'),
      photo('b', 'cloudPublic', 'pendingUpload'),
      photo('c', 'cloudPrivate', 'none'),
      photo('d', 'localOnly', 'none'),
    ];
    expect(countReplicasToDelete(photos, 'localOnly')).toBe(2);
    expect(countReplicasToDelete(photos, 'cloudPrivate')).toBe(0);
    expect(countReplicasToDelete([], 'localOnly')).toBe(0);
  });

  it('counts the photos the server knows about', () => {
    const photos = [
      photo('a', 'cloudPrivate', 'uploaded'),
      photo('b', 'cloudPublic', 'pendingUpload'),
      photo('c', 'cloudPrivate', 'none'),
      photo('d', 'localOnly', 'none'),
      photo('e', 'localOnly', 'pendingDelete'),
      photo('f', 'localOnly', 'failed'),
    ];
    expect(countWithServerState(photos)).toBe(5);
    expect(countWithServerState([photo('d', 'localOnly', 'none')])).toBe(0);
    expect(countWithServerState([])).toBe(0);
  });
});
