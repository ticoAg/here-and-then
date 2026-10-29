import { replicaCountsQuery, retryFailedReplicas, syncBackoffMs } from '@hereandthen/db';
import { addDatabaseChangeListener } from 'expo-sqlite';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { db } from '@/db';
import { getAccount, signOut, useAccount } from '@/features/account/account-store';
import { useSettings } from '@/features/sources/settings-store';
import { appConfig } from '@/platform/app-config';
import { network } from '@/platform/network';

import { CloudHttpError, CloudNetworkError } from './cloud-api';
import { resetCloudStatus, setCloudStatus } from './cloud-status';
import { runSyncPass } from './sync-pass';
import { clearRetryDelays, runUploadQueue } from './upload-queue';

// The Cloud sync engine. It starts itself (`useCloudSync()`, mounted once in the app shell) and
// other features never call it: it syncs when it starts, when the user signs in, when the app
// returns to the foreground, a few seconds after the local photos or privacy zones change, when
// the connection changes, and every few minutes. One pass runs at a time. An error backs off
// exponentially. Order of work: push, pull, then the replica upload queue.

/** Wait after the last local write before syncing, so a burst of edits is one push. */
const CHANGE_DEBOUNCE_MS = 3_000;
/** How often a foreground app syncs without any other reason. */
const PERIODIC_MS = 5 * 60_000;

export type SyncReason =
  'start' | 'signIn' | 'foreground' | 'change' | 'network' | 'timer' | 'retry' | 'manual';

type Run = {
  ownerId: string;
  dispose: () => void;
  /** Something asked for a cycle while one was running. */
  again: boolean;
  /** A local write happened since the last push. */
  dirty: boolean;
  /** The next cycle pulls as well. */
  pull: boolean;
  running: boolean;
  failures: number;
  timers: Set<ReturnType<typeof setTimeout>>;
  changeTimer: ReturnType<typeof setTimeout> | null;
  stopped: boolean;
};

let current: Run | null = null;

function describeError(error: unknown): string {
  if (error instanceof CloudHttpError)
    return error.status === 401 ? 'unauthorized' : `http${error.status}`;
  if (error instanceof CloudNetworkError) return 'network';
  return error instanceof Error ? error.message.slice(0, 120) : 'unknown';
}

function refreshCounts(run: Run) {
  const counts = replicaCountsQuery(db, run.ownerId).all()[0];
  setCloudStatus({
    pendingUploads: counts?.pendingUpload ?? 0,
    failedUploads: counts?.failed ?? 0,
    pendingDeletes: counts?.pendingDelete ?? 0,
  });
}

function later(run: Run, ms: number, fn: () => void) {
  const timer = setTimeout(() => {
    run.timers.delete(timer);
    if (!run.stopped) fn();
  }, ms);
  run.timers.add(timer);
}

/** Asks for a cycle. `change` waits a few seconds and only pushes; the others start at once. */
export function requestCloudSync(reason: SyncReason = 'manual') {
  const run = current;
  if (!run || run.stopped) return;
  if (reason === 'change') {
    run.dirty = true;
    if (run.changeTimer) clearTimeout(run.changeTimer);
    run.changeTimer = setTimeout(() => {
      run.changeTimer = null;
      void cycle(run);
    }, CHANGE_DEBOUNCE_MS);
    return;
  }
  run.pull = true;
  run.dirty = true;
  void cycle(run);
}

async function cycle(run: Run) {
  if (run.stopped) return;
  if (run.running) {
    run.again = true;
    return;
  }
  run.running = true;
  setCloudStatus({ syncing: true });
  try {
    do {
      run.again = false;
      const pull = run.pull;
      run.pull = false;
      run.dirty = false;
      await oneCycle(run, pull);
    } while (run.again && !run.stopped);
  } finally {
    run.running = false;
    if (!run.stopped) setCloudStatus({ syncing: false });
  }
}

/** The engine was stopped, or the signed-in account is no longer the one this run belongs to. */
function isCancelled(run: Run): boolean {
  return run.stopped || getAccount().user?.userId !== run.ownerId;
}

async function oneCycle(run: Run, pull: boolean) {
  const cancelled = () => isCancelled(run);
  const now = Date.now;
  try {
    const state = await network.getNetworkState();
    if (cancelled()) return;
    setCloudStatus({ offline: !state.connected });
    if (!state.connected) {
      refreshCounts(run);
      return; // the connection coming back is a trigger of its own
    }
    await runSyncPass({ ownerId: run.ownerId, now, pull, isCancelled: cancelled });
    if (cancelled()) return;
    run.failures = 0;
    setCloudStatus({ lastSyncAt: now(), lastError: null });
    refreshCounts(run);

    const queue = await runUploadQueue(run.ownerId, {
      now,
      isCancelled: cancelled,
      between: async () => {
        // Nothing is claimed or pushed for an account that signed out during the upload.
        if (cancelled()) return;
        refreshCounts(run);
        // Edits made during a long upload go out now, not after the whole queue.
        if (run.dirty) {
          run.dirty = false;
          await runSyncPass({ ownerId: run.ownerId, now, pull: false, isCancelled: cancelled });
        }
      },
    });
    if (cancelled()) return;
    refreshCounts(run);
    if (queue.blocked === 'unauthorized') endSession(run);
    else if (queue.retryInMs !== null)
      later(run, queue.retryInMs + 500, () => requestCloudSync('retry'));
  } catch (error) {
    if (cancelled()) return;
    run.failures += 1;
    setCloudStatus({ lastError: describeError(error) });
    refreshCounts(run);
    if (error instanceof CloudHttpError && error.status === 401) endSession(run);
    else later(run, syncBackoffMs(run.failures, Math.random()), () => requestCloudSync('retry'));
  }
}

/**
 * The server does not accept the session (401): sign out and stop. Offline and 5xx errors never
 * get here. `signOut` clears the stored session and flips `useAccount` to signed out.
 */
function endSession(run: Run) {
  void signOut().catch(() => undefined);
  if (current === run) stopCloudEngine();
  setCloudStatus({ lastError: 'unauthorized' });
}

/**
 * Starts the engine for a signed-in account and returns the function that stops it. Normally used
 * through `useCloudSync()`.
 */
export function startCloudEngine(ownerId: string): () => void {
  stopCloudEngine();
  const run: Run = {
    ownerId,
    dispose: () => {},
    again: false,
    dirty: true,
    pull: true,
    running: false,
    failures: 0,
    timers: new Set(),
    changeTimer: null,
    stopped: false,
  };
  current = run;
  clearRetryDelays();
  setCloudStatus({ active: true });

  const changes = addDatabaseChangeListener(({ tableName }) => {
    if (tableName === 'photo_records' || tableName === 'privacy_zones' || tableName === 'blogs')
      requestCloudSync('change');
  });
  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'active') requestCloudSync('foreground');
  });
  // The state the engine last saw, seeded from the device so that the first change after launch
  // (e.g. coming back online) is a change too. An event that arrives before the seed is read
  // counts as one.
  let lastNetwork: string | null = null;
  const networkKey = (state: { connected: boolean; wifi: boolean }) =>
    `${state.connected}/${state.wifi}`;
  const networkSub = network.subscribe((state) => {
    const key = networkKey(state);
    const changed = key !== lastNetwork;
    lastNetwork = key;
    // Waiting for a connection or for Wi-Fi ends here: the cycle looks at the network again.
    if (changed && state.connected) requestCloudSync('network');
  });
  void network.getNetworkState().then((state) => {
    if (lastNetwork === null && !run.stopped) lastNetwork = networkKey(state);
  });
  const settingsSub = useSettings.subscribe((now, before) => {
    // Turning "仅在 Wi-Fi 下上传" off releases waiting uploads; the quality applies to new ones.
    if (now.cloudWifiOnly !== before.cloudWifiOnly) requestCloudSync('change');
  });
  const interval = setInterval(() => {
    if (AppState.currentState === 'active') requestCloudSync('timer');
  }, PERIODIC_MS);

  requestCloudSync('start');

  run.dispose = () => {
    run.stopped = true;
    changes.remove();
    appState.remove();
    networkSub();
    settingsSub();
    clearInterval(interval);
    if (run.changeTimer) clearTimeout(run.changeTimer);
    run.timers.forEach(clearTimeout);
    run.timers.clear();
  };
  return () => {
    if (current === run) stopCloudEngine();
  };
}

/** Stops the running engine, if any, and clears the status. */
export function stopCloudEngine() {
  const run = current;
  if (!run) return;
  current = null;
  run.dispose();
  resetCloudStatus();
}

/**
 * Mount once in the app shell. Runs the engine while the user is signed in and the build has a
 * server; stops it on sign-out, and starts it over (with fresh cursors) for another account.
 */
export function useCloudSync() {
  const status = useAccount((s) => s.status);
  const userId = useAccount((s) => s.user?.userId ?? null);
  useEffect(() => {
    if (!appConfig.features.cloud || status !== 'signedIn' || !userId) return;
    return startCloudEngine(userId);
  }, [status, userId]);
}

/**
 * "重试": photos whose replica upload gave up (`replica_state = failed`) are queued again with a
 * fresh attempt count, and `updated_at` moves so the change is pushed. `changeStorage` cannot do
 * this: the planner sees the same target and leaves a failed photo as it is. Pass the photo ids,
 * or nothing for all failed photos of the account. Returns how many were queued.
 */
export function retryReplica(ids?: readonly string[]): number {
  const userId = getAccount().user?.userId;
  if (!userId) return 0;
  const queued = retryFailedReplicas(db, { ownerId: userId, ids, now: Date.now() });
  if (queued > 0) {
    clearRetryDelays();
    requestCloudSync('retry');
  }
  return queued;
}
