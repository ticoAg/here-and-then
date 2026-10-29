import {
  sourceCountsQuery,
  summarizeSourceCounts,
  totalSourceCounts,
  type ScanKind,
  type ScanTrigger,
} from '@hereandthen/db';
import type { ScanTally } from '@hereandthen/core';
import { create } from 'zustand';

import { db } from '@/db';
import { newId } from '@/platform/ids';
import { mediaIndex } from '@/platform/media-index';
import { autoSyncNewPhotos } from '@/features/cloud/auto-sync';
import { enforceZones, tellMadePrivate } from '@/features/privacy-zones/made-private';
import { assignToActiveTrip } from '@/features/trips/membership';

import { runScanSession, ScanError, type ScanOutcome, type ScanProgress } from './scan-session';
import { getLibraryStats, type LibraryStats } from './library-stats';
import { updateSetting, useSettings } from './settings-store';
import { listSources } from './sources-repo';

export type ScanErrorCode =
  /** Nothing could be read: the permission is missing or was revoked. */
  | 'access'
  /** This build has no media-index module. */
  | 'unsupported'
  | 'unknown';

export type ScanState = {
  phase: 'idle' | 'running' | 'done' | 'error';
  /** Whether the scan in progress (or the last one) builds the index from scratch. */
  kind: ScanKind;
  trigger: ScanTrigger | null;
  /** Name key of the source being read: `album` or the folder's own name. */
  sourceName: { album: boolean; name: string } | null;
  processed: number;
  /** Known total for full scans of the album; null when unknown (shown without a percentage). */
  total: number | null;
  /** Counts of the index, refreshed while scanning. */
  counts: LibraryStats;
  /** Originals that are in the cloud and not on the device. 0 on Android. */
  cloudOnly: number;
  /** Added / removed / changed of the last finished scan. */
  summary: ScanTally | null;
  error: { code: ScanErrorCode; message?: string } | null;
};

const EMPTY_COUNTS: LibraryStats = { total: 0, withGps: 0, withHeading: 0, withoutGps: 0 };

/**
 * State of the running scan, kept outside any screen so a scan continues when the user leaves
 * the progress screen ("先看地图 · 扫描在后台继续") and screens can show it again later.
 */
export const useScan = create<ScanState>()(() => ({
  phase: 'idle',
  kind: 'full',
  trigger: null,
  sourceName: null,
  processed: 0,
  total: null,
  counts: EMPTY_COUNTS,
  cloudOnly: 0,
  summary: null,
  error: null,
}));

let running: Promise<void> | null = null;

/** True if the next scan reads at least one source for the first time. */
function isFirstScan(): boolean {
  return listSources(db).some((s) => s.lastScannedAt == null);
}

async function run(trigger: ScanTrigger, forceFull: boolean) {
  const scanStartedAt = Date.now();
  useScan.setState({
    phase: 'running',
    kind: forceFull || isFirstScan() ? 'full' : 'incremental',
    trigger,
    sourceName: null,
    processed: 0,
    total: null,
    counts: getLibraryStats(db),
    summary: null,
    error: null,
  });
  try {
    const outcome = await runScanSession(
      { db, mediaIndex, newId, now: Date.now },
      {
        trigger,
        forceFull,
        albumPermissionSeen: useSettings.getState().albumPermissionSeen,
        onProgress: (p: ScanProgress) =>
          useScan.setState({
            sourceName: p.source
              ? { album: p.source.kind !== 'folder', name: p.source.name }
              : null,
            processed: p.processed,
            total: p.total,
          }),
        onBatchWritten: () => useScan.setState({ counts: getLibraryStats(db) }),
      },
    );
    finish(outcome);
    joinActiveTrip();
  } catch (error) {
    useScan.setState({ phase: 'error', error: toScanError(error), counts: getLibraryStats(db) });
  } finally {
    // Sources scanned before an error have been written: their rows count too. A rescan may have
    // moved existing photos (new coordinates), so public ones are checked against the zones again.
    enforceZonesAfterScan();
    autoSyncNewPhotos(scanStartedAt);
  }
}

/**
 * Starts a scan of all sources unless one is already running (then it returns that one).
 * `forceFull` ignores cursors, used after the photo permission level changed.
 */
export function startScan(trigger: ScanTrigger, opts: { forceFull?: boolean } = {}): Promise<void> {
  if (!running) {
    running = run(trigger, opts.forceFull ?? false).finally(() => {
      running = null;
    });
  }
  return running;
}

function finish(outcome: ScanOutcome) {
  if (outcome.albumPermission && outcome.albumPermission !== 'notDetermined') {
    if (useSettings.getState().albumPermissionSeen !== outcome.albumPermission) {
      updateSetting('albumPermissionSeen', outcome.albumPermission);
    }
  }
  const nothingRead = outcome.sourcesScanned === 0 && outcome.sourcesRevoked > 0;
  useScan.setState({
    phase: nothingRead ? 'error' : 'done',
    kind: outcome.kind,
    counts: getLibraryStats(db),
    cloudOnly: totalSourceCounts(summarizeSourceCounts(sourceCountsQuery(db).all()).values())
      .cloudOnly,
    summary: outcome.tally,
    error: nothingRead ? { code: 'access' } : null,
  });
}

/**
 * Trips (docs/tech-stack.md 7.2): photos taken during travel mode that this scan brought into the
 * index join the active trip. Isolated here so a failure cannot turn a finished scan into an error.
 */
function joinActiveTrip() {
  try {
    assignToActiveTrip();
  } catch (error) {
    console.warn('Joining the active trip failed', error);
  }
}

/**
 * A scan refreshes the coordinates of photos it finds again; one that is public and now lies in a
 * privacy zone goes private (decision 6). Isolated like `joinActiveTrip`.
 */
function enforceZonesAfterScan() {
  try {
    const now = Date.now();
    tellMadePrivate(
      db.transaction((tx) => enforceZones(tx, now)),
      'moved',
    );
  } catch (error) {
    console.warn('Checking privacy zones after the scan failed', error);
  }
}

function toScanError(error: unknown): ScanState['error'] {
  if (error instanceof ScanError) return { code: error.reason };
  return { code: 'unknown', message: error instanceof Error ? error.message : String(error) };
}

export const isScanRunning = () => running != null;
