import { describe, expect, it } from 'vitest';
import {
  boxFromViewFractions,
  encodeQrPayload,
  isStoredFileName,
  p2pJoinPath,
  receivedStoredPath,
  dayHistogram,
  defaultTimeRange,
  formatBenchReport,
  formatBytes,
  formatRate,
  nextRate,
  p2pCurrentFraction,
  p2pProgressFraction,
  p2pSourceUri,
  receivedDir,
  receivedRelPath,
  roundBox,
  summarizeBench,
} from '../src';

const DAY = 86_400_000;

describe('progress', () => {
  const base = { itemsTotal: 10, itemsDone: 4, itemsFailed: 1, current: null };

  it('counts settled files and the part of the file in flight', () => {
    expect(p2pProgressFraction(base)).toBeCloseTo(0.5);
    expect(p2pProgressFraction({ ...base, current: { bytesDone: 50, bytes: 100 } })).toBeCloseTo(
      0.55,
    );
  });

  it('is 0 for an empty session and never above 1', () => {
    expect(p2pProgressFraction({ ...base, itemsTotal: 0 })).toBe(0);
    expect(
      p2pProgressFraction({
        itemsTotal: 2,
        itemsDone: 2,
        itemsFailed: 0,
        current: { bytesDone: 5, bytes: 5 },
      }),
    ).toBe(1);
  });

  it('reads the file in flight, guarding empty and overshooting files', () => {
    expect(p2pCurrentFraction(null)).toBe(0);
    expect(p2pCurrentFraction({ bytesDone: 1, bytes: 0 })).toBe(0);
    expect(p2pCurrentFraction({ bytesDone: 12, bytes: 10 })).toBe(1);
  });
});

describe('transfer rate', () => {
  it('starts at zero, then follows the readings smoothly', () => {
    const first = nextRate(null, 1000, 0);
    expect(first.bytesPerSecond).toBe(0);
    const second = nextRate(first, 2000, 1_000_000);
    expect(second.bytesPerSecond).toBe(1_000_000);
    const third = nextRate(second, 3000, 3_000_000);
    expect(third.bytesPerSecond).toBeCloseTo(0.3 * 2_000_000 + 0.7 * 1_000_000);
  });

  it('ignores a reading that does not advance or goes backwards', () => {
    const r = nextRate(nextRate(null, 0, 0), 1000, 500);
    expect(nextRate(r, 1000, 900).bytesPerSecond).toBe(r.bytesPerSecond);
    expect(nextRate(r, 2000, 100)).toEqual({ at: 2000, bytes: 100, bytesPerSecond: 500 });
  });
});

describe('formatting', () => {
  it('formats sizes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(812 * 1024)).toBe('812 KB');
    expect(formatBytes(3.4 * 1024 * 1024)).toBe('3.4 MB');
    expect(formatBytes(120 * 1024 * 1024)).toBe('120 MB');
    expect(formatBytes(1.2 * 1024 ** 3)).toBe('1.20 GB');
    expect(formatRate(2 * 1024 * 1024)).toBe('2.0 MB/s');
  });
});

describe('dayHistogram', () => {
  const from = Date.UTC(2026, 9, 1);
  const to = Date.UTC(2026, 9, 7) + DAY - 1;

  it('counts photos per local day', () => {
    const times = [from + 1, from + 2, from + DAY * 2 + 5, to, from - 1, to + 1, null];
    const h = dayHistogram(times, from, to, 0);
    expect(h.days).toBe(7);
    expect(h.bucketDays).toBe(1);
    expect(h.counts).toEqual([2, 0, 1, 0, 0, 0, 1]);
    expect(h.peak).toBe(2);
    expect(h.total).toBe(4);
  });

  it('uses the offset to decide which day a photo is on', () => {
    // 23:30 UTC on Oct 1 is already Oct 2 at +09:00.
    const t = Date.UTC(2026, 9, 1, 23, 30);
    const f = Date.UTC(2026, 9, 1) - 9 * 60 * 60_000;
    const h = dayHistogram([t], f, f + 2 * DAY - 1, 540);
    expect(h.counts).toEqual([0, 1]);
  });

  it('folds long ranges into bars of several days', () => {
    const long = from + 30 * DAY - 1;
    const h = dayHistogram([from, from + 29 * DAY], from, long, 0, 10);
    expect(h.days).toBe(30);
    expect(h.bucketDays).toBe(3);
    expect(h.counts).toHaveLength(10);
    expect(h.counts[0]).toBe(1);
    expect(h.counts[9]).toBe(1);
  });

  it('copes with an empty range', () => {
    const h = dayHistogram([], from, from, 0);
    expect(h).toEqual({ counts: [0], days: 1, bucketDays: 1, peak: 0, total: 0 });
  });
});

describe('defaultTimeRange', () => {
  it('ends on the day of the newest photo and spans seven days', () => {
    const newest = Date.UTC(2026, 9, 20, 5, 0);
    const r = defaultTimeRange(newest, Date.UTC(2026, 10, 1), 0);
    expect(r.to).toBe(Date.UTC(2026, 9, 21) - 1);
    expect(r.from).toBe(Date.UTC(2026, 9, 14));
  });

  it('falls back to today without photos', () => {
    const now = Date.UTC(2026, 10, 1, 12);
    expect(defaultTimeRange(null, now, 0).to).toBe(Date.UTC(2026, 10, 2) - 1);
  });
});

describe('boxFromViewFractions', () => {
  it('maps the full view to itself', () => {
    const view = { south: 35, west: 139, north: 36, east: 140 };
    const box = boxFromViewFractions(view, { left: 0, top: 0, right: 1, bottom: 1 });
    expect(box.south).toBeCloseTo(35);
    expect(box.north).toBeCloseTo(36);
    expect(box.west).toBeCloseTo(139);
    expect(box.east).toBeCloseTo(140);
  });

  it('interpolates longitude linearly and latitude in Mercator space', () => {
    const view = { south: 0, west: 0, north: 60, east: 10 };
    const box = boxFromViewFractions(view, { left: 0.25, top: 0.5, right: 0.75, bottom: 1 });
    expect(box.west).toBeCloseTo(2.5);
    expect(box.east).toBeCloseTo(7.5);
    expect(box.south).toBeCloseTo(0);
    // Mercator stretches the north: the middle of the screen is past the mean latitude (30).
    expect(box.north).toBeCloseTo(35.264, 2);
  });

  it('keeps a view across the antimeridian wrapped', () => {
    const view = { south: -10, west: 170, north: 10, east: -170 };
    const box = boxFromViewFractions(view, { left: 0.25, top: 0, right: 1, bottom: 1 });
    expect(box.west).toBeCloseTo(175);
    expect(box.east).toBeCloseTo(-170);
    const mid = boxFromViewFractions(view, { left: 0.5, top: 0, right: 0.75, bottom: 1 });
    expect(mid.west).toBeCloseTo(-180);
    expect(mid.east).toBeCloseTo(-175);
  });

  it('rounds boxes', () => {
    expect(
      roundBox({ south: 1.1234567, west: 2.1234567, north: 3.1234567, east: 4.1234567 }, 3),
    ).toEqual({ south: 1.123, west: 2.123, north: 3.123, east: 4.123 });
  });
});

describe('paths and source URIs', () => {
  it('builds the storage path of a received file', () => {
    expect(receivedDir('AAECAwQFBgcICQoLDA0ODw')).toBe('p2p/AAECAwQFBgcICQoLDA0ODw');
    expect(receivedRelPath('sid', { id: 'p3', mime: 'image/jpeg' })).toBe('p2p/sid/p3.jpg');
    expect(receivedRelPath('sid', { id: 'p3', mime: 'application/x-weird' })).toBe(
      'p2p/sid/p3.img',
    );
  });

  it('addresses MediaStore photos', () => {
    expect(
      p2pSourceUri({ sourceKind: 'mediastore', sourceId: 'external_primary:1234' }, null),
    ).toBe('content://media/external_primary/images/media/1234');
    expect(p2pSourceUri({ sourceKind: 'mediastore', sourceId: 'bogus' }, null)).toBeNull();
    expect(p2pSourceUri({ sourceKind: 'mediastore', sourceId: 'a/b:12' }, null)).toBeNull();
  });

  it('addresses folder photos below the tree grant', () => {
    const tree = 'content://com.android.externalstorage.documents/tree/primary%3ADCIM';
    expect(
      p2pSourceUri(
        {
          sourceKind: 'folder',
          sourceId: 'com.android.externalstorage.documents/primary:DCIM/Camera/a b.jpg',
        },
        tree,
      ),
    ).toBe(`${tree}/document/primary%3ADCIM%2FCamera%2Fa%20b.jpg`);
    expect(p2pSourceUri({ sourceKind: 'folder', sourceId: 'auth/doc' }, null)).toBeNull();
    expect(p2pSourceUri({ sourceKind: 'photokit', sourceId: 'x' }, null)).toBeNull();
  });
});

describe('S6 summary', () => {
  const files = [
    { id: 'p1', at: 1000, bytes: 2_000_000 },
    { id: 'p2', at: 4000, bytes: 3_000_000 },
    { id: 'p3', at: 5000, bytes: 1_000_000 },
  ];
  const failures = [{ id: 'p4', code: 'hash_mismatch' }];

  it('counts success, time and throughput', () => {
    const s = summarizeBench({ planned: 4, startedAt: 0, endedAt: 6000, files, failures });
    expect(s.succeeded).toBe(3);
    expect(s.failed).toBe(1);
    expect(s.successRate).toBeCloseTo(0.75);
    expect(s.totalMs).toBe(6000);
    expect(s.bytes).toBe(6_000_000);
    expect(s.mbPerSecond).toBeCloseTo(1);
    expect(s.perFileMs.map((f) => f.ms)).toEqual([1000, 3000, 1000]);
    expect(s.slowestMs).toBe(3000);
  });

  it('handles an empty run', () => {
    const s = summarizeBench({ planned: 0, startedAt: 5, endedAt: 5, files: [], failures: [] });
    expect(s.successRate).toBe(0);
    expect(s.mbPerSecond).toBeNull();
    expect(s.slowestMs).toBe(0);
  });

  it('writes a plain-text report', () => {
    const s = summarizeBench({ planned: 4, startedAt: 0, endedAt: 6000, files, failures });
    const text = formatBenchReport(s, { Device: 'Pixel 7a', Role: 'receiver' });
    expect(text).toContain('Device: Pixel 7a');
    expect(text).toContain('Success: 3/4 (75%)');
    expect(text).toContain('Throughput: 1.00 MB/s');
    expect(text).toContain('p4: hash_mismatch');
    expect(text).toContain('p2, 3000, 3000000');
  });
});

describe('where a stored file goes', () => {
  const item = { id: 'p7', mime: 'image/jpeg' };

  it('is built from the name the module reports', () => {
    expect(receivedStoredPath('SESSION', 'p7.jpg', item)).toBe('p2p/SESSION/p7.jpg');
    expect(receivedStoredPath('SESSION', 'p7.jpg', item)).toBe(receivedRelPath('SESSION', item));
  });

  it('is null for a name that is not the item file', () => {
    expect(receivedStoredPath('SESSION', 'p8.jpg', item)).toBeNull();
    expect(receivedStoredPath('SESSION', 'p7.png', item)).toBeNull();
    expect(receivedStoredPath('SESSION', '../p7.jpg', item)).toBeNull();
    expect(receivedStoredPath('SESSION', 'p7.jpg.part', item)).toBeNull();
  });

  it('knows a plain file name from a path', () => {
    for (const ok of ['p1.jpg', 'a_b-C.heic', 'x.img']) expect(isStoredFileName(ok), ok).toBe(true);
    for (const bad of ['', 'p1', '../p1.jpg', 'a/b.jpg', 'p1.jpg.part', 'p 1.jpg', '.jpg']) {
      expect(isStoredFileName(bad), bad).toBe(false);
    }
  });
});

describe('the network path of a join', () => {
  const base = {
    version: 1,
    sessionId: 'AAECAwQFBgcICQoLDA0ODw',
    key: '__79_Pv6-fj39vX08_Lx8O_u7ezr6uno5-bl5OPi4eA',
    host: '192.168.43.1',
    port: 8421,
  } as const;

  it('needs the hotspot permission only for a QR with a hotspot', () => {
    const hotspot = encodeQrPayload({
      ...base,
      mode: 'hotspot',
      ssid: 'AndroidShare',
      passphrase: 'password1',
    });
    const lan = encodeQrPayload({ ...base, host: '192.168.1.23', mode: 'lan' });
    expect(p2pJoinPath({ kind: 'qr', payload: hotspot })).toBe('hotspot');
    expect(p2pJoinPath({ kind: 'qr', payload: lan })).toBe('lan');
  });

  it('is the LAN for the session code and for text that is not a share QR', () => {
    expect(p2pJoinPath({ kind: 'code' })).toBe('lan');
    expect(p2pJoinPath({ kind: 'qr', payload: 'https://example.com' })).toBe('lan');
  });
});
