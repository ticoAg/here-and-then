import { describe, expect, it } from 'vitest';
import { bytesToHex, encodeQr, qrMaxBytes, qrSvgPath, sha256, utf8Bytes } from '../src';

// The matrices were also compared module by module with the `qrcode` package (forced to the same
// version and mask) and decoded with jsQR for every version and error correction level, outside
// this repository. These fingerprints keep the encoder from drifting.
const fingerprint = (text: string, ecc: 'L' | 'M' | 'Q') => {
  const qr = encodeQr(text, ecc);
  return `${qr.version} mask${qr.mask} ${bytesToHex(sha256(utf8Bytes(qrSvgPath(qr)))).slice(0, 16)}`;
};

describe('encodeQr', () => {
  it('matches the reference matrices', () => {
    expect(fingerprint('A', 'L')).toBe('1 mask0 affe0a2633c689ca');
    expect(fingerprint('hello world', 'M')).toBe('1 mask2 7fbd741d6d836ad0');
    expect(fingerprint('abcdefghij'.repeat(10), 'Q')).toBe('8 mask2 f7ab8a16feeef237');
    // Version 7 is the first with version information blocks.
    expect(fingerprint('x'.repeat(150), 'L')).toBe('7 mask0 2d4207506b939743');
  });

  it('draws finder patterns and a square of the right size', () => {
    const qr = encodeQr('hello world', 'M');
    expect(qr.size).toBe(17 + 4 * qr.version);
    expect(qr.modules).toHaveLength(qr.size);
    // The top-left finder: a dark 7x7 ring, a light ring, a dark 3x3 core.
    for (let i = 0; i < 7; i++) {
      expect(qr.modules[0]![i]).toBe(true);
      expect(qr.modules[6]![i]).toBe(true);
      expect(qr.modules[i]![0]).toBe(true);
    }
    expect(qr.modules[1]![1]).toBe(false);
    expect(qr.modules[3]![3]).toBe(true);
  });

  it('picks the smallest version that fits', () => {
    expect(encodeQr('a'.repeat(14), 'M').version).toBe(1);
    expect(encodeQr('a'.repeat(15), 'M').version).toBe(2);
    expect(encodeQr('a'.repeat(17), 'L').version).toBe(1);
    expect(encodeQr('a'.repeat(18), 'L').version).toBe(2);
  });

  it('encodes UTF-8 and honours a forced mask', () => {
    const a = encodeQr('日本', 'L', 3);
    expect(a.mask).toBe(3);
    expect(encodeQr('日本', 'L', 4).modules).not.toEqual(a.modules);
  });

  it('refuses text that does not fit', () => {
    expect(() => encodeQr('a'.repeat(qrMaxBytes('M') + 1), 'M')).toThrow(RangeError);
    expect(() => encodeQr('a'.repeat(qrMaxBytes('M')), 'M')).not.toThrow();
    expect(qrMaxBytes('L')).toBe(858);
  });
});

describe('qrSvgPath', () => {
  it('has one rectangle per run of dark modules', () => {
    const qr = encodeQr('A', 'L');
    const path = qrSvgPath(qr);
    let dark = 0;
    for (const row of qr.modules) for (const m of row) if (m) dark++;
    const area = [...path.matchAll(/M\d+ \d+h(\d+)v1h-\d+z/g)].reduce(
      (n, m) => n + Number(m[1]),
      0,
    );
    expect(area).toBe(dark);
    expect(path.startsWith('M0 0h7v1h-7z')).toBe(true);
  });
});
