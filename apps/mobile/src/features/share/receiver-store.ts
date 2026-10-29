import { nextRate, receivedDir, type BenchFile } from '@hereandthen/core';
import { receivedPhotosOfSessionQuery } from '@hereandthen/db';
import { create } from 'zustand';

import { db } from '@/db';
import { mediaFiles } from '@/platform/media-files';
import type {
  P2pErrorCode,
  P2pEvent,
  P2pJoinPhase,
  P2pJoinResult,
  P2pProgress,
} from '@/platform/p2p';

import { codeOf, sessionGone } from './errors';
import { cleanupReceivedSession, storeReceivedItem, storedItemIds } from './received-repo';
import { transport } from './transport';

// The receiver's side (docs/tech-stack.md 7.5): join a session with the QR text or the 8-digit
// code, then pull the files. Every stored file is recorded in `received_photos` as its event
// arrives, so a download that is cut short keeps what it got and the next one skips it.

export type ReceiverPhase =
  | 'idle'
  /** Connecting: Wi-Fi, discovery, pairing, waiting for the sender's approval. */
  | 'joining'
  | 'joined'
  | 'downloading'
  /** Every file is stored. */
  | 'done'
  /** The download ended and some files were given up on. */
  | 'partial'
  /** Cancelled by the user. What arrived stays. */
  | 'cancelled'
  /** The sender ended the session, or it expired. */
  | 'senderEnded'
  | 'failed';

export type JoinTarget = { kind: 'qr'; payload: string } | { kind: 'code'; code: string };

type ReceiverState = {
  phase: ReceiverPhase;
  joinPhase: P2pJoinPhase | null;
  /** The 6 digits to compare with the sender's screen (code path). */
  verificationCode: string | null;
  /**
   * The code path joined, and nothing is downloaded until the receiver has said that the digits
   * match the sender's screen (`confirmVerification`): the sender's approval alone does not show
   * that the key came from the sender. QR joins have nothing to compare (the key was scanned).
   */
  awaitingConfirm: boolean;
  join: P2pJoinResult | null;
  target: JoinTarget | null;
  progress: P2pProgress | null;
  bytesPerSecond: number;
  /** Files the module gave up on in this download, with the last error. */
  failed: { id: string; code: P2pErrorCode }[];
  error: P2pErrorCode | null;
  /** Photos of this session now kept in the app (earlier runs included). */
  stored: number;
  startedAt: number | null;
  finishedAt: number | null;
  /** Files stored in this run, for the S6 tool. */
  files: BenchFile[];
};

const INITIAL: ReceiverState = {
  phase: 'idle',
  joinPhase: null,
  verificationCode: null,
  awaitingConfirm: false,
  join: null,
  target: null,
  progress: null,
  bytesPerSecond: 0,
  failed: [],
  error: null,
  stored: 0,
  startedAt: null,
  finishedAt: null,
  files: [],
};

export const useReceiver = create<ReceiverState>()(() => INITIAL);

const set = useReceiver.setState;
const get = useReceiver.getState;

let unsubscribe: (() => void) | null = null;
let rate: ReturnType<typeof nextRate> | null = null;
let generation = 0;
/**
 * The code of the last fatal `error` event of this session. A fatal error (the sender's hotspot
 * went away) ends the session by cancelling whatever runs, and what a cancelled call rejects with
 * says `cancelled`: the cause is what the screen should show.
 */
let fatalCode: P2pErrorCode | null = null;

const causeOf = (code: P2pErrorCode): P2pErrorCode =>
  code === 'cancelled' && fatalCode !== null ? fatalCode : code;

/** A join or a download is running: leaving the screen needs a cancel. */
export const receiverBusy = (phase: ReceiverPhase) =>
  phase === 'joining' || phase === 'downloading';

function listen(gen: number) {
  unsubscribe?.();
  unsubscribe = transport().onEvent((event) => onEvent(event, gen));
}

function stopListening() {
  unsubscribe?.();
  unsubscribe = null;
}

function countStored(sessionId: string): number {
  return receivedPhotosOfSessionQuery(db, sessionId).all().length;
}

function onEvent(event: P2pEvent, gen: number) {
  if (gen !== generation) return;
  switch (event.type) {
    case 'joinPhase':
      set((s) => ({
        joinPhase: event.phase,
        verificationCode: event.verificationCode ?? s.verificationCode,
      }));
      return;
    case 'progress': {
      if (event.progress.role !== 'receiver') return;
      const now = Date.now();
      rate = nextRate(rate, now, event.progress.bytesDone);
      set({ progress: event.progress, bytesPerSecond: rate.bytesPerSecond });
      return;
    }
    case 'error':
      if (event.fatal) fatalCode = event.code;
      return;
    case 'fileReceived': {
      const { join } = get();
      if (!join) return;
      const now = Date.now();
      const ok = storeReceivedItem({ join, item: event.item, name: event.name, now });
      if (ok) {
        set((s) => ({
          files: [...s.files, { id: event.item.id, at: now, bytes: event.item.bytes }],
        }));
      } else {
        set((s) => ({ failed: [...s.failed, { id: event.item.id, code: 'invalid_payload' }] }));
      }
      return;
    }
    case 'fileFailed':
      set((s) =>
        s.failed.some((f) => f.id === event.itemId)
          ? s
          : { failed: [...s.failed, { id: event.itemId, code: event.code }] },
      );
      return;
    default:
      return;
  }
}

/**
 * Joins a session. Resolves with the result, or with the error code when it failed or was
 * cancelled (the state says which). The verification code of the code path appears in the
 * state while the sender decides.
 */
export async function joinShare(
  target: JoinTarget,
): Promise<{ ok: true; join: P2pJoinResult } | { ok: false; code: P2pErrorCode }> {
  if (receiverBusy(get().phase)) return { ok: false, code: 'busy' };
  const gen = ++generation;
  rate = null;
  fatalCode = null;
  set({ ...INITIAL, phase: 'joining', target });
  listen(gen);
  const t = transport();
  try {
    const join =
      target.kind === 'qr' ? await t.joinWithQr(target.payload) : await t.joinWithCode(target.code);
    if (gen !== generation) return { ok: false, code: 'cancelled' };
    set((s) => ({
      phase: 'joined',
      join,
      joinPhase: null,
      // Kept for the code path: the receiver compares it before anything is downloaded.
      awaitingConfirm: target.kind === 'code',
      verificationCode: target.kind === 'code' ? s.verificationCode : null,
    }));
    return { ok: true, join };
  } catch (error) {
    const code = causeOf(codeOf(error));
    if (gen === generation) {
      stopListening();
      set({ phase: code === 'cancelled' ? 'cancelled' : 'failed', error: code, joinPhase: null });
    }
    return { ok: false, code };
  }
}

/** Pulls the files of the joined session. Skips what is already stored, so it also resumes. */
export async function downloadShare(): Promise<void> {
  const { join } = get();
  if (!join || get().phase === 'downloading' || get().awaitingConfirm) return;
  const gen = generation;
  const sessionId = join.sessionId;
  mediaFiles.ensureDir(receivedDir(sessionId));
  rate = null;
  set({
    phase: 'downloading',
    error: null,
    failed: [],
    files: [],
    progress: null,
    bytesPerSecond: 0,
    startedAt: Date.now(),
    finishedAt: null,
  });
  listen(gen);
  try {
    const summary = await transport().download(mediaFiles.uriOf(receivedDir(sessionId)), {
      skipItemIds: storedItemIds(sessionId),
    });
    if (gen !== generation) return;
    const failed =
      summary.failed.length > 0 ? summary.failed.map((f) => ({ id: f.id, code: f.code })) : [];
    set({
      phase: failed.length > 0 ? 'partial' : 'done',
      failed,
      stored: countStored(sessionId),
      finishedAt: Date.now(),
    });
  } catch (error) {
    // The module's call has settled (and its `fileReceived` events came before it, in order): what it left
    // behind that no row points to goes, `.part` files first of all.
    cleanupReceivedSession(sessionId);
    if (gen !== generation) return;
    const code = causeOf(codeOf(error));
    set({
      phase: code === 'cancelled' ? 'cancelled' : sessionGone(code) ? 'senderEnded' : 'failed',
      error: code,
      stored: countStored(sessionId),
      finishedAt: Date.now(),
    });
  } finally {
    if (gen === generation) stopListening();
  }
}

/** 校验码一致: the receiver compared the digits with the sender's screen; the download starts. */
export async function confirmVerification(): Promise<void> {
  if (!get().awaitingConfirm) return;
  set({ awaitingConfirm: false, verificationCode: null });
  await downloadShare();
}

/** 不一致: somebody else may be in the middle. Leave the session; nothing was downloaded. */
export async function rejectVerification(): Promise<void> {
  set({ awaitingConfirm: false, verificationCode: null });
  await cancelReceiver();
}

/**
 * Try again after a failure, a partial result or a cancel. Files already stored are skipped. If
 * the module no longer holds the join (cancelled, or the connection was dropped) a QR join is
 * repeated first; a code join needs the sender's approval again, so the caller goes back to the
 * join screen for that (`false`).
 */
export async function retryDownload(): Promise<boolean> {
  const { join, target } = get();
  if (!join) return false;
  const first = await tryDownload();
  if (first !== 'rejoin') return true;
  if (target?.kind !== 'qr') return false;
  const joined = await joinShare(target);
  if (!joined.ok) return true;
  await downloadShare();
  return true;
}

/** Runs a download and reports whether it failed because the module forgot the join. */
async function tryDownload(): Promise<'ok' | 'rejoin'> {
  await downloadShare();
  const { phase, error } = get();
  return phase === 'senderEnded' || (phase === 'failed' && error === 'session_ended')
    ? 'rejoin'
    : 'ok';
}

/** Stops a join or a download. What was stored stays. */
export async function cancelReceiver(): Promise<void> {
  const { phase } = get();
  await transport()
    .cancel()
    .catch(() => undefined);
  if (receiverBusy(phase) || phase === 'joined') {
    // The pending promise settles with `cancelled`; make sure the state does not wait for it.
    set((s) => ({
      phase: 'cancelled',
      error: 'cancelled',
      joinPhase: null,
      awaitingConfirm: false,
      stored: s.join ? countStored(s.join.sessionId) : s.stored,
    }));
    stopListening();
  }
}

export function resetReceiver(): void {
  generation++;
  fatalCode = null;
  stopListening();
  rate = null;
  set(INITIAL);
}
