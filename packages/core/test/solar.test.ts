import { describe, expect, it } from 'vitest';
import { seasonOf, solarPosition, timeOfDaySlot } from '../src';

const utc = (iso: string) => Date.parse(iso);
const LONDON = { lat: 51.5, lng: 0 };
const TOKYO = { lat: 35.68, lng: 139.69 };

describe('solarPosition', () => {
  it('has the sun nearly overhead on the equator at the equinox noon', () => {
    // Equinox 2026-03-20 14:46 UTC; solar noon at lng 0 is about 12:07 UTC (equation of time).
    const p = solarPosition({ lat: 0, lng: 0 }, utc('2026-03-20T12:07:00Z'));
    expect(p.altitudeDeg).toBeGreaterThan(88.5);
    expect(Math.abs(p.declinationDeg)).toBeLessThan(0.5);
  });

  it('gives 90 - lat + declination at the summer solstice solar noon', () => {
    const p = solarPosition(LONDON, utc('2026-06-21T12:02:00Z'));
    expect(p.altitudeDeg).toBeCloseTo(90 - 51.5 + 23.44, 0);
    expect(Math.abs(p.azimuthDeg - 180)).toBeLessThan(2);
    expect(Math.abs(p.hourAngleDeg)).toBeLessThan(1);
  });

  it('puts the sun in the east in the morning and the west in the evening', () => {
    const morning = solarPosition(LONDON, utc('2026-06-21T07:00:00Z'));
    const evening = solarPosition(LONDON, utc('2026-06-21T17:00:00Z'));
    expect(morning.azimuthDeg).toBeGreaterThan(60);
    expect(morning.azimuthDeg).toBeLessThan(120);
    expect(evening.azimuthDeg).toBeGreaterThan(240);
    expect(evening.azimuthDeg).toBeLessThan(300);
    expect(morning.hourAngleDeg).toBeLessThan(0);
    expect(evening.hourAngleDeg).toBeGreaterThan(0);
  });

  it('is below the horizon at local midnight, and stays within the valid ranges', () => {
    const p = solarPosition(LONDON, utc('2026-12-21T00:00:00Z'));
    expect(p.altitudeDeg).toBeLessThan(-50);
    for (let h = 0; h < 48; h += 3) {
      const q = solarPosition({ lat: -33.9, lng: 151.2 }, utc('2026-01-01T00:00:00Z') + h * 3.6e6);
      expect(q.azimuthDeg).toBeGreaterThanOrEqual(0);
      expect(q.azimuthDeg).toBeLessThan(360);
      expect(Math.abs(q.altitudeDeg)).toBeLessThanOrEqual(90);
    }
  });

  it('puts the sun to the north at noon in the southern hemisphere', () => {
    const p = solarPosition({ lat: -33.9, lng: 151.2 }, utc('2026-12-21T01:53:00Z')); // ~12:53 AEDT, solar noon
    const fromNorth = Math.min(p.azimuthDeg, 360 - p.azimuthDeg);
    expect(fromNorth).toBeLessThan(15);
  });
});

describe('timeOfDaySlot', () => {
  it('follows the sun in Tokyo on an autumn day (sunrise about 05:58, sunset about 16:50 JST)', () => {
    const jst = (hhmm: string) => utc(`2026-10-29T${hhmm}:00+09:00`);
    expect(timeOfDaySlot(TOKYO, jst('04:30'))).toBe('night');
    expect(timeOfDaySlot(TOKYO, jst('05:40'))).toBe('dawn');
    expect(timeOfDaySlot(TOKYO, jst('06:30'))).toBe('dawn'); // sun only a few degrees up
    expect(timeOfDaySlot(TOKYO, jst('12:00'))).toBe('day');
    expect(timeOfDaySlot(TOKYO, jst('16:50'))).toBe('sunset');
    expect(timeOfDaySlot(TOKYO, jst('17:10'))).toBe('sunset');
    expect(timeOfDaySlot(TOKYO, jst('17:30'))).toBe('night');
    expect(timeOfDaySlot(TOKYO, jst('20:00'))).toBe('night');
  });

  it('shifts with the season: the same clock time is day in summer and night in winter', () => {
    const at = (iso: string) => timeOfDaySlot(LONDON, utc(iso));
    expect(at('2026-06-21T06:00:00Z')).toBe('day'); // sunrise 03:43 UTC
    expect(at('2026-06-21T04:30:00Z')).toBe('dawn'); // the sun is only 5 degrees up
    expect(at('2026-12-21T07:00:00Z')).toBe('night'); // sunrise 08:04 UTC
  });

  it('uses the longitude: the same UTC instant is night at one place and day at another', () => {
    const t = utc('2026-10-29T03:00:00Z');
    expect(timeOfDaySlot(TOKYO, t)).toBe('day'); // noon in Tokyo
    expect(timeOfDaySlot({ lat: 34.05, lng: -118.25 }, t)).toBe('night'); // 20:00 in LA
  });
});

describe('seasonOf', () => {
  const jan = utc('2026-01-15T12:00:00Z');
  const jul = utc('2026-07-15T12:00:00Z');
  it('is meteorological and flips in the south', () => {
    expect(seasonOf(40, jan)).toBe('winter');
    expect(seasonOf(40, jul)).toBe('summer');
    expect(seasonOf(-33.9, jan)).toBe('summer');
    expect(seasonOf(-33.9, jul)).toBe('winter');
    expect(seasonOf(40, utc('2026-04-10T00:00:00Z'))).toBe('spring');
    expect(seasonOf(-40, utc('2026-04-10T00:00:00Z'))).toBe('autumn');
    expect(seasonOf(40, utc('2026-10-10T00:00:00Z'))).toBe('autumn');
    expect(seasonOf(40, utc('2026-12-01T00:00:00Z'))).toBe('winter');
    expect(seasonOf(0, jul)).toBe('summer');
  });

  it('takes the local month when the offset is known', () => {
    const t = utc('2026-02-28T20:00:00Z'); // 2026-03-01 in Tokyo
    expect(seasonOf(35, t)).toBe('winter');
    expect(seasonOf(35, t, 540)).toBe('spring');
  });
});
