import { describe, expect, it } from 'vitest';
import { createUuidV7, uuidv7, uuidv7Timestamp } from '../src';

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const zeros = (b: Uint8Array) => b.fill(0);

describe('uuidv7', () => {
  it('has the v7 layout and encodes the timestamp', () => {
    const ms = Date.UTC(2026, 9, 28, 12, 34, 56, 789);
    const id = createUuidV7({ now: () => ms })();
    expect(id).toMatch(UUID_V7);
    expect(uuidv7Timestamp(id)).toBe(ms);
  });

  it('is strictly increasing within one millisecond', () => {
    const next = createUuidV7({ now: () => 1_000, random: zeros });
    const ids = Array.from({ length: 10 }, next);
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(10);
  });

  it('stays increasing after the clock moves backwards', () => {
    let t = 5_000;
    const next = createUuidV7({ now: () => t, random: zeros });
    const a = next();
    t = 4_000;
    const b = next();
    expect(b > a).toBe(true);
  });

  it('advances the timestamp when the 12-bit counter overflows', () => {
    const next = createUuidV7({ now: () => 1_000, random: (b) => b.fill(0xff) });
    const ids = Array.from({ length: 5000 }, next);
    expect(new Set(ids).size).toBe(5000);
    expect([...ids].sort()).toEqual(ids);
    expect(uuidv7Timestamp(ids[4999]!)).toBeGreaterThan(1_000);
  });

  it('works with the default global crypto source', () => {
    expect(uuidv7()).toMatch(UUID_V7);
    expect(uuidv7()).not.toBe(uuidv7());
  });
});
