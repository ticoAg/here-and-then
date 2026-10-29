import {
  base64UrlLength,
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToHex,
  concatBytes,
  utf8Bytes,
} from './bytes';
import { hkdfSha256, sha256 } from './sha256';

// The P2P share protocol (docs/tech-stack.md 7.5): the parts that run in JavaScript or that both
// sides must agree on byte for byte. The native module `p2p-transfer` does the networking and
// the cryptography (key agreement, AES-GCM); this file is the executable specification it is
// tested against: constants, the QR payload, the session code, the verification code, the
// framing arithmetic and the manifest. Pure and platform-free.

// ---- constants ---------------------------------------------------------------------------------

export const P2P_PROTOCOL_VERSION = 1;

/** Random bytes of a session id (22 base64url characters) and of the session key. */
export const P2P_SESSION_ID_BYTES = 16;
export const P2P_SESSION_KEY_BYTES = 32;
/** Digits of the session code (shown as `4827 1935`) and of the verification code. */
export const P2P_CODE_DIGITS = 8;
export const P2P_VERIFICATION_DIGITS = 6;

/** Plain bytes per AES-GCM chunk, the tag it adds and the nonce length. */
export const P2P_CHUNK_BYTES = 65_536;
export const P2P_TAG_BYTES = 16;
export const P2P_NONCE_BYTES = 12;
/** What one chunk but the last takes on the wire. */
export const P2P_WIRE_CHUNK_BYTES = P2P_CHUNK_BYTES + P2P_TAG_BYTES;

/** Items per session. More are refused when the session is created. */
export const P2P_MAX_ITEMS = 2000;
/** The largest file the sender will offer (a photo is far below this). */
export const P2P_MAX_ITEM_BYTES = 200 * 1024 * 1024;
/**
 * Items in one `GET /manifest` page at most. A sealed JSON body is one chunk: 50 items of at most
 * about 800 bytes each stay below `P2P_CHUNK_BYTES`.
 */
export const P2P_MANIFEST_PAGE_ITEMS = 50;
/** File names in the manifest are cut to this many UTF-16 units by the sender. */
export const P2P_ITEM_NAME_MAX = 128;
/** Long edge of the 长边 2048px option, in pixels. */
export const P2P_LONG_EDGE_PX = 2048;
/** JPEG quality of resized copies, 0 to 100. */
export const P2P_RESIZE_JPEG_QUALITY = 90;
/** Display names are cut to this many characters. */
export const P2P_NAME_MAX_CHARS = 40;
/** The sender prepares at most this many items ahead of what the receiver has acknowledged. */
export const P2P_PREPARE_AHEAD = 32;

/** A session with no request from the receiver (or none at all yet) for this long is ended. */
export const P2P_IDLE_TIMEOUT_MS = 30 * 60_000;
/** A receiver that has not been heard from for this long no longer blocks a new one. */
export const P2P_PEER_STALE_MS = 60_000;
/** How long a join request waits for the sender to approve it. */
export const P2P_JOIN_APPROVAL_TIMEOUT_MS = 120_000;
/** A long-poll request is answered after this long even if nothing changed. */
export const P2P_LONG_POLL_MS = 25_000;
export const P2P_REQUEST_TIMEOUT_MS = 30_000;
export const P2P_HOTSPOT_START_TIMEOUT_MS = 20_000;
export const P2P_WIFI_JOIN_TIMEOUT_MS = 45_000;
export const P2P_DISCOVERY_TIMEOUT_MS = 15_000;
/** Attempts per file (the first and the retries) and the pause before each retry. */
export const P2P_FILE_ATTEMPTS = 3;
export const P2P_RETRY_BACKOFF_MS = [1_000, 2_000, 4_000] as const;
/** Pair requests answered per minute, and per session, before the sender answers `busy`. */
export const P2P_PAIR_RATE_PER_MINUTE = 5;
export const P2P_PAIR_MAX_PER_SESSION = 20;

/** The Bonjour / NSD service type of a LAN session, and the prefix of its instance name. */
export const P2P_NSD_SERVICE_TYPE = '_hereandthen._tcp';
export const P2P_NSD_NAME_PREFIX = 'hat-';

/** HKDF-SHA256 `info` labels and domain-separation strings. The salt is always the session id. */
export const P2P_LABELS = {
  auth: 'hereandthen/p2p/v1/auth',
  meta: 'hereandthen/p2p/v1/meta',
  file: 'hereandthen/p2p/v1/file',
  pair: 'hereandthen/p2p/v1/pair',
  sas: 'hereandthen/p2p/v1/sas',
  code: 'hereandthen/p2p/v1/code',
} as const;

// ---- errors ------------------------------------------------------------------------------------

/**
 * Every failure of the module and of the HTTP protocol. A native rejection has the code
 * `ERR_P2P_<UPPER_SNAKE>` (`peer_not_found` is `ERR_P2P_PEER_NOT_FOUND`); an HTTP error is the
 * JSON body `{ "error": "<code>" }` with the status of `p2pHttpStatus`.
 */
export const P2P_ERROR_CODES = [
  'unsupported', // no module, or the module does not implement the call
  'not_implemented',
  'permission_denied', // NEARBY_WIFI_DEVICES / location missing
  'hotspot_unavailable', // the phone cannot start a local-only hotspot (or Wi-Fi is off)
  'hotspot_failed', // the system refused or lost the hotspot
  'wifi_join_failed', // the receiver could not join the sender's hotspot
  'wifi_join_denied', // the user declined the system "connect to" dialog
  'lan_unavailable', // no Wi-Fi network to serve on
  'peer_not_found', // NSD found nobody with that code
  'invalid_payload', // QR text, code or request body is malformed
  'version_unsupported',
  'unauthorized', // missing or wrong bearer token
  'join_denied', // the sender declined the join request
  'join_timeout', // nobody approved in time
  'busy', // another receiver is connected, or too many pair requests
  'session_ended',
  'session_expired', // idle timeout
  'too_many_items',
  'not_found',
  'not_ready', // the item is not prepared yet
  'range_invalid',
  'decrypt_failed',
  'hash_mismatch',
  'source_unavailable', // the original is gone or unreadable
  'disk_full',
  'network_lost',
  'timeout',
  'cancelled',
  'internal',
] as const;
export type P2pErrorCode = (typeof P2P_ERROR_CODES)[number];

const HTTP_STATUS: Partial<Record<P2pErrorCode, number>> = {
  invalid_payload: 400,
  version_unsupported: 400,
  unauthorized: 401,
  join_denied: 403,
  not_found: 404,
  join_timeout: 408,
  busy: 409,
  session_ended: 410,
  session_expired: 410,
  too_many_items: 413,
  range_invalid: 416,
  source_unavailable: 422,
  not_ready: 425,
};

/** The HTTP status the sender answers with for a code; 500 for the ones that never travel. */
export function p2pHttpStatus(code: P2pErrorCode): number {
  return HTTP_STATUS[code] ?? 500;
}

/** The module's rejection code for a P2P error code. */
export function p2pNativeErrorCode(code: P2pErrorCode): string {
  return `ERR_P2P_${code.toUpperCase()}`;
}

/** The P2P error code of a rejection from the module (or an HTTP error body); null for others. */
export function p2pErrorCodeOf(error: unknown): P2pErrorCode | null {
  if (typeof error !== 'object' || error === null) return null;
  const raw = (error as { code?: unknown }).code;
  if (typeof raw !== 'string') return null;
  const lower = raw.startsWith('ERR_P2P_') ? raw.slice(8).toLowerCase() : raw;
  return (P2P_ERROR_CODES as readonly string[]).includes(lower) ? (lower as P2pErrorCode) : null;
}

// ---- session id, key and names -----------------------------------------------------------------

export type RandomBytes = (bytes: Uint8Array) => Uint8Array | void;

function randomBytes(length: number, random: RandomBytes): Uint8Array {
  const out = new Uint8Array(length);
  random(out);
  return out;
}

/** A fresh session id: 16 random bytes as 22 base64url characters. */
export function generateSessionId(random: RandomBytes): string {
  return bytesToBase64Url(randomBytes(P2P_SESSION_ID_BYTES, random));
}

/** A fresh session key: 32 random bytes as 43 base64url characters. */
export function generateSessionKey(random: RandomBytes): string {
  return bytesToBase64Url(randomBytes(P2P_SESSION_KEY_BYTES, random));
}

const isBase64UrlOfLength = (text: unknown, bytes: number): text is string =>
  typeof text === 'string' &&
  text.length === base64UrlLength(bytes) &&
  base64UrlToBytes(text) !== null;

export const isSessionId = (text: unknown): text is string =>
  isBase64UrlOfLength(text, P2P_SESSION_ID_BYTES);
export const isSessionKey = (text: unknown): text is string =>
  isBase64UrlOfLength(text, P2P_SESSION_KEY_BYTES);

/** An uncompressed P-256 public key (SEC1: 0x04, X, Y; 65 bytes) as base64url, 87 characters. */
export function isP256PublicKey(text: unknown): text is string {
  if (typeof text !== 'string' || text.length !== base64UrlLength(65)) return false;
  const bytes = base64UrlToBytes(text);
  return bytes !== null && bytes[0] === 0x04;
}

// Control characters, zero-width and bidirectional formatting characters, and line separators.
const isUnsafeNameChar = (cp: number) =>
  cp <= 0x1f ||
  (cp >= 0x7f && cp <= 0x9f) ||
  (cp >= 0x200b && cp <= 0x200f) ||
  (cp >= 0x2028 && cp <= 0x202e) ||
  (cp >= 0x2066 && cp <= 0x2069) ||
  cp === 0xfeff;

/**
 * A device or person name for the other side's screen: control characters removed, spaces
 * collapsed, cut to `P2P_NAME_MAX_CHARS` characters. Empty text gives the empty string.
 */
export function sanitizeP2pName(text: string): string {
  const cleaned = [...text]
    .map((ch) => (isUnsafeNameChar(ch.codePointAt(0)!) ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return [...cleaned].slice(0, P2P_NAME_MAX_CHARS).join('').trim();
}

/**
 * The name the receiver sees: the signed-in account's name, else the nickname from 我的, else the
 * device model, else "Phone" (decision 3: no account is needed to share).
 */
export function resolveSenderName(sources: {
  accountName?: string | null;
  nickname?: string | null;
  deviceModel?: string | null;
}): string {
  for (const candidate of [sources.accountName, sources.nickname, sources.deviceModel]) {
    const name = sanitizeP2pName(candidate ?? '');
    if (name !== '') return name;
  }
  return 'Phone';
}

// ---- QR payload --------------------------------------------------------------------------------

export const P2P_QR_PREFIX = 'hereandthen://share/join?';

/**
 * What the QR carries. `hotspot`: the receiver joins the sender's local-only hotspot first
 * (`ssid`, `passphrase`) and then talks to `host:port`. `lan`: both are on the same Wi-Fi and the
 * receiver talks to `host:port` directly. `key` is the session key: whoever scans the QR can
 * read the photos, which is the point of a face-to-face share.
 */
export type P2pQrPayload = {
  version: 1;
  sessionId: string;
  /** The session key, 43 base64url characters. */
  key: string;
  mode: 'hotspot' | 'lan';
  /** IPv4 address in a private range. */
  host: string;
  port: number;
  ssid?: string;
  passphrase?: string;
};

export type QrDecodeResult =
  | { ok: true; payload: P2pQrPayload }
  | { ok: false; reason: 'not_p2p' | 'unsupported_version' | 'malformed' };

/**
 * An IPv4 address in 10/8, 172.16/12, 192.168/16 or 169.254/16: never a public host. Octets are
 * plain decimal without leading zeros: `010.0.0.1` is 8.0.0.1 to the C library's `inet_aton`
 * (octal), so a name that reads differently to two parsers is refused.
 */
export function isPrivateIPv4(host: string): boolean {
  const octet = '(0|[1-9]\\d{0,2})';
  const m = new RegExp(`^${octet}\\.${octet}\\.${octet}\\.${octet}$`).exec(host);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number) as [number, number, number, number];
  if ([a, b, c, d].some((n) => n > 255)) return false;
  return (
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  );
}

const utf8Length = (text: string) => utf8Bytes(text).length;

/** The same checks for a payload that came from outside (`decodeQrPayload`) or from the module. */
export function isValidQrPayload(p: P2pQrPayload): boolean {
  if (p.version !== P2P_PROTOCOL_VERSION) return false;
  if (!isSessionId(p.sessionId) || !isSessionKey(p.key)) return false;
  if (!isPrivateIPv4(p.host) || !Number.isInteger(p.port) || p.port < 1 || p.port > 65_535) {
    return false;
  }
  if (p.mode === 'lan') return p.ssid === undefined && p.passphrase === undefined;
  if (p.mode !== 'hotspot') return false;
  return (
    typeof p.ssid === 'string' &&
    p.ssid.length > 0 &&
    utf8Length(p.ssid) <= 32 &&
    typeof p.passphrase === 'string' &&
    p.passphrase.length >= 8 &&
    p.passphrase.length <= 63 &&
    !/[^ -~]/.test(p.passphrase)
  );
}

/**
 * The text of the QR: `hereandthen://share/join?v=1&s=<id>&k=<key>&m=h|l&h=<ip>&p=<port>` plus
 * `&i=<ssid>&w=<passphrase>` for a hotspot. It is a URI of the app's own scheme and of the
 * join route, so the in-app scanner and the phone's camera app (which opens the link) take the
 * same path, and `hereandthen://share/join` is where the params land. About 150 to 200 bytes:
 * QR version 8 to 10 at error correction M. Throws for a payload `isValidQrPayload` rejects.
 */
export function encodeQrPayload(p: P2pQrPayload): string {
  if (!isValidQrPayload(p)) throw new RangeError('Invalid P2P QR payload');
  const parts = [
    `v=${p.version}`,
    `s=${p.sessionId}`,
    `k=${p.key}`,
    `m=${p.mode === 'hotspot' ? 'h' : 'l'}`,
    `h=${p.host}`,
    `p=${p.port}`,
  ];
  if (p.mode === 'hotspot') {
    parts.push(`i=${encodeURIComponent(p.ssid!)}`, `w=${encodeURIComponent(p.passphrase!)}`);
  }
  return P2P_QR_PREFIX + parts.join('&');
}

/** The params of a QR link, as the router gives them for `/share/join` or as parsed from text. */
export type P2pQrParams = Readonly<Record<string, string | undefined>>;

/** Validates the query params of a QR link. Unknown params are ignored. */
export function decodeQrParams(params: P2pQrParams): QrDecodeResult {
  const version = params.v;
  if (version === undefined) return { ok: false, reason: 'malformed' };
  if (!/^\d{1,3}$/.test(version)) return { ok: false, reason: 'malformed' };
  if (Number(version) !== P2P_PROTOCOL_VERSION) return { ok: false, reason: 'unsupported_version' };
  const mode = params.m === 'h' ? 'hotspot' : params.m === 'l' ? 'lan' : null;
  const port = /^\d{1,5}$/.test(params.p ?? '') ? Number(params.p) : NaN;
  if (mode === null || params.s === undefined || params.k === undefined || params.h === undefined) {
    return { ok: false, reason: 'malformed' };
  }
  const payload: P2pQrPayload = {
    version: 1,
    sessionId: params.s,
    key: params.k,
    mode,
    host: params.h,
    port,
    ...(params.i !== undefined && { ssid: params.i }),
    ...(params.w !== undefined && { passphrase: params.w }),
  };
  return isValidQrPayload(payload) ? { ok: true, payload } : { ok: false, reason: 'malformed' };
}

/** Reads the text a scanner returned. Duplicate params make it malformed. */
export function decodeQrPayload(text: string): QrDecodeResult {
  const trimmed = text.trim();
  if (!trimmed.startsWith(P2P_QR_PREFIX)) return { ok: false, reason: 'not_p2p' };
  const params: Record<string, string> = {};
  for (const pair of trimmed.slice(P2P_QR_PREFIX.length).split('&')) {
    const eq = pair.indexOf('=');
    if (eq < 1) return { ok: false, reason: 'malformed' };
    const name = pair.slice(0, eq);
    if (name in params) return { ok: false, reason: 'malformed' };
    try {
      params[name] = decodeURIComponent(pair.slice(eq + 1));
    } catch {
      return { ok: false, reason: 'malformed' };
    }
  }
  return decodeQrParams(params);
}

// ---- session code ------------------------------------------------------------------------------

/**
 * Eight uniformly random digits. The code is only a rendezvous (it names the NSD service the
 * receiver looks for): it never derives a key, and a joining device still needs the sender's
 * approval (decision 4). About 26 bits, which is enough because guessing it gets an attacker
 * nothing but a prompt on the sender's screen.
 */
export function generateSessionCode(random: RandomBytes): string {
  let code = '';
  while (code.length < P2P_CODE_DIGITS) {
    for (const b of randomBytes(16, random)) {
      // 250 is the largest multiple of 10 below 256: no modulo bias.
      if (b < 250 && code.length < P2P_CODE_DIGITS) code += String(b % 10);
    }
  }
  return code;
}

// Spaces, dashes and dots a person may type between the groups.
const SEPARATORS = new RegExp('[\\s\\u00a0\\-\\u2013\\u2014.]', 'g');
const FULLWIDTH_DIGITS = /[０-９]/g;

/** The eight digits in text typed or pasted by a person (spaces, dashes, full-width digits); else null. */
export function normalizeSessionCode(input: string): string | null {
  const digits = input
    .replace(FULLWIDTH_DIGITS, (c) => String.fromCharCode(c.charCodeAt(0) - 0xff10 + 48))
    .replace(SEPARATORS, '');
  return new RegExp(`^\\d{${P2P_CODE_DIGITS}}$`).test(digits) ? digits : null;
}

/** `48271935` as `4827 1935`. */
export function formatSessionCode(code: string): string {
  return code.length === P2P_CODE_DIGITS ? `${code.slice(0, 4)} ${code.slice(4)}` : code;
}

/** `hat-` and 8 hex digits of SHA-256 over the code: the name a LAN session advertises. */
export function sessionCodeServiceName(code: string): string {
  const digest = sha256(utf8Bytes(`${P2P_LABELS.code}\0${code}`));
  return P2P_NSD_NAME_PREFIX + bytesToHex(digest.subarray(0, 4));
}

// ---- verification code -------------------------------------------------------------------------

/**
 * The six digits both screens show when a device joins with the session code, so the person at
 * the sender can see that the request comes from the phone in front of them. It is a hash of
 * the session id and both ephemeral public keys (base64url, uncompressed P-256), so a device in
 * the middle that swapped keys gets a different code on each side. The receiver commits to its
 * key (`SHA-256` of it) before it learns the sender's, so the code cannot be ground to match.
 */
export function verificationCode(
  sessionId: string,
  senderPublicKey: string,
  receiverPublicKey: string,
): string {
  if (
    !isSessionId(sessionId) ||
    !isP256PublicKey(senderPublicKey) ||
    !isP256PublicKey(receiverPublicKey)
  ) {
    throw new RangeError('Invalid session id or public key');
  }
  const digest = sha256(
    concatBytes(
      utf8Bytes(`${P2P_LABELS.sas}\0${sessionId}\0`),
      base64UrlToBytes(senderPublicKey)!,
      base64UrlToBytes(receiverPublicKey)!,
    ),
  );
  const n = ((digest[0]! << 24) | (digest[1]! << 16) | (digest[2]! << 8) | digest[3]!) >>> 0;
  return String(n % 10 ** P2P_VERIFICATION_DIGITS).padStart(P2P_VERIFICATION_DIGITS, '0');
}

/** `483291` as `483 291`. */
export function formatVerificationCode(code: string): string {
  return code.length === P2P_VERIFICATION_DIGITS ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

/** The receiver's commitment to its public key in `POST /pair`: base64url of SHA-256 of the key bytes. */
export function publicKeyCommitment(publicKey: string): string {
  const bytes = base64UrlToBytes(publicKey);
  if (bytes === null) throw new RangeError('Invalid public key');
  return bytesToBase64Url(sha256(bytes));
}

// ---- keys and framing --------------------------------------------------------------------------

const keyBytes = (key: string): Uint8Array => {
  const bytes = base64UrlToBytes(key);
  if (!isSessionKey(key) || bytes === null) throw new RangeError('Invalid session key');
  return bytes;
};

/**
 * The bearer token of authenticated requests, `Authorization: Bearer <token>`:
 * HKDF-SHA256(key, salt = session id, info = `P2P_LABELS.auth`, 16 bytes) as base64url.
 */
export function deriveAuthToken(sessionId: string, key: string): string {
  return bytesToBase64Url(
    hkdfSha256(keyBytes(key), utf8Bytes(sessionId), utf8Bytes(P2P_LABELS.auth), 16),
  );
}

/** The 32-byte AES-256 key of the sealed JSON bodies: info = `P2P_LABELS.meta`. */
export function deriveMetaKey(sessionId: string, key: string): Uint8Array {
  return hkdfSha256(keyBytes(key), utf8Bytes(sessionId), utf8Bytes(P2P_LABELS.meta), 32);
}

/** The 32-byte AES-256 key of one file: info = `P2P_LABELS.file`, a NUL byte and the item id. */
export function deriveFileKey(sessionId: string, key: string, itemId: string): Uint8Array {
  return hkdfSha256(
    keyBytes(key),
    utf8Bytes(sessionId),
    utf8Bytes(`${P2P_LABELS.file}\0${itemId}`),
    32,
  );
}

/** Chunks a file of `bytes` plain bytes is cut into: at least one, so an empty file has a tag. */
export function p2pChunkCount(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / P2P_CHUNK_BYTES));
}

/** Bytes on the wire for `bytes` plain bytes: every chunk adds one tag. */
export function p2pWireBytes(bytes: number): number {
  return bytes + P2P_TAG_BYTES * p2pChunkCount(bytes);
}

/** The nonce of chunk `index`: the 12-byte base with the index XORed into its last 8 bytes (big-endian). */
export function p2pChunkNonce(base: Uint8Array, index: number): Uint8Array {
  if (base.length !== P2P_NONCE_BYTES) throw new RangeError('A nonce base is 12 bytes');
  if (!Number.isInteger(index) || index < 0 || index > Number.MAX_SAFE_INTEGER) {
    throw new RangeError('Invalid chunk index');
  }
  const out = Uint8Array.from(base);
  let rest = index;
  for (let i = P2P_NONCE_BYTES - 1; i >= P2P_NONCE_BYTES - 8 && rest > 0; i--) {
    out[i] = out[i]! ^ (rest % 256);
    rest = Math.floor(rest / 256);
  }
  return out;
}

/** Additional data of a file chunk: `file|<id>|<1 for the last chunk, else 0>` (UTF-8). */
export function p2pFileAad(itemId: string, last: boolean): Uint8Array {
  return utf8Bytes(`file|${itemId}|${last ? 1 : 0}`);
}

/**
 * Additional data of a sealed JSON body (one chunk, always the last): `meta|<s2r or r2s>|<METHOD>
 * <path>` with the path without its query. It ties a body to the request it belongs to.
 */
export function p2pMetaAad(
  direction: 's2r' | 'r2s',
  method: 'GET' | 'POST',
  path: string,
): Uint8Array {
  return utf8Bytes(`meta|${direction}|${method} ${path}`);
}

/** Additional data of the sealed session key in a pair answer: `pair|<session id>|<request id>`. */
export function p2pPairAad(sessionId: string, requestId: string): Uint8Array {
  return utf8Bytes(`pair|${sessionId}|${requestId}`);
}

/**
 * The byte range of a `Range` header over the wire bytes of a file. Only `bytes=<a>-` and
 * `bytes=<a>-<b>` are understood, `a` must be a multiple of `P2P_WIRE_CHUNK_BYTES` (a resume
 * starts at a chunk) and below the length; the end is clamped to the last byte. Null otherwise
 * (the sender answers `416 range_invalid`). No header means the whole file.
 */
export function parseP2pRange(
  header: string | null | undefined,
  wireBytes: number,
): { start: number; end: number } | null {
  if (header === null || header === undefined || header === '') {
    return { start: 0, end: wireBytes - 1 };
  }
  const m = /^bytes=(\d{1,15})-(\d{0,15})$/.exec(header.trim());
  if (!m) return null;
  const start = Number(m[1]);
  const end = m[2] === '' ? wireBytes - 1 : Math.min(Number(m[2]), wireBytes - 1);
  if (start % P2P_WIRE_CHUNK_BYTES !== 0 || start >= wireBytes || end < start) return null;
  return { start, end };
}

// ---- messages ----------------------------------------------------------------------------------
// The JSON bodies of the HTTP endpoints (docs/tech-stack.md 7.5). Pair bodies travel in the
// clear; every other body is sealed with the meta key.

/** `POST /pair` (code path, unauthenticated). The answer is `P2pPairAnswer`. */
export type P2pPairRequest = {
  v: 1;
  sid: string;
  /** The joining device's name, shown to the sender with the verification code. */
  name: string;
  /** Random 16 bytes as base64url; the same id is used for `POST /join` afterwards. */
  clientId: string;
  /** `publicKeyCommitment` of the receiver's ephemeral key, which is revealed in the next step. */
  commit: string;
};
export type P2pPairAnswer = {
  requestId: string;
  /** The sender's ephemeral P-256 public key. */
  senderPublicKey: string;
  senderName: string;
};
/** `POST /pair/:requestId/key`. The sender checks the commitment, then asks its user. */
export type P2pPairKey = { receiverPublicKey: string };
/** `GET /pair/:requestId` (long poll): `sealed` is base64url of nonce (12) + AES-GCM(session key). */
export type P2pPairPoll =
  { state: 'pending' } | { state: 'approved'; sealed: string } | { state: 'denied' | 'expired' };

/** `POST /join` (sealed r2s). The receiver announces itself; the same body for both join paths. */
export type P2pJoinBody = { v: 1; clientId: string; name: string };
/** The sealed s2r answer of `POST /join`. */
export type P2pJoinAnswer = {
  senderName: string;
  quality: P2pQuality;
  metadata: boolean;
  total: number;
  ready: number;
};
/** The sealed s2r answer of `GET /status`. */
export type P2pStatusAnswer = {
  state: 'waiting' | 'active' | 'done';
  total: number;
  ready: number;
  /** Items the receiver acknowledged or gave up on. */
  settled: number;
};
/** `POST /ack` (sealed r2s): files stored and verified, and files given up on. Answer: `{}`. */
export type P2pAckBody = { ids: string[]; failed: string[] };

// ---- manifest ----------------------------------------------------------------------------------

export const P2P_QUALITIES = ['original', 'long2048'] as const;
export type P2pQuality = (typeof P2P_QUALITIES)[number];

/** One photo in the manifest. `lat`/`lng` come together; none of the three exist when metadata is off. */
export type P2pManifestItem = {
  /** Unique in the session and never reused; `[A-Za-z0-9_-]{1,64}`, so it is safe as a file name. */
  id: string;
  /** The original's file name, for display only (the receiver stores the file as `<id>.<ext>`). */
  name: string;
  /** Plain bytes of the transferred file (after resizing or stripping). */
  bytes: number;
  mime: string;
  /** Pixels as displayed (EXIF orientation applied) in the transferred file. */
  width: number;
  height: number;
  /** UTC milliseconds the photo was taken, and the UTC offset at the time in minutes. */
  takenAt: number | null;
  offsetMin: number | null;
  lat?: number;
  lng?: number;
  /** Degrees clockwise from true north, [0, 360). */
  heading?: number;
  /** SHA-256 of the plain bytes, 64 lower-case hex digits. */
  sha256: string;
  /** 12 random bytes as 16 base64url characters: the nonce base of this file's chunks. */
  nonce: string;
};

/** The sealed JSON answer of `GET /manifest?from=<n>`. */
export type P2pManifestPage = {
  v: 1;
  sid: string;
  /** The sender's display name. */
  sender: string;
  quality: P2pQuality;
  /** False: no item carries a location or heading, and the files have none in their EXIF. */
  metadata: boolean;
  /** Items in the session. */
  total: number;
  /** Index of the first item of this page. */
  from: number;
  /** Items prepared so far, in order; `items` never reaches past it. The session is complete when it equals `total`. */
  ready: number;
  items: P2pManifestItem[];
};

const ITEM_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A manifest item id: 1 to 64 of `A-Z a-z 0-9 _ -`, so it is safe as a file name. */
export const isP2pItemId = (id: unknown): id is string =>
  typeof id === 'string' && ITEM_ID.test(id);
const MIME = /^image\/[a-z0-9][a-z0-9.+-]{0,40}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const MAX_DIMENSION = 100_000;
const MAX_EPOCH_MS = 8_640_000_000_000_000;

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isNum = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Checks one manifest item. `metadata` false rejects an item that carries a location or heading. */
export function parseManifestItem(value: unknown, metadata: boolean): P2pManifestItem | null {
  if (!isRecord(value)) return null;
  const v = value;
  if (!isP2pItemId(v.id)) return null;
  if (typeof v.name !== 'string' || v.name.length === 0 || v.name.length > P2P_ITEM_NAME_MAX)
    return null;
  if (!isInt(v.bytes, 0, P2P_MAX_ITEM_BYTES)) return null;
  if (typeof v.mime !== 'string' || !MIME.test(v.mime)) return null;
  if (!isInt(v.width, 1, MAX_DIMENSION) || !isInt(v.height, 1, MAX_DIMENSION)) return null;
  const takenAt = v.takenAt ?? null;
  if (takenAt !== null && !isInt(takenAt, 0, MAX_EPOCH_MS)) return null;
  const offsetMin = v.offsetMin ?? null;
  if (offsetMin !== null && !isInt(offsetMin, -14 * 60, 14 * 60)) return null;
  if (typeof v.sha256 !== 'string' || !SHA256_HEX.test(v.sha256)) return null;
  if (!isBase64UrlOfLength(v.nonce, P2P_NONCE_BYTES)) return null;

  const hasLat = v.lat !== undefined;
  const hasLng = v.lng !== undefined;
  const hasHeading = v.heading !== undefined;
  if (hasLat !== hasLng) return null;
  if (!metadata && (hasLat || hasHeading)) return null;
  if (hasLat && (!isNum(v.lat, -90, 90) || !isNum(v.lng, -180, 180))) return null;
  if (hasHeading && (!isNum(v.heading, 0, 360) || v.heading === 360)) return null;

  return {
    id: v.id,
    name: v.name,
    bytes: v.bytes,
    mime: v.mime,
    width: v.width,
    height: v.height,
    takenAt,
    offsetMin,
    ...(hasLat && { lat: v.lat as number, lng: v.lng as number }),
    ...(hasHeading && { heading: v.heading as number }),
    sha256: v.sha256,
    nonce: v.nonce,
  };
}

/** Checks a manifest page; null if anything in it is out of range or inconsistent. */
export function parseManifestPage(value: unknown): P2pManifestPage | null {
  if (!isRecord(value)) return null;
  const v = value;
  if (v.v !== P2P_PROTOCOL_VERSION || !isSessionId(v.sid)) return null;
  if (typeof v.sender !== 'string' || v.sender.length > 4 * P2P_NAME_MAX_CHARS) return null;
  if (!(P2P_QUALITIES as readonly unknown[]).includes(v.quality)) return null;
  if (typeof v.metadata !== 'boolean') return null;
  if (!isInt(v.total, 0, P2P_MAX_ITEMS) || !isInt(v.from, 0, P2P_MAX_ITEMS)) return null;
  if (!isInt(v.ready, 0, v.total) || !Array.isArray(v.items)) return null;
  if (v.items.length > P2P_MANIFEST_PAGE_ITEMS || v.from + v.items.length > v.ready) return null;
  const items: P2pManifestItem[] = [];
  for (const raw of v.items) {
    const item = parseManifestItem(raw, v.metadata);
    if (!item) return null;
    items.push(item);
  }
  if (new Set(items.map((i) => i.id)).size !== items.length) return null;
  return {
    v: 1,
    sid: v.sid,
    sender: v.sender,
    quality: v.quality as P2pQuality,
    metadata: v.metadata,
    total: v.total,
    from: v.from,
    ready: v.ready,
    items,
  };
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
};

/** The name a received file is stored under: `<id>.<extension of the mime type>`. */
export function receivedFileName(item: Pick<P2pManifestItem, 'id' | 'mime'>): string {
  return `${item.id}.${EXTENSIONS[item.mime] ?? 'img'}`;
}
