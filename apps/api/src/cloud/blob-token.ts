// The short-lived token of the Worker's own upload URL (`PUT /cloud/blobs/:token`), used when the
// R2 S3 API secrets are not set (local `wrangler dev`, tests). It is bound to the user, the R2 key,
// the exact content length and the content type, and signed with HMAC-SHA-256, so the URL is the
// only credential the app needs for the PUT and cannot be used for anything else. The key is not
// `BETTER_AUTH_SECRET` itself but derived from it for this one purpose (`KEY_LABEL`), so a
// signature made here is worth nothing wherever else the secret is used directly.

export type BlobTokenPayload = {
  /** User id. */
  u: string;
  /** R2 key. */
  k: string;
  /** Content length in bytes. */
  n: number;
  /** Content type. */
  t: string;
  /** Expiry, UTC ms. */
  e: number;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array | null {
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Names the purpose of the derived key; change the version to retire every token at once. */
export const BLOB_TOKEN_KEY_LABEL = 'hereandthen/blob-token/v1';

/** `HMAC-SHA-256(secret, KEY_LABEL)` as the signing key of the tokens. */
async function hmacKey(secret: string, usage: 'sign' | 'verify') {
  const root = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const derived = await crypto.subtle.sign('HMAC', root, encoder.encode(BLOB_TOKEN_KEY_LABEL));
  return crypto.subtle.importKey('raw', derived, { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

export async function signBlobToken(secret: string, payload: BlobTokenPayload): Promise<string> {
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign(
    'HMAC',
    await hmacKey(secret, 'sign'),
    encoder.encode(body),
  );
  return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

/** The payload of a token with a valid signature that has not expired; null otherwise. */
export async function verifyBlobToken(
  secret: string,
  token: string,
  now: number,
): Promise<BlobTokenPayload | null> {
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra !== undefined) return null;
  const signatureBytes = fromBase64Url(signature);
  if (!signatureBytes) return null;
  const valid = await crypto.subtle.verify(
    'HMAC',
    await hmacKey(secret, 'verify'),
    signatureBytes as BufferSource,
    encoder.encode(body),
  );
  if (!valid) return null;
  const bodyBytes = fromBase64Url(body);
  if (!bodyBytes) return null;
  try {
    const p = JSON.parse(decoder.decode(bodyBytes)) as Partial<BlobTokenPayload>;
    if (
      typeof p.u !== 'string' ||
      typeof p.k !== 'string' ||
      typeof p.n !== 'number' ||
      typeof p.t !== 'string' ||
      typeof p.e !== 'number' ||
      p.e <= now
    ) {
      return null;
    }
    return { u: p.u, k: p.k, n: p.n, t: p.t, e: p.e };
  } catch {
    return null;
  }
}
