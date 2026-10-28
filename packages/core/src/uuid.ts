export type RandomFill = (bytes: Uint8Array) => Uint8Array | void;

export type UuidV7Options = {
  /** Fills the array with cryptographically secure random bytes. Default: globalThis.crypto. */
  random?: RandomFill;
  /** Clock in ms since epoch. Default: Date.now. */
  now?: () => number;
};

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

/**
 * Creates a UUIDv7 generator (RFC 9562). Output is strictly increasing within one generator:
 * ids created in the same millisecond, or after the clock moved backwards, use a 12-bit counter
 * in rand_a, and the timestamp is advanced by 1 ms when the counter overflows.
 */
export function createUuidV7(options: UuidV7Options = {}): () => string {
  const now = options.now ?? Date.now;
  const fill: RandomFill =
    options.random ??
    ((bytes) => {
      const c = (globalThis as { crypto?: { getRandomValues?: RandomFill } }).crypto;
      if (!c?.getRandomValues) {
        throw new Error('No secure random source: pass `random` (for React Native, expo-crypto).');
      }
      return c.getRandomValues(bytes);
    });

  let lastMs = -1;
  let counter = 0;

  return () => {
    const rnd = new Uint8Array(10);
    fill(rnd);
    const nowMs = now();
    if (nowMs > lastMs) {
      lastMs = nowMs;
      // Start below the top so a burst within one ms has headroom before overflow.
      counter = (((rnd[0]! << 8) | rnd[1]!) & 0x7ff) >>> 0;
    } else {
      counter++;
      if (counter > 0xfff) {
        lastMs++;
        counter = 0;
      }
    }
    const b = new Uint8Array(16);
    // 48-bit big-endian timestamp. Not bit-shifts: ms exceeds 32 bits.
    let ms = lastMs;
    for (let i = 5; i >= 0; i--) {
      b[i] = ms % 256;
      ms = Math.floor(ms / 256);
    }
    b[6] = 0x70 | (counter >> 8);
    b[7] = counter & 0xff;
    b[8] = 0x80 | (rnd[2]! & 0x3f);
    for (let i = 0; i < 7; i++) b[9 + i] = rnd[3 + i]!;
    const h = (i: number) => HEX[b[i]!]!;
    return (
      h(0) +
      h(1) +
      h(2) +
      h(3) +
      '-' +
      h(4) +
      h(5) +
      '-' +
      h(6) +
      h(7) +
      '-' +
      h(8) +
      h(9) +
      '-' +
      h(10) +
      h(11) +
      h(12) +
      h(13) +
      h(14) +
      h(15)
    );
  };
}

let defaultGenerator: (() => string) | undefined;

/** UUIDv7 using globalThis.crypto. Works in Workers and Node; React Native needs createUuidV7. */
export function uuidv7(): string {
  defaultGenerator ??= createUuidV7();
  return defaultGenerator();
}

/** Millisecond Unix timestamp encoded in a UUIDv7. */
export function uuidv7Timestamp(id: string): number {
  return parseInt(id.replace(/-/g, '').slice(0, 12), 16);
}
