import type { BenchmarkSession } from '@hereandthen/core';
import { deleteRawSettingQuery, readRawSettingQuery, writeRawSettingQuery } from '@hereandthen/db';

import { db } from '@/db';

const KEY = 'track.s5Run';

/** The S5 run in progress or the last finished one. Survives the app being killed and restarted. */
export function loadBenchmark(): BenchmarkSession | null {
  const row = readRawSettingQuery(db, KEY).all()[0];
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value) as Partial<BenchmarkSession> | null;
    return parsed && typeof parsed.tripId === 'string' && typeof parsed.startedAt === 'number'
      ? (parsed as BenchmarkSession)
      : null;
  } catch {
    return null;
  }
}

export function saveBenchmark(session: BenchmarkSession): void {
  writeRawSettingQuery(db, KEY, JSON.stringify(session), Date.now()).run();
}

export function clearBenchmark(): void {
  deleteRawSettingQuery(db, KEY).run();
}
