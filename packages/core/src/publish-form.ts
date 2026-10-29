import type { LatLng } from './geo';
import { isInPrivacyZone, type PrivacyZone } from './privacy';
import {
  DEFAULT_PUBLIC_OPTIONS,
  narrowsPublicOptions,
  type PublicLocation,
  type PublicOptions,
  type ReplicaQuality,
  type StoredPublicOptions,
} from './public-rules';
import {
  planStorageChange,
  type TransitionPhoto,
  type TransitionSummary,
} from './storage-transitions';
import { isValidLatLng } from './suggest-location';
import {
  PRIVACY_ZONE_MAX_RADIUS_M,
  PRIVACY_ZONE_MIN_RADIUS_M,
  type PrivacyZoneKind,
} from './sync-protocol';

// The logic behind the publish confirmation page (14) and the privacy zone editor. Pure, so the
// numbers the screens show are tested here: what a publish would do, which zones skip photos, and
// the zone form.

// ---- publish confirmation ----------------------------------------------------------------------

/** The choices the confirmation page starts with: the defaults, then the user's settings. */
export function initialPublicOptions(settings: {
  publicDefaultLocation: PublicLocation;
  /** `publicHideDevice`: device and camera information start hidden. */
  publicHideDevice: boolean;
}): PublicOptions {
  return {
    ...DEFAULT_PUBLIC_OPTIONS,
    location: settings.publicDefaultLocation,
    device: !settings.publicHideDevice,
  };
}

export type PublishPhoto = TransitionPhoto & {
  /** Size of the existing or queued replica; null when there is none yet. */
  replicaQuality: ReplicaQuality | null;
  /**
   * The public choices stored on the photo; only read for blogs (`countStricterPublic`). Absent
   * or null when unknown.
   */
  publicChoices?: StoredPublicOptions | null;
};

/**
 * Photos that are public already whose choices a blog's publish page would make stricter
 * (`narrowPublicOptions`): the number the page and the result message tell the user.
 */
export function countStricterPublic(
  photos: readonly Pick<PublishPhoto, 'storageState' | 'publicChoices'>[],
  options: PublicOptions,
): number {
  return photos.filter(
    (p) =>
      p.storageState === 'cloudPublic' &&
      p.publicChoices != null &&
      narrowsPublicOptions(p.publicChoices, options),
  ).length;
}

export type NamedPrivacyZone = PrivacyZone & { name: string };

export type PublishPreview = {
  /** Photos in the selection that exist. */
  selected: number;
  /** Photos that will be made public: the number on the 公开 button. */
  publishable: number;
  /** Of those, photos that are local only and get uploaded first. */
  uploads: number;
  /** Photos skipped because they are inside a privacy zone. */
  skipped: number;
  /** Names of the zones that cause a skip, in the order of `zones`, each once. */
  skippedZoneNames: string[];
  /** Photos that are public already and stay as they are. */
  alreadyPublic: number;
  /**
   * Of the photos to publish, those without a position: they are uploaded and marked public but
   * cannot appear on the map (the Worker shows only located photos).
   */
  withoutPosition: number;
  /**
   * Photos that will be published whose Cloud copy is a 2048 px version, so choosing 原图 as the
   * display size does not give the public more than 2048 px (decision 9).
   */
  cappedBy2048Copy: number;
};

/**
 * What publishing the photos would do right now. `newReplicaQuality` is the "Cloud 副本画质"
 * setting that photos without a copy are uploaded with.
 */
export function previewPublish(args: {
  photos: readonly PublishPhoto[];
  zones: readonly NamedPrivacyZone[];
  newReplicaQuality: ReplicaQuality;
}): PublishPreview {
  const plan = planStorageChange({
    photos: args.photos,
    target: 'cloudPublic',
    zones: args.zones,
    replicaQuality: args.newReplicaQuality,
  });
  const byId = new Map(args.photos.map((p) => [p.id, p]));
  const named = new Set<NamedPrivacyZone>();
  let capped = 0;
  let withoutPosition = 0;
  for (const p of plan.photos) {
    const photo = byId.get(p.id);
    if (!photo) continue;
    if (p.action === 'skippedPrivacyZone') {
      for (const zone of args.zones) {
        if (photo.point && isInPrivacyZone(photo.point, zone)) named.add(zone);
      }
    } else if (p.action === 'publish' || p.action === 'uploadAndPublish') {
      // A copy that exists or is queued keeps its quality; a new one is made with the setting.
      const quality =
        photo.replicaState === 'uploaded' || photo.replicaState === 'pendingUpload'
          ? (photo.replicaQuality ?? args.newReplicaQuality)
          : args.newReplicaQuality;
      if (quality === 'long2048') capped += 1;
      if (!photo.point) withoutPosition += 1;
    }
  }
  const { summary } = plan;
  return {
    selected: summary.total,
    publishable: summary.publish + summary.uploadAndPublish,
    // Photos the write queues for upload: the planner's `upload` and `uploadAndPublish` (only the
    // latter happens for a public target), so the page agrees with `applyStorageChange`.
    uploads: summary.upload + summary.uploadAndPublish,
    skipped: summary.skippedPrivacyZone,
    skippedZoneNames: args.zones.filter((z) => named.has(z)).map((z) => z.name),
    alreadyPublic: summary.unchanged,
    withoutPosition,
    cappedBy2048Copy: capped,
  };
}

/** What a finished publish tells the user (「上传并公开 N 张」/「公开 N 张」, skipped count). */
export type PublishOutcome = {
  /** Photos now public. */
  published: number;
  /** Of those, uploaded as part of the publish. */
  uploaded: number;
  skippedPrivacyZone: number;
};

export function publishOutcome(summary: TransitionSummary): PublishOutcome {
  return {
    published: summary.publish + summary.uploadAndPublish,
    uploaded: summary.uploadAndPublish,
    skippedPrivacyZone: summary.skippedPrivacyZone,
  };
}

// ---- privacy zones -----------------------------------------------------------------------------

export const PRIVACY_ZONE_RADII_M = [100, 200, 300, 500, 1000] as const;
export const PRIVACY_ZONE_NAME_MAX_LENGTH = 30;

/** Radius a new zone of a kind starts with: 家 500 m, 公司 300 m (the prototype's examples). */
export function defaultZoneRadius(kind: PrivacyZoneKind): number {
  return kind === 'home' ? 500 : kind === 'work' ? 300 : 200;
}

export type ZoneDraft = {
  name: string;
  lat: number | null;
  lng: number | null;
  radiusM: number;
};

export type ZoneProblem = 'name' | 'center' | 'radius';

export type ZoneValidation =
  | { ok: true; zone: { name: string; lat: number; lng: number; radiusM: number } }
  | { ok: false; problem: ZoneProblem };

/** Checks the form of the zone editor; the name is trimmed. */
export function validateZoneDraft(draft: ZoneDraft): ZoneValidation {
  const name = draft.name.trim();
  if (name === '' || name.length > PRIVACY_ZONE_NAME_MAX_LENGTH)
    return { ok: false, problem: 'name' };
  if (draft.lat === null || draft.lng === null || !isValidLatLng(draft.lat, draft.lng)) {
    return { ok: false, problem: 'center' };
  }
  if (
    !Number.isFinite(draft.radiusM) ||
    draft.radiusM < PRIVACY_ZONE_MIN_RADIUS_M ||
    draft.radiusM > PRIVACY_ZONE_MAX_RADIUS_M
  ) {
    return { ok: false, problem: 'radius' };
  }
  return { ok: true, zone: { name, lat: draft.lat, lng: draft.lng, radiusM: draft.radiusM } };
}

const EARTH_RADIUS_M = 6_371_008.8; // same mean radius as `haversineMeters`

/**
 * The outline of a circle on the ground as a closed ring of points (the first point is repeated
 * at the end), for drawing a zone on the map. Longitudes are not wrapped, so a circle across the
 * antimeridian stays one connected shape (values beyond +-180 are fine for the map renderer).
 */
export function circleRing(center: LatLng, radiusM: number, steps = 64): LatLng[] {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const lat1 = toRad(center.lat);
  const lng1 = toRad(center.lng);
  const angular = radiusM / EARTH_RADIUS_M;
  const ring: LatLng[] = [];
  for (let i = 0; i < steps; i++) {
    const bearing = (2 * Math.PI * i) / steps;
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing),
    );
    const lng2 =
      lng1 +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
        Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
      );
    ring.push({ lat: toDeg(lat2), lng: toDeg(lng2) });
  }
  ring.push(ring[0]!);
  return ring;
}

/**
 * A map zoom level at which a circle of `radiusM` around `latitude` takes about `fraction` of the
 * shorter side of a map `sizePx` pixels wide (web-mercator, 256 px tiles), within `min`..`max`.
 */
export function zoomForRadius(
  latitude: number,
  radiusM: number,
  sizePx: number,
  options: { fraction?: number; min?: number; max?: number } = {},
): number {
  const { fraction = 0.6, min = 3, max = 18 } = options;
  const metersPerPixel = (2 * radiusM) / (fraction * sizePx);
  const equator = 40_075_016.686 / 256; // meters per pixel at zoom 0 on the equator
  const zoom = Math.log2((equator * Math.cos((latitude * Math.PI) / 180)) / metersPerPixel);
  return Number.isNaN(zoom) ? min : Math.min(max, Math.max(min, zoom));
}
