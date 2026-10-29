// AWS Signature Version 4, query-string form ("presigned URL"), with WebCrypto only. R2's S3 API
// accepts it, so the app can PUT a photo replica straight to R2 without the bytes passing through
// the Worker. Only what the upload needs: `host` is the only signed header and the payload is not
// signed. Tested against the example in the AWS documentation (test/cloud-presign.test.ts).

const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

async function hmac(key: ArrayBuffer | Uint8Array, data: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey(
    'raw',
    key as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return crypto.subtle.sign('HMAC', k, encoder.encode(data));
}

/** RFC 3986 percent-encoding, as SigV4 wants it (`encodeURIComponent` leaves `!'()*` alone). */
function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** The path of an S3 URL: every segment encoded once, the slashes kept. */
function encodePath(path: string): string {
  return path.split('/').map(encodeRfc3986).join('/');
}

/** `20130524T000000Z` */
function amzDate(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

export type PresignArgs = {
  method: 'GET' | 'PUT';
  /** Host name without a scheme, for example `<account>.r2.cloudflarestorage.com`. */
  host: string;
  /** Absolute path, starting with `/`, not encoded (`/bucket/user/photo`). */
  path: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** `auto` for R2. */
  region: string;
  /** `s3` */
  service: string;
  now: Date;
  /** Seconds the URL stays valid (1 to 604800). */
  expiresInSeconds: number;
};

/** A presigned `https` URL for `method` on `path`. */
export async function presignUrl(args: PresignArgs): Promise<string> {
  const stamp = amzDate(args.now);
  const day = stamp.slice(0, 8);
  const scope = `${day}/${args.region}/${args.service}/aws4_request`;
  const query: [string, string][] = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${args.accessKeyId}/${scope}`],
    ['X-Amz-Date', stamp],
    ['X-Amz-Expires', String(args.expiresInSeconds)],
    ['X-Amz-SignedHeaders', 'host'],
  ];
  query.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const canonicalQuery = query.map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`).join('&');
  const canonicalPath = encodePath(args.path);

  const canonicalRequest = [
    args.method,
    canonicalPath,
    canonicalQuery,
    `host:${args.host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', stamp, scope, await sha256Hex(canonicalRequest)].join(
    '\n',
  );

  let key = await hmac(encoder.encode(`AWS4${args.secretAccessKey}`), day);
  key = await hmac(key, args.region);
  key = await hmac(key, args.service);
  key = await hmac(key, 'aws4_request');
  const signature = hex(await hmac(key, stringToSign));

  return `https://${args.host}${canonicalPath}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/** The part of the Worker's secrets that R2's S3 API needs. */
export type R2Credentials = {
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_ACCOUNT_ID?: string;
  R2_BUCKET?: string;
};

/** The credentials when all four R2 S3 API secrets are set (not empty), else null. */
export function r2CredentialsOf(env: R2Credentials): Required<R2Credentials> | null {
  const { R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ACCOUNT_ID, R2_BUCKET } = env;
  return R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_ACCOUNT_ID && R2_BUCKET
    ? { R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ACCOUNT_ID, R2_BUCKET }
    : null;
}

/** A presigned PUT URL for one object of the photos bucket (R2 S3 API, path style). */
export function presignReplicaPut(
  credentials: Required<R2Credentials>,
  key: string,
  now: Date,
  expiresInSeconds: number,
): Promise<string> {
  return presignUrl({
    method: 'PUT',
    host: `${credentials.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    path: `/${credentials.R2_BUCKET}/${key}`,
    accessKeyId: credentials.R2_ACCESS_KEY_ID,
    secretAccessKey: credentials.R2_SECRET_ACCESS_KEY,
    region: 'auto',
    service: 's3',
    now,
    expiresInSeconds,
  });
}
