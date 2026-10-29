import type { LatLng } from './geo';

// The sun at a place and time, for the place page's time-of-day filter (docs/tech-stack.md 7.4,
// decision 8) and its season filter. Low precision on purpose: the algorithm is the classic
// "approximate solar coordinates" one (mean longitude and anomaly of the Sun, two correction
// terms), good to about 0.02 degrees of altitude, which is far finer than the 16 degree wide
// bands it feeds. No refraction correction.

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const MS_PER_DAY = 86_400_000;
const UNIX_EPOCH_JD = 2_440_587.5;
const J2000_JD = 2_451_545.0;

const mod360 = (deg: number) => ((deg % 360) + 360) % 360;
/** Maps an angle to (-180, 180]. */
const signed180 = (deg: number) => {
  const d = mod360(deg);
  return d > 180 ? d - 360 : d;
};

export type SolarPosition = {
  /** Degrees above the horizon (negative below it). */
  altitudeDeg: number;
  /** Degrees clockwise from true north, in [0, 360). */
  azimuthDeg: number;
  /** Degrees from local solar noon: negative in the morning, positive in the afternoon. */
  hourAngleDeg: number;
  /** Angle of the Sun north of the equator. */
  declinationDeg: number;
};

/** Position of the Sun for a WGS-84 point and an instant (UTC ms). */
export function solarPosition(point: LatLng, atMs: number): SolarPosition {
  const n = atMs / MS_PER_DAY + UNIX_EPOCH_JD - J2000_JD; // days since J2000.0
  const meanLongitude = mod360(280.46 + 0.9856474 * n);
  const meanAnomaly = mod360(357.528 + 0.9856003 * n) * RAD;
  const eclipticLongitude =
    (meanLongitude + 1.915 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2 * meanAnomaly)) * RAD;
  const obliquity = (23.439 - 0.0000004 * n) * RAD;

  const rightAscension = Math.atan2(
    Math.cos(obliquity) * Math.sin(eclipticLongitude),
    Math.cos(eclipticLongitude),
  );
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(eclipticLongitude));

  const greenwichSiderealDeg = mod360(280.46061837 + 360.98564736629 * n);
  const hourAngle = signed180(greenwichSiderealDeg + point.lng - rightAscension * DEG) * RAD;

  const lat = point.lat * RAD;
  const sinAlt =
    Math.sin(lat) * Math.sin(declination) +
    Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle);
  const altitude = Math.asin(Math.min(1, Math.max(-1, sinAlt)));
  // Azimuth from the south, westward positive, then turned to "from north, clockwise".
  const azimuthFromSouth = Math.atan2(
    Math.sin(hourAngle),
    Math.cos(hourAngle) * Math.sin(lat) - Math.tan(declination) * Math.cos(lat),
  );
  return {
    altitudeDeg: altitude * DEG,
    azimuthDeg: mod360(azimuthFromSouth * DEG + 180),
    hourAngleDeg: hourAngle * DEG,
    declinationDeg: declination * DEG,
  };
}

// ---- time of day ---------------------------------------------------------------------------------

/** 清晨 / 白天 / 日落 / 夜晚. */
export const TIME_SLOTS = ['dawn', 'day', 'sunset', 'night'] as const;
export type TimeSlot = (typeof TIME_SLOTS)[number];

/** Below this altitude the sun is far enough down for night. */
export const NIGHT_BELOW_ALTITUDE_DEG = -6;
/** Above this altitude it is day; between the two limits it is dawn or sunset. */
export const DAY_ABOVE_ALTITUDE_DEG = 10;

/**
 * The slot of a photo from the sun's altitude at its place and time (decision 8): `night` below
 * -6 degrees, `day` above +10, and in between `dawn` before local solar noon and `sunset` after
 * it. Near the poles the sun may never leave the band; the answer is then dawn or sunset by the
 * side of solar noon, which is the best a four-way split can do.
 */
export function timeOfDaySlot(point: LatLng, atMs: number): TimeSlot {
  const { altitudeDeg, hourAngleDeg } = solarPosition(point, atMs);
  if (altitudeDeg < NIGHT_BELOW_ALTITUDE_DEG) return 'night';
  if (altitudeDeg > DAY_ABOVE_ALTITUDE_DEG) return 'day';
  return hourAngleDeg < 0 ? 'dawn' : 'sunset';
}

// ---- season --------------------------------------------------------------------------------------

export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;
export type Season = (typeof SEASONS)[number];

const NORTHERN_SEASON_BY_MONTH: readonly Season[] = [
  'winter',
  'winter',
  'spring',
  'spring',
  'spring',
  'summer',
  'summer',
  'summer',
  'autumn',
  'autumn',
  'autumn',
  'winter',
];
const OPPOSITE: Record<Season, Season> = {
  spring: 'autumn',
  summer: 'winter',
  autumn: 'spring',
  winter: 'summer',
};

/**
 * The meteorological season (spring is March to May in the north, September to November in the
 * south, and so on) at a latitude for an instant. The month is the local one when the UTC
 * offset in minutes is known, else the UTC month. The equator counts as northern.
 */
export function seasonOf(lat: number, atMs: number, offsetMin: number | null = null): Season {
  const month = new Date(atMs + (offsetMin ?? 0) * 60_000).getUTCMonth();
  const season = NORTHERN_SEASON_BY_MONTH[month] ?? 'winter';
  return lat < 0 ? OPPOSITE[season] : season;
}
