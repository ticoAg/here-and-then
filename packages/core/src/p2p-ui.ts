import { localDayEndMs, localDayStartMs, localDateParts } from './calendar';
import type { GeoBox } from './map-view';
import { decodeQrPayload, receivedFileName, type P2pManifestItem } from './p2p-protocol';

// Pure helpers behind the P2P share screens (docs/tech-stack.md 7.5): progress numbers, the
// per-day histogram of the time-range scope, the box a rectangle on the map stands for, where a
// received file is stored and how an original is addressed for the native module.

const DAY_MS = 86_400_000;

// ---- progress ---------------------------------------------------------------------------------

/** The numbers of a `P2pProgress` the bars need (the full type lives in the native module's contract). */
export type P2pProgressNumbers = {
  itemsTotal: number;
  itemsDone: number;
  itemsFailed: number;
  current: { bytesDone: number; bytes: number } | null;
};

/** Share of the file in flight that is done, 0 to 1. */
export function p2pCurrentFraction(current: { bytesDone: number; bytes: number } | null): number {
  if (!current || !(current.bytes > 0)) return 0;
  return Math.min(1, Math.max(0, current.bytesDone / current.bytes));
}

/**
 * How far the whole session is, 0 to 1: settled files (done or given up on) plus the part of
 * the file in flight, over the number of files. It is counted in files, not bytes, because the
 * byte total of a sender grows while the files are prepared and a bar must not move backwards.
 */
export function p2pProgressFraction(p: P2pProgressNumbers): number {
  if (!(p.itemsTotal > 0)) return 0;
  const settled = p.itemsDone + p.itemsFailed;
  const partial = settled >= p.itemsTotal ? 0 : p2pCurrentFraction(p.current);
  return Math.min(1, Math.max(0, (settled + partial) / p.itemsTotal));
}

/** A transfer rate reading: an exponential moving average over the progress events. */
export type RateReading = { at: number; bytes: number; bytesPerSecond: number };

/**
 * Folds one more (time, plain bytes done) reading into the moving average. Progress events come
 * at most four times a second, so the raw rate between two of them jumps; `alpha` smooths it.
 * Readings that do not advance in time, or whose byte count went down (a new file list), keep the
 * previous rate and only move the reference.
 */
export function nextRate(
  previous: RateReading | null,
  at: number,
  bytes: number,
  alpha = 0.3,
): RateReading {
  if (!previous) return { at, bytes, bytesPerSecond: 0 };
  const dt = at - previous.at;
  const dBytes = bytes - previous.bytes;
  if (dt <= 0 || dBytes < 0) return { at, bytes, bytesPerSecond: previous.bytesPerSecond };
  const instant = (dBytes * 1000) / dt;
  const rate =
    previous.bytesPerSecond === 0
      ? instant
      : alpha * instant + (1 - alpha) * previous.bytesPerSecond;
  return { at, bytes, bytesPerSecond: rate };
}

/** `0 B`, `812 KB`, `3.4 MB`, `1.20 GB` (powers of 1024, labelled the way phones do). */
export function formatBytes(bytes: number): string {
  const n = Math.max(0, bytes);
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(n < 10 * 1024 ** 2 ? 1 : 0)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

/** `3.4 MB/s`. */
export function formatRate(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond)}/s`;
}

// ---- histogram of the time-range scope ---------------------------------------------------------

export type DayHistogram = {
  /** Photos per bar, oldest first. */
  counts: number[];
  /** Calendar days the range covers. */
  days: number;
  /** Days per bar (1 when the range is short enough for one bar per day). */
  bucketDays: number;
  peak: number;
  total: number;
};

/**
 * Photos per day between two instants, for the small bars under the date range. `fromMs` and
 * `toMs` are the first and last millisecond of the range (whole local days at `offsetMin`). A
 * range longer than `maxBars` days is folded into bars of several days each.
 */
export function dayHistogram(
  takenAts: Iterable<number | null>,
  fromMs: number,
  toMs: number,
  offsetMin: number,
  maxBars = 14,
): DayHistogram {
  const firstDay = Math.floor((fromMs + offsetMin * 60_000) / DAY_MS);
  const lastDay = Math.max(firstDay, Math.floor((toMs + offsetMin * 60_000) / DAY_MS));
  const days = lastDay - firstDay + 1;
  const bucketDays = Math.max(1, Math.ceil(days / Math.max(1, maxBars)));
  const counts: number[] = new Array<number>(Math.ceil(days / bucketDays)).fill(0);
  let total = 0;
  for (const t of takenAts) {
    if (t === null || t < fromMs || t > toMs) continue;
    const day = Math.floor((t + offsetMin * 60_000) / DAY_MS) - firstDay;
    const bar = Math.min(counts.length - 1, Math.floor(day / bucketDays));
    counts[bar] = (counts[bar] ?? 0) + 1;
    total++;
  }
  return { counts, days, bucketDays, peak: Math.max(0, ...counts), total };
}

/**
 * The time range the create screen starts with when none was given: the seven local days that
 * end on the day of the newest photo (today when the library has no dated photo).
 */
export function defaultTimeRange(
  newestTakenAt: number | null,
  now: number,
  offsetMin: number,
): { from: number; to: number } {
  const end = localDateParts(newestTakenAt ?? now, offsetMin);
  const to = localDayEndMs(end, offsetMin);
  const from = localDayStartMs(end, offsetMin) - 6 * DAY_MS;
  return { from, to };
}

// ---- a rectangle on the map --------------------------------------------------------------------

const MAX_MERCATOR_LAT = 85.0511;
const toMercatorY = (lat: number) => {
  const clamped = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  return Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360));
};
const fromMercatorY = (y: number) => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * (180 / Math.PI);
const wrapLng = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;

/** A rectangle inside the map view as fractions of its width and height (0 = left / top, 1 = right / bottom). */
export type ViewFractions = { left: number; top: number; right: number; bottom: number };

/**
 * The geographic box under a rectangle drawn over the map. `view` is the whole visible area of
 * the map (what the map reports as its bounds; west greater than east means it crosses the
 * antimeridian). The map is a Web Mercator projection, so latitudes are interpolated in
 * Mercator space and longitudes linearly. A box that crosses the antimeridian keeps `west > east`.
 */
export function boxFromViewFractions(view: GeoBox, rect: ViewFractions): GeoBox {
  const span = view.west <= view.east ? view.east - view.west : view.east + 360 - view.west;
  const lngAt = (f: number) => wrapLng(view.west + span * f);
  const yTop = toMercatorY(view.north);
  const yBottom = toMercatorY(view.south);
  const latAt = (f: number) => fromMercatorY(yTop + (yBottom - yTop) * f);
  return {
    north: latAt(rect.top),
    south: latAt(rect.bottom),
    west: lngAt(rect.left),
    east: lngAt(rect.right),
  };
}

/** The same box with every edge rounded to `digits` decimals (route params, summaries). */
export function roundBox(box: GeoBox, digits = 5): GeoBox {
  const f = 10 ** digits;
  const r = (v: number) => Math.round(v * f) / f;
  return { south: r(box.south), west: r(box.west), north: r(box.north), east: r(box.east) };
}

// ---- files -------------------------------------------------------------------------------------

/** Directory (relative to the document directory) a share's photos are stored in. */
export function receivedDir(sessionId: string): string {
  return `p2p/${sessionId}`;
}

/** `p2p/<session id>/<item id>.<ext>`: where a received file is stored, relative to the document directory. */
export function receivedRelPath(
  sessionId: string,
  item: Pick<P2pManifestItem, 'id' | 'mime'>,
): string {
  return `${receivedDir(sessionId)}/${receivedFileName(item)}`;
}

/**
 * Where a file the module stored goes in the document directory, from the name the module
 * reports for it (inside the share's folder) and its manifest item. Null when the name is not
 * what the item's file is called (`<id>.<extension>`, never a path): the file is not ours to
 * record. The path is built from the name rather than read from the module's `file://` URI,
 * which can spell the app's folder (`/data/data/...` or `/data/user/0/...`) differently from the
 * document directory.
 */
export function receivedStoredPath(
  sessionId: string,
  name: string,
  item: Pick<P2pManifestItem, 'id' | 'mime'>,
): string | null {
  return name === receivedFileName(item) ? `${receivedDir(sessionId)}/${name}` : null;
}

/** A name the module could report for a stored file: a base name and an extension, no separators. */
export const isStoredFileName = (name: string): boolean =>
  /^[A-Za-z0-9_-]{1,64}\.[a-z0-9]{1,5}$/.test(name);

/**
 * The network path a receiver's join takes, which decides what it needs: a QR with a hotspot
 * joins that hotspot (`hotspot`, and needs the nearby-devices or location permission); the
 * session code and a QR with mode `l` stay on the Wi-Fi both phones are on (`lan`, no
 * permission). A QR that does not decode counts as `lan`: the join fails on its own, and a
 * permission prompt would only be a surprise.
 */
export function p2pJoinPath(
  target: { kind: 'code' } | { kind: 'qr'; payload: string },
): 'hotspot' | 'lan' {
  if (target.kind === 'code') return 'lan';
  const decoded = decodeQrPayload(target.payload);
  return decoded.ok && decoded.payload.mode === 'hotspot' ? 'hotspot' : 'lan';
}

/**
 * The `content://` URI the native module opens an original with, from the index's identity.
 * MediaStore: `<volume>:<id>` becomes `content://media/<volume>/images/media/<id>`. A folder
 * source: `<authority>/<document id>` below the folder's tree grant (`grantRef`, the SAF tree
 * URI) becomes `<tree URI>/document/<encoded document id>`, which is what
 * `DocumentsContract.buildDocumentUriUsingTree` builds. Null when the original cannot be opened
 * that way (PhotoKit, a folder without its grant, a malformed id).
 */
export function p2pSourceUri(
  photo: { sourceKind: string; sourceId: string },
  grantRef: string | null,
): string | null {
  if (photo.sourceKind === 'mediastore') {
    const i = photo.sourceId.lastIndexOf(':');
    if (i <= 0) return null;
    const volume = photo.sourceId.slice(0, i);
    const id = photo.sourceId.slice(i + 1);
    if (!/^[A-Za-z0-9_-]+$/.test(volume) || !/^\d+$/.test(id)) return null;
    return `content://media/${volume}/images/media/${id}`;
  }
  if (photo.sourceKind === 'folder') {
    const i = photo.sourceId.indexOf('/');
    if (!grantRef || i <= 0 || i === photo.sourceId.length - 1) return null;
    if (!grantRef.startsWith('content://')) return null;
    return `${grantRef.replace(/\/+$/, '')}/document/${encodeURIComponent(photo.sourceId.slice(i + 1))}`;
  }
  return null;
}

// ---- S6 benchmark ------------------------------------------------------------------------------

/** One file that arrived (receiver) or was fully served (sender) during a benchmark run. */
export type BenchFile = { id: string; at: number; bytes: number };

export type BenchSummary = {
  planned: number;
  succeeded: number;
  failed: number;
  /** 0 to 1; 0 when nothing was planned. */
  successRate: number;
  /** From the start of the transfer to its last event. */
  totalMs: number;
  /** Plain bytes of the files that arrived. */
  bytes: number;
  /** Megabytes (1,000,000 bytes) per second over `totalMs`; null when no time passed. */
  mbPerSecond: number | null;
  /** Milliseconds per file in arrival order: the first counts from `startedAt`, each next from the previous one. */
  perFileMs: { id: string; ms: number; bytes: number }[];
  slowestMs: number;
  failures: { id: string; code: string }[];
};

/**
 * The numbers of an S6 run (docs/tech-stack.md 9): files move one at a time, so the time of a
 * file is the gap since the previous one finished.
 */
export function summarizeBench(args: {
  planned: number;
  startedAt: number;
  endedAt: number;
  files: readonly BenchFile[];
  failures: readonly { id: string; code: string }[];
}): BenchSummary {
  const files = [...args.files].sort((a, b) => a.at - b.at);
  let previous = args.startedAt;
  const perFileMs = files.map((f) => {
    const ms = Math.max(0, f.at - previous);
    previous = f.at;
    return { id: f.id, ms, bytes: f.bytes };
  });
  const bytes = files.reduce((n, f) => n + f.bytes, 0);
  const totalMs = Math.max(0, args.endedAt - args.startedAt);
  const failed = args.failures.length;
  return {
    planned: args.planned,
    succeeded: files.length,
    failed,
    successRate: args.planned > 0 ? files.length / args.planned : 0,
    totalMs,
    bytes,
    mbPerSecond: totalMs > 0 ? bytes / 1_000_000 / (totalMs / 1000) : null,
    perFileMs,
    slowestMs: perFileMs.reduce((m, f) => Math.max(m, f.ms), 0),
    failures: [...args.failures],
  };
}

/** The text an S6 run is exported as (pasted into the issue): fixed English, not translated. */
export function formatBenchReport(
  summary: BenchSummary,
  header: Readonly<Record<string, string>>,
): string {
  const lines = ['S6 P2P transfer'];
  for (const [key, value] of Object.entries(header)) lines.push(`${key}: ${value}`);
  const rate = Math.round(summary.successRate * 1000) / 10;
  lines.push(
    `Success: ${summary.succeeded}/${summary.planned} (${rate}%)`,
    `Total time: ${(summary.totalMs / 1000).toFixed(1)} s`,
    `Data: ${formatBytes(summary.bytes)}`,
    `Throughput: ${summary.mbPerSecond === null ? 'n/a' : `${summary.mbPerSecond.toFixed(2)} MB/s`}`,
    `Slowest file: ${(summary.slowestMs / 1000).toFixed(2)} s`,
  );
  if (summary.failures.length > 0) {
    lines.push(`Failures (${summary.failures.length}):`);
    for (const f of summary.failures) lines.push(`  ${f.id}: ${f.code}`);
  }
  if (summary.perFileMs.length > 0) {
    lines.push('Per file (id, ms, bytes):');
    for (const f of summary.perFileMs) lines.push(`  ${f.id}, ${f.ms}, ${f.bytes}`);
  }
  return lines.join('\n');
}
