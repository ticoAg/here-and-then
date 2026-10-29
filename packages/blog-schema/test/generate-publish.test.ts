import { DEFAULT_PUBLIC_OPTIONS, type PublishPhoto } from '@hereandthen/core';
import { describe, expect, it } from 'vitest';
import {
  blogDoc,
  blogPhotoIds,
  daySection,
  photo,
  photoGrid,
  poiCard,
  previewBlogPublish,
} from '../src';
import { generatedDraft } from './fixtures';

const local = (id: string, point: { lat: number; lng: number } | null = null): PublishPhoto => ({
  id,
  storageState: 'localOnly',
  replicaState: 'none',
  replicaQuality: null,
  point,
});

describe('blogPhotoIds', () => {
  it('lists the photos of the document once, and the cover', () => {
    const doc = generatedDraft(); // p1, p2, p3, p4
    expect(blogPhotoIds(doc, null)).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(blogPhotoIds(doc, 'p3')).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(blogPhotoIds(doc, 'cover')).toEqual(['p1', 'p2', 'p3', 'p4', 'cover']);
  });
});

describe('previewBlogPublish', () => {
  const zone = { name: 'Home', lat: 30.07, lng: 101.8, radiusM: 300 };

  it('counts days, stops and photos, and what happens to the located photos', () => {
    const doc = generatedDraft();
    const at = { lat: 30, lng: 100 };
    const photos = [
      local('p1', at),
      local('p2'),
      {
        ...local('p3', at),
        storageState: 'cloudPublic' as const,
        replicaState: 'uploaded' as const,
      },
      {
        ...local('p4', at),
        storageState: 'cloudPrivate' as const,
        replicaState: 'uploaded' as const,
        replicaQuality: 'original' as const,
      },
    ];
    const preview = previewBlogPublish({
      doc,
      photos,
      zones: [],
      options: DEFAULT_PUBLIC_OPTIONS,
      newReplicaQuality: 'original',
    });
    expect(preview).toMatchObject({
      days: 2,
      stops: 2,
      stopsInZones: 0,
      photos: 4,
      withoutPosition: 1,
      stricter: 0,
    });
    expect(preview.photoPlan).toMatchObject({
      selected: 3,
      publishable: 2,
      uploads: 1,
      skipped: 0,
      alreadyPublic: 1,
      withoutPosition: 0,
    });
  });

  it('does not count photos without a position as becoming public (the Worker drops them)', () => {
    const photos = [local('p1'), local('p2', { lat: 30, lng: 100 }), local('p3')];
    const preview = previewBlogPublish({
      doc: generatedDraft(),
      photos,
      zones: [],
      options: DEFAULT_PUBLIC_OPTIONS,
      newReplicaQuality: 'original',
    });
    expect(preview.withoutPosition).toBe(2);
    expect(preview.photos).toBe(3);
    expect(preview.photoPlan).toMatchObject({ selected: 1, publishable: 1, uploads: 1 });
  });

  it('counts public photos that would get stricter choices', () => {
    const loose = {
      location: 'exact',
      heading: true,
      time: 'minute',
      device: true,
      size: 'original',
    } as const;
    const at = { lat: 30, lng: 100 };
    const pub = (id: string, over: Partial<PublishPhoto> = {}): PublishPhoto => ({
      ...local(id, at),
      storageState: 'cloudPublic',
      replicaState: 'uploaded',
      publicChoices: loose,
      ...over,
    });
    const preview = previewBlogPublish({
      doc: generatedDraft(),
      photos: [
        pub('p1'),
        pub('p2', {
          publicChoices: {
            ...loose,
            location: 'approx500m',
            heading: false,
            time: 'date',
            device: false,
            size: 'long2048',
          },
        }),
        pub('p3', { point: null }),
      ],
      zones: [],
      options: DEFAULT_PUBLIC_OPTIONS,
      newReplicaQuality: 'original',
    });
    // p1 and p3 (no position, still public) get stricter; p2 is stricter already.
    expect(preview.stricter).toBe(2);
  });

  it('keeps photos and stops in privacy zones off the public side, and names the zone', () => {
    const doc = generatedDraft(); // Zheduo Pass is at 30.07, 101.8
    const photos = [local('p1', { lat: 30.0701, lng: 101.8001 }), local('p2', { lat: 1, lng: 1 })];
    const preview = previewBlogPublish({
      doc,
      photos,
      zones: [zone],
      options: DEFAULT_PUBLIC_OPTIONS,
      newReplicaQuality: 'long2048',
    });
    expect(preview.stops).toBe(1);
    expect(preview.stopsInZones).toBe(1);
    expect(preview.photoPlan).toMatchObject({
      publishable: 1,
      skipped: 1,
      skippedZoneNames: ['Home'],
    });
  });

  it('counts only the photos that exist', () => {
    const doc = blogDoc([
      daySection(1, 'D', [
        photo('a'),
        photoGrid(['b', 'c']),
        poiCard({ name: 'X', lat: 1, lng: 2 }),
      ]),
    ]);
    const preview = previewBlogPublish({
      doc,
      photos: [local('a', { lat: 1, lng: 2 })],
      zones: [],
      options: DEFAULT_PUBLIC_OPTIONS,
      newReplicaQuality: 'original',
    });
    expect(preview.photos).toBe(1);
    expect(preview.stops).toBe(1);
    expect(preview.photoPlan.selected).toBe(1);
  });

  it('is empty for a blog without photos', () => {
    const preview = previewBlogPublish({
      doc: blogDoc([daySection(1, 'Empty')]),
      photos: [],
      zones: [],
      options: DEFAULT_PUBLIC_OPTIONS,
      newReplicaQuality: 'original',
    });
    expect(preview).toMatchObject({ days: 1, stops: 0, photos: 0 });
    expect(preview.photoPlan.publishable).toBe(0);
  });
});
