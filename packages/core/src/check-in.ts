import { haversineMeters, type LatLng } from './geo';

// 实地 (on-site) check-ins (issue #21). A check-in is "on site" when the evidence of where the user
// is says they are at the POI right now. The evidence is a device fix or the GPS of an attached
// photo; the decision is a pure function so the criteria are testable and live in one place.
//
// Criteria (decided in M2, to be revisited with real data):
// - distance: the position is within 100 m of the POI's point. Wide places (a lake, a park) are
//   stored as one point, so this is deliberately tight; polygons are an M3+ question.
// - device fix: at most 2 minutes old when the note is saved, accuracy radius at most 100 m, and
//   not reported by a mock-location source.
// - photo GPS: the photo was taken at most 30 minutes before the note is saved. A photo has no
//   "fix age", and people write the note a while after the shot; 30 minutes keeps an old photo
//   from vouching for a visit that happens "now". Only the GPS read from the original counts, never
//   a position the user typed or corrected later.
// Anti-cheat is best effort: `mocked` is the OS flag, and EXIF can be edited. The mark is a signal
// for readers, not proof; the Worker may add checks when check-ins become public (M3).

export const ON_SITE_MAX_DISTANCE_M = 100;
export const ON_SITE_MAX_FIX_AGE_MS = 2 * 60_000;
export const ON_SITE_MAX_PHOTO_AGE_MS = 30 * 60_000;
export const ON_SITE_MAX_ACCURACY_M = 100;
/** A timestamp this far in the future is a wrong clock, not a fresh fix. */
export const ON_SITE_MAX_CLOCK_SKEW_MS = 60_000;

export type OnSiteEvidence =
  | {
      source: 'device';
      /** Horizontal accuracy radius in meters; null when the device did not report one. */
      accuracyM: number | null;
      /** Now minus the fix's own timestamp, in milliseconds. */
      ageMs: number;
      /** Reported by a mock-location source. */
      mocked: boolean;
    }
  | {
      source: 'photo';
      /** Now minus the photo's capture time, in milliseconds. */
      ageMs: number;
    };

export type OnSiteReason = 'ok' | 'mocked' | 'stale' | 'inaccurate' | 'too-far';

export type OnSiteDecision = {
  onSite: boolean;
  /** Meters between the position and the POI; always set, also when the mark is refused. */
  distanceM: number;
  /** Why not, or `ok`. Checked in the order mocked, stale, inaccurate, too-far. */
  reason: OnSiteReason;
};

export function decideOnSite(args: {
  position: LatLng;
  poi: LatLng;
  evidence: OnSiteEvidence;
}): OnSiteDecision {
  const { evidence } = args;
  const distanceM = haversineMeters(args.position, args.poi);
  const refuse = (reason: OnSiteReason): OnSiteDecision => ({ onSite: false, distanceM, reason });

  if (evidence.source === 'device' && evidence.mocked) return refuse('mocked');

  const maxAge = evidence.source === 'device' ? ON_SITE_MAX_FIX_AGE_MS : ON_SITE_MAX_PHOTO_AGE_MS;
  if (!Number.isFinite(evidence.ageMs)) return refuse('stale');
  if (evidence.ageMs > maxAge || evidence.ageMs < -ON_SITE_MAX_CLOCK_SKEW_MS) {
    return refuse('stale');
  }

  if (
    evidence.source === 'device' &&
    evidence.accuracyM != null &&
    evidence.accuracyM > ON_SITE_MAX_ACCURACY_M
  ) {
    return refuse('inaccurate');
  }
  if (distanceM > ON_SITE_MAX_DISTANCE_M) return refuse('too-far');
  return { onSite: true, distanceM, reason: 'ok' };
}
