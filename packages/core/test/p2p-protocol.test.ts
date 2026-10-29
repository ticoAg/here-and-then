import { describe, expect, it } from 'vitest';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToHex,
  decodeQrParams,
  decodeQrPayload,
  deriveAuthToken,
  deriveFileKey,
  deriveMetaKey,
  encodeQrPayload,
  formatSessionCode,
  formatVerificationCode,
  generateSessionCode,
  generateSessionId,
  generateSessionKey,
  hexToBytes,
  hkdfSha256,
  hmacSha256,
  isP2pItemId,
  isPrivateIPv4,
  isSessionId,
  isSessionKey,
  normalizeSessionCode,
  p2pChunkCount,
  p2pChunkNonce,
  p2pErrorCodeOf,
  p2pFileAad,
  p2pHttpStatus,
  p2pMetaAad,
  p2pNativeErrorCode,
  p2pWireBytes,
  parseManifestItem,
  parseManifestPage,
  parseP2pRange,
  publicKeyCommitment,
  receivedFileName,
  resolveSenderName,
  sanitizeP2pName,
  sessionCodeServiceName,
  sha256,
  utf8Bytes,
  verificationCode,
  P2P_ERROR_CODES,
  P2P_MAX_ITEMS,
  P2P_WIRE_CHUNK_BYTES,
  type P2pManifestItem,
  type P2pQrPayload,
} from '../src';

const hex = (b: Uint8Array) => bytesToHex(b);
const text = (b: Uint8Array) => String.fromCharCode(...b);
const counter = (n: number, from = 0) => Uint8Array.from({ length: n }, (_, i) => from + i);

describe('bytes and hashes', () => {
  it('round-trips base64url and hex', () => {
    for (const n of [0, 1, 2, 3, 4, 16, 31, 32, 65]) {
      const b = counter(n, 250);
      expect(base64UrlToBytes(bytesToBase64Url(b))).toEqual(b);
      expect(hexToBytes(bytesToHex(b))).toEqual(b);
    }
    expect(bytesToBase64Url(Uint8Array.from([0xfb, 0xff, 0xfe]))).toBe('-__-');
  });

  it('rejects base64url that is padded, impossible or has stray bits', () => {
    expect(base64UrlToBytes('AA==')).toBeNull();
    expect(base64UrlToBytes('A')).toBeNull();
    expect(base64UrlToBytes('AB')).toBeNull(); // trailing bits are not zero
    expect(base64UrlToBytes('a+b/')).toBeNull();
    expect(hexToBytes('abc')).toBeNull();
    expect(hexToBytes('zz')).toBeNull();
  });

  it('encodes UTF-8 like TextEncoder', () => {
    expect(hex(utf8Bytes('aé日😀'))).toBe('61c3a9e697a5f09f9880');
    expect(hex(utf8Bytes('\ud800'))).toBe('efbfbd');
  });

  it('computes SHA-256 (FIPS 180 vectors)', () => {
    expect(hex(sha256(new Uint8Array(0)))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(hex(sha256(utf8Bytes('abc')))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(hex(sha256(utf8Bytes('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
    // 55, 56 and 64 bytes straddle the padding boundaries.
    expect(hex(sha256(utf8Bytes('a'.repeat(55))))).toBe(
      '9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318',
    );
    expect(hex(sha256(utf8Bytes('a'.repeat(56))))).toBe(
      'b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a',
    );
    expect(hex(sha256(utf8Bytes('a'.repeat(64))))).toBe(
      'ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb',
    );
  });

  it('computes HMAC (RFC 4231) and HKDF (RFC 5869)', () => {
    expect(hex(hmacSha256(new Uint8Array(20).fill(0x0b), utf8Bytes('Hi There')))).toBe(
      'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7',
    );
    expect(
      hex(
        hmacSha256(
          new Uint8Array(131).fill(0xaa),
          utf8Bytes('Test Using Larger Than Block-Size Key - Hash Key First'),
        ),
      ),
    ).toBe('60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54');
    expect(hex(hkdfSha256(new Uint8Array(22).fill(0x0b), counter(13), counter(10, 0xf0), 42))).toBe(
      '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865',
    );
  });
});

// A fixed session for the known-answer tests below. The native module must derive the same.
const SID = 'AAECAwQFBgcICQoLDA0ODw'; // bytes 0..15
const KEY = '__79_Pv6-fj39vX08_Lx8O_u7ezr6uno5-bl5OPi4eA'; // bytes 255 down to 224
const SENDER_PUB =
  'BB4YUy_UdUwC8wQdnHXOszuD_9gax85P6ILMscmLxYlupGwxHE4v9A3ZajZT5uRURdMt_khuztdcepDGoYiBwKM'; // P-256, private key 0x07 * 32
const RECEIVER_PUB =
  'BHE1-k_ZOgnc6Yu_aBtL_PUOfA1jVOYq-wv_KjQpYXhl7UwfAt25Aj7lalV-UV1qncZsEfIglg3llDNN9Yh3ZyQ'; // private key 0x09 * 32

const HOTSPOT: P2pQrPayload = {
  version: 1,
  sessionId: SID,
  key: KEY,
  mode: 'hotspot',
  host: '192.168.43.1',
  port: 8421,
  ssid: 'AndroidShare_1234',
  passphrase: 'abcd1234wxyz',
};
const LAN: P2pQrPayload = {
  version: 1,
  sessionId: SID,
  key: KEY,
  mode: 'lan',
  host: '10.0.0.7',
  port: 40000,
};

describe('session ids and keys', () => {
  it('generates the right shapes', () => {
    const fill = (b: Uint8Array) => b.fill(7);
    expect(isSessionId(generateSessionId(fill))).toBe(true);
    expect(isSessionKey(generateSessionKey(fill))).toBe(true);
    expect(generateSessionId(fill)).toHaveLength(22);
    expect(generateSessionKey(fill)).toHaveLength(43);
    expect(isSessionId(KEY)).toBe(false);
    expect(isSessionKey(SID)).toBe(false);
  });

  it('cleans names for the other screen', () => {
    expect(sanitizeP2pName('  Ada\n  Lovelace‮ ')).toBe('Ada Lovelace');
    expect(sanitizeP2pName('x'.repeat(100))).toHaveLength(40);
    expect(sanitizeP2pName('\u0000\u0007')).toBe('');
    expect([...sanitizeP2pName('😀'.repeat(60))]).toHaveLength(40);
  });

  it('picks the sender name: account, nickname, device, then a default', () => {
    expect(resolveSenderName({ accountName: 'Ada', nickname: 'a', deviceModel: 'Pixel 8' })).toBe(
      'Ada',
    );
    expect(resolveSenderName({ accountName: ' ', nickname: 'Nick', deviceModel: 'Pixel 8' })).toBe(
      'Nick',
    );
    expect(resolveSenderName({ accountName: null, nickname: null, deviceModel: 'Pixel 8' })).toBe(
      'Pixel 8',
    );
    expect(resolveSenderName({})).toBe('Phone');
  });
});

describe('QR payload', () => {
  it('encodes a hotspot session as a link of the join route', () => {
    expect(encodeQrPayload(HOTSPOT)).toBe(
      'hereandthen://share/join?v=1&s=AAECAwQFBgcICQoLDA0ODw&k=__79_Pv6-fj39vX08_Lx8O_u7ezr6uno5-bl5OPi4eA&m=h&h=192.168.43.1&p=8421&i=AndroidShare_1234&w=abcd1234wxyz',
    );
  });

  it('encodes a LAN session without the hotspot fields', () => {
    const text = encodeQrPayload(LAN);
    expect(text).toBe(
      'hereandthen://share/join?v=1&s=AAECAwQFBgcICQoLDA0ODw&k=__79_Pv6-fj39vX08_Lx8O_u7ezr6uno5-bl5OPi4eA&m=l&h=10.0.0.7&p=40000',
    );
    expect(text).not.toContain('&i=');
  });

  it('round-trips, including a SSID and passphrase that need escaping', () => {
    for (const payload of [
      HOTSPOT,
      LAN,
      { ...HOTSPOT, ssid: '我的 热点&=?', passphrase: 'p@ss w/rd%20+&=' },
    ]) {
      const decoded = decodeQrPayload(encodeQrPayload(payload));
      expect(decoded).toEqual({ ok: true, payload });
    }
  });

  it('tolerates surrounding whitespace', () => {
    expect(decodeQrPayload(`  ${encodeQrPayload(LAN)}\n`).ok).toBe(true);
  });

  it('decodes router params', () => {
    expect(
      decodeQrParams({ v: '1', s: SID, k: KEY, m: 'l', h: '10.0.0.7', p: '40000', extra: 'x' }),
    ).toEqual({
      ok: true,
      payload: LAN,
    });
  });

  it('tells other text, a newer version and damage apart', () => {
    const good = encodeQrPayload(HOTSPOT);
    expect(decodeQrPayload('https://example.com/?v=1')).toEqual({ ok: false, reason: 'not_p2p' });
    expect(decodeQrPayload('')).toEqual({ ok: false, reason: 'not_p2p' });
    expect(decodeQrPayload(good.replace('v=1', 'v=2'))).toEqual({
      ok: false,
      reason: 'unsupported_version',
    });
    const malformed = [
      good.replace('&m=h', '&m=x'),
      good.replace(/&k=[^&]+/, '&k=short'),
      good.replace(/&s=[^&]+/, ''),
      good.replace('&p=8421', '&p=0'),
      good.replace('&p=8421', '&p=70000'),
      good.replace('&h=192.168.43.1', '&h=8.8.8.8'), // never a public host
      good.replace('&h=192.168.43.1', '&h=192.168.43.999'),
      good.replace(/&w=[^&]+/, ''), // a hotspot needs its passphrase
      good.replace(/&w=[^&]+/, '&w=short'),
      good + '&p=1', // duplicate param
      good + '&novalue',
      good.replace('&i=AndroidShare_1234', '&i=%E0%A4%A'), // broken escape
      encodeQrPayload(LAN) + '&i=x&w=abcdefgh', // a LAN session has no hotspot
    ];
    for (const text of malformed) {
      expect(decodeQrPayload(text), text).toEqual({ ok: false, reason: 'malformed' });
    }
  });

  it('refuses to encode an invalid payload', () => {
    expect(() => encodeQrPayload({ ...LAN, host: '8.8.8.8' })).toThrow(RangeError);
    expect(() => encodeQrPayload({ ...HOTSPOT, ssid: undefined })).toThrow(RangeError);
  });

  it('only accepts private IPv4 hosts', () => {
    for (const ok of ['10.1.2.3', '172.16.0.1', '172.31.255.254', '192.168.0.1', '169.254.1.1']) {
      expect(isPrivateIPv4(ok), ok).toBe(true);
    }
    for (const bad of [
      '172.32.0.1',
      '172.15.0.1',
      '8.8.8.8',
      '127.0.0.1',
      '10.0.0',
      'localhost',
      '10.0.0.256',
      // Leading zeros read as octal elsewhere ("010" is 8): refused outright.
      '010.0.0.1',
      '10.00.0.1',
      '192.168.001.1',
      '192.168.0.01',
      '172.016.0.1',
      '10.0.0.1 ',
    ]) {
      expect(isPrivateIPv4(bad), bad).toBe(false);
    }
  });

  it('fits a QR of about version 9 at error correction M', () => {
    expect(encodeQrPayload(HOTSPOT).length).toBeLessThan(200);
  });
});

describe('session code', () => {
  it('generates eight digits without modulo bias', () => {
    // 250..255 are skipped, so a source made only of them still terminates once it yields others.
    const seq = [255, 254, 250, 3, 12, 25, 99, 100, 101, 249, 0, 7, 8, 9, 1, 2, 4, 5, 6];
    let i = 0;
    const fill = (b: Uint8Array) => {
      for (let k = 0; k < b.length; k++) b[k] = seq[i++ % seq.length]!;
    };
    expect(generateSessionCode(fill)).toBe('32590190');
    expect(generateSessionCode((b) => b.fill(0))).toBe('00000000');
  });

  it('normalizes what a person types', () => {
    expect(normalizeSessionCode('4827 1935')).toBe('48271935');
    expect(normalizeSessionCode(' 4827-1935\n')).toBe('48271935');
    expect(normalizeSessionCode('４８２７ １９３５')).toBe('48271935');
    expect(normalizeSessionCode('4827193')).toBeNull();
    expect(normalizeSessionCode('482719355')).toBeNull();
    expect(normalizeSessionCode('4827 19a5')).toBeNull();
    expect(normalizeSessionCode('')).toBeNull();
  });

  it('formats in two groups of four', () => {
    expect(formatSessionCode('48271935')).toBe('4827 1935');
  });

  it('names the LAN service after a hash of the code', () => {
    expect(sessionCodeServiceName('48271935')).toBe('hat-fb33595c');
    expect(sessionCodeServiceName('48271936')).not.toBe('hat-fb33595c');
  });
});

describe('verification code and key commitment', () => {
  it('is six digits that both sides compute alike', () => {
    expect(verificationCode(SID, SENDER_PUB, RECEIVER_PUB)).toBe('692754');
    expect(formatVerificationCode('692754')).toBe('692 754');
  });

  it('changes with any of its inputs, and with the order of the keys', () => {
    const base = verificationCode(SID, SENDER_PUB, RECEIVER_PUB);
    expect(verificationCode(SID, RECEIVER_PUB, SENDER_PUB)).not.toBe(base);
    expect(verificationCode('AAECAwQFBgcICQoLDA0ODg', SENDER_PUB, RECEIVER_PUB)).not.toBe(base);
  });

  it('refuses keys that are not P-256 points', () => {
    expect(() => verificationCode(SID, 'AAAA', RECEIVER_PUB)).toThrow(RangeError);
    expect(() => verificationCode('x', SENDER_PUB, RECEIVER_PUB)).toThrow(RangeError);
  });

  it('commits to a key with its SHA-256', () => {
    expect(publicKeyCommitment(RECEIVER_PUB)).toBe('2MawxwRPq7v-bDBSn96iYvNaZrtFTNMjU1Px3TtaSTE');
  });
});

describe('keys and framing', () => {
  // Known answers computed with node:crypto's hkdfSync; the native module's unit tests must
  // reproduce them (docs/tech-stack.md 7.5 lists the AES-GCM sample made from the same keys).
  // The nonce base below is bytes 0, 3, 6, ... 33.
  it('derives the bearer token and the AES keys with HKDF-SHA256', () => {
    expect(deriveAuthToken(SID, KEY)).toBe('LZOyqkPPUOwaLOaQDeq38w');
    expect(hex(deriveMetaKey(SID, KEY))).toBe(
      'd349cffc5cc45adbdf6c01105eb09a92d10982fd06c54c4e5575fef19707854b',
    );
    expect(hex(deriveFileKey(SID, KEY, 'p1'))).toBe(
      '7fd1b4e6bf3091a1cc9f81658185bc2bbf978fb950202f836979dc0863338ef4',
    );
    expect(hex(deriveFileKey(SID, KEY, 'p2'))).not.toBe(hex(deriveFileKey(SID, KEY, 'p1')));
  });

  it('counts chunks and wire bytes', () => {
    expect(p2pChunkCount(0)).toBe(1);
    expect(p2pChunkCount(1)).toBe(1);
    expect(p2pChunkCount(65_536)).toBe(1);
    expect(p2pChunkCount(65_537)).toBe(2);
    expect(p2pWireBytes(0)).toBe(16);
    expect(p2pWireBytes(65_536)).toBe(65_552);
    expect(p2pWireBytes(65_537)).toBe(65_537 + 32);
    expect(P2P_WIRE_CHUNK_BYTES).toBe(65_552);
  });

  it('XORs the chunk index into the end of the nonce base', () => {
    const base = Uint8Array.from({ length: 12 }, (_, i) => i * 3);
    expect(hex(p2pChunkNonce(base, 0))).toBe('000306090c0f1215181b1e21');
    expect(hex(p2pChunkNonce(base, 5))).toBe('000306090c0f1215181b1e24');
    expect(hex(p2pChunkNonce(base, 256))).toBe('000306090c0f1215181b1f21');
    expect(hex(p2pChunkNonce(new Uint8Array(12), 0x01020304))).toBe('000000000000000001020304');
    expect(() => p2pChunkNonce(new Uint8Array(11), 0)).toThrow(RangeError);
    expect(() => p2pChunkNonce(base, -1)).toThrow(RangeError);
  });

  it('spells the additional data', () => {
    expect(text(p2pFileAad('p1', true))).toBe('file|p1|1');
    expect(text(p2pFileAad('p1', false))).toBe('file|p1|0');
    expect(text(p2pMetaAad('s2r', 'GET', '/manifest'))).toBe('meta|s2r|GET /manifest');
  });

  it('reads a Range header over the wire bytes', () => {
    const wire = p2pWireBytes(200_000); // 4 chunks
    expect(parseP2pRange(null, wire)).toEqual({ start: 0, end: wire - 1 });
    expect(parseP2pRange('bytes=0-', wire)).toEqual({ start: 0, end: wire - 1 });
    expect(parseP2pRange(`bytes=${P2P_WIRE_CHUNK_BYTES * 2}-`, wire)).toEqual({
      start: P2P_WIRE_CHUNK_BYTES * 2,
      end: wire - 1,
    });
    expect(parseP2pRange(`bytes=${P2P_WIRE_CHUNK_BYTES}-${wire + 999}`, wire)?.end).toBe(wire - 1);
    expect(parseP2pRange('bytes=1-', wire)).toBeNull(); // not at a chunk start
    expect(parseP2pRange(`bytes=${wire}-`, wire)).toBeNull();
    expect(parseP2pRange('bytes=-500', wire)).toBeNull();
    expect(parseP2pRange('bytes=0-1,5-9', wire)).toBeNull();
    expect(parseP2pRange('items=0-', wire)).toBeNull();
  });
});

describe('errors', () => {
  it('maps codes to HTTP statuses and native error codes', () => {
    expect(p2pHttpStatus('unauthorized')).toBe(401);
    expect(p2pHttpStatus('range_invalid')).toBe(416);
    expect(p2pHttpStatus('internal')).toBe(500);
    expect(p2pNativeErrorCode('peer_not_found')).toBe('ERR_P2P_PEER_NOT_FOUND');
    for (const code of P2P_ERROR_CODES) {
      expect(p2pErrorCodeOf({ code: p2pNativeErrorCode(code) })).toBe(code);
    }
  });

  it('reads the code of a rejection and ignores others', () => {
    expect(p2pErrorCodeOf({ code: 'busy' })).toBe('busy');
    expect(p2pErrorCodeOf({ code: 'ERR_FOLDER_ACCESS' })).toBeNull();
    expect(p2pErrorCodeOf(new Error('x'))).toBeNull();
    expect(p2pErrorCodeOf(null)).toBeNull();
  });
});

describe('manifest', () => {
  const item: P2pManifestItem = {
    id: 'p1',
    name: 'IMG_0001.jpg',
    bytes: 123_456,
    mime: 'image/jpeg',
    width: 4000,
    height: 3000,
    takenAt: 1_760_000_000_000,
    offsetMin: 540,
    lat: 35.6586,
    lng: 139.7454,
    heading: 123.5,
    sha256: 'a'.repeat(64),
    nonce: 'AAMGCQwPEhUYGx4h',
  };
  const withoutMetadata = (i: P2pManifestItem): P2pManifestItem => {
    const copy = { ...i };
    delete copy.lat;
    delete copy.lng;
    delete copy.heading;
    return copy;
  };
  const page = {
    v: 1,
    sid: SID,
    sender: 'Ada',
    quality: 'long2048',
    metadata: true,
    total: 3,
    from: 0,
    ready: 2,
    items: [item, { ...item, id: 'p2' }],
  };

  it('accepts a page and an item without metadata', () => {
    expect(parseManifestPage(page)).toEqual(page);
    const bare = withoutMetadata(item);
    expect(parseManifestItem({ ...bare, takenAt: null, offsetMin: null }, false)).toEqual({
      ...bare,
      takenAt: null,
      offsetMin: null,
    });
    // A heading without a position is possible when only the heading is known.
    expect(parseManifestItem({ ...bare, heading: 10 }, true)?.heading).toBe(10);
  });

  it('keeps a location out of a page that says metadata is off', () => {
    expect(parseManifestPage({ ...page, metadata: false })).toBeNull();
    const bare = withoutMetadata(item);
    expect(parseManifestPage({ ...page, metadata: false, items: [bare], ready: 1 })).not.toBeNull();
    expect(parseManifestItem({ ...item, heading: undefined }, false)).toBeNull();
  });

  it('rejects an item that is out of range', () => {
    const bad = (patch: Record<string, unknown>) => parseManifestItem({ ...item, ...patch }, true);
    expect(bad({})).not.toBeNull();
    expect(bad({ id: '../etc' })).toBeNull();
    expect(bad({ id: '' })).toBeNull();
    expect(bad({ id: 'a'.repeat(65) })).toBeNull();
    expect(bad({ name: '' })).toBeNull();
    expect(bad({ name: 'x'.repeat(129) })).toBeNull();
    expect(bad({ name: 'x'.repeat(128) })).not.toBeNull();
    expect(bad({ bytes: -1 })).toBeNull();
    expect(bad({ bytes: 1.5 })).toBeNull();
    expect(bad({ bytes: 201 * 1024 * 1024 })).toBeNull();
    expect(bad({ mime: 'text/html' })).toBeNull();
    expect(bad({ width: 0 })).toBeNull();
    expect(bad({ height: 100_001 })).toBeNull();
    expect(bad({ takenAt: -5 })).toBeNull();
    expect(bad({ offsetMin: 900 })).toBeNull();
    expect(bad({ lat: 91 })).toBeNull();
    expect(bad({ lng: 181 })).toBeNull();
    expect(bad({ lng: undefined })).toBeNull(); // lat without lng
    expect(bad({ heading: 360 })).toBeNull();
    expect(bad({ heading: -1 })).toBeNull();
    expect(bad({ sha256: 'A'.repeat(64) })).toBeNull();
    expect(bad({ sha256: 'a'.repeat(63) })).toBeNull();
    expect(bad({ nonce: 'AAMGCQwPEhUYGx4' })).toBeNull();
    expect(parseManifestItem(null, true)).toBeNull();
    expect(parseManifestItem([], true)).toBeNull();
  });

  it('rejects an inconsistent page', () => {
    const bad = (patch: Record<string, unknown>) => parseManifestPage({ ...page, ...patch });
    expect(bad({ v: 2 })).toBeNull();
    expect(bad({ sid: 'x' })).toBeNull();
    expect(bad({ quality: 'tiny' })).toBeNull();
    expect(bad({ total: P2P_MAX_ITEMS + 1 })).toBeNull();
    expect(bad({ ready: 4 })).toBeNull(); // beyond total
    expect(bad({ ready: 1 })).toBeNull(); // items reach past ready
    expect(bad({ from: 1 })).toBeNull(); // 1 + 2 items > ready 2
    expect(bad({ items: [item, item], ready: 2 })).toBeNull(); // duplicate id
    expect(bad({ items: 'no' })).toBeNull();
    expect(bad({ items: [{ ...item, bytes: -1 }] })).toBeNull();
  });

  it('accepts only path-safe item ids', () => {
    expect(isP2pItemId('p1_-Z')).toBe(true);
    for (const bad of ['', 'a/b', '..', 'a b', 'é', 'a'.repeat(65), 5])
      expect(isP2pItemId(bad)).toBe(false);
  });

  it('names a received file by its id', () => {
    expect(receivedFileName({ id: 'p1', mime: 'image/jpeg' })).toBe('p1.jpg');
    expect(receivedFileName({ id: 'p1', mime: 'image/heic' })).toBe('p1.heic');
    expect(receivedFileName({ id: 'p1', mime: 'image/x-weird' })).toBe('p1.img');
  });
});
