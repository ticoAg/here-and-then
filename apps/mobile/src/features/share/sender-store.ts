import { P2P_JOIN_APPROVAL_TIMEOUT_MS, nextRate, type BenchFile } from '@hereandthen/core';
import { create } from 'zustand';

import type {
  P2pEndReason,
  P2pErrorCode,
  P2pEvent,
  P2pProgress,
  P2pSessionInfo,
} from '@/platform/p2p';

import type { SharePlan } from './candidates';
import { codeOf } from './errors';
import { currentSenderName, transport } from './transport';

// The sender's session (docs/tech-stack.md 7.5, decision 6). It lives here, not in a screen, so
// the transport keeps going while the screen re-renders; leaving /share/session ends it (the
// screen calls `endSender`). Events of the transport are folded into this state; the screens
// only read it.

export type SenderPhase =
  /** Nothing running. */
  | 'idle'
  /** Starting the hotspot / the server. */
  | 'starting'
  | 'waiting'
  /** A join request waits for 允许 / 拒绝. */
  | 'pairing'
  | 'connected'
  | 'transferring'
  | 'done'
  | 'ended'
  | 'error';

export type JoinRequest = {
  requestId: string;
  deviceName: string;
  verificationCode: string;
  /** When it arrived (ms), for the countdown. */
  receivedAt: number;
};

type SenderState = {
  phase: SenderPhase;
  plan: SharePlan | null;
  info: P2pSessionInfo | null;
  request: JoinRequest | null;
  peerName: string | null;
  /** The receiver was connected and has not been heard from for a while. */
  peerLost: boolean;
  progress: P2pProgress | null;
  bytesPerSecond: number;
  /** The error that ended the session (phase `error`). */
  error: P2pErrorCode | null;
  /** A problem that did not end the session (a join request answered too late, a failed file). */
  notice: P2pErrorCode | null;
  endReason: P2pEndReason | null;
  /** When the session started (the server answered), and when the receiver first connected. */
  startedAt: number | null;
  connectedAt: number | null;
  /** Files fully served, in order, for the S6 tool. */
  files: BenchFile[];
  failedFiles: number;
  finishedAt: number | null;
};

const INITIAL: SenderState = {
  phase: 'idle',
  plan: null,
  info: null,
  request: null,
  peerName: null,
  peerLost: false,
  progress: null,
  bytesPerSecond: 0,
  error: null,
  notice: null,
  endReason: null,
  startedAt: null,
  connectedAt: null,
  files: [],
  failedFiles: 0,
  finishedAt: null,
};

export const useSender = create<SenderState>()(() => INITIAL);

const set = useSender.setState;
const get = useSender.getState;

let unsubscribe: (() => void) | null = null;
let approvalTimer: ReturnType<typeof setTimeout> | null = null;
let rate: ReturnType<typeof nextRate> | null = null;
/** Bumped by every start and end, so a late answer of an old session is ignored. */
let generation = 0;

/** A session that still has a server or hotspot running. */
export const senderActive = (phase: SenderPhase) =>
  phase === 'starting' ||
  phase === 'waiting' ||
  phase === 'pairing' ||
  phase === 'connected' ||
  phase === 'transferring' ||
  phase === 'done';

function clearApprovalTimer() {
  if (approvalTimer) clearTimeout(approvalTimer);
  approvalTimer = null;
}

function stopListening() {
  unsubscribe?.();
  unsubscribe = null;
  clearApprovalTimer();
}

function onProgress(progress: P2pProgress) {
  const now = Date.now();
  rate = nextRate(rate, now, progress.bytesDone);
  const { plan, files } = get();
  const known = files.length;
  let added: BenchFile[] = [];
  if (plan && progress.itemsDone > known) {
    const share =
      (progress.bytesDone - files.reduce((n, f) => n + f.bytes, 0)) / (progress.itemsDone - known);
    added = plan.request.items.slice(known, progress.itemsDone).map((item) => ({
      id: item.id,
      at: now,
      bytes: Math.max(0, Math.round(share)),
    }));
  }
  set({
    progress,
    bytesPerSecond: rate.bytesPerSecond,
    failedFiles: progress.itemsFailed,
    files: added.length > 0 ? [...files, ...added] : files,
  });
}

function onEvent(event: P2pEvent, gen: number) {
  if (gen !== generation) return;
  switch (event.type) {
    case 'state': {
      if (event.role !== 'sender') return;
      const phase = ((): SenderPhase | null => {
        switch (event.state) {
          case 'starting':
          case 'waiting':
          case 'pairing':
          case 'connected':
          case 'transferring':
          case 'done':
            return event.state;
          case 'ended':
            return 'ended';
        }
      })();
      // `error` and `ended` are final; a late state never revives a finished session.
      if (phase === null || get().phase === 'error' || get().phase === 'ended') return;
      set({
        phase,
        ...(phase === 'done' && { finishedAt: Date.now() }),
        // The module reports where the session truly stands whenever a join request is over
        // (answered, expired, or moot because a receiver connected), so a state event other than
        // the `pairing` that goes with a request means the request is gone.
        ...(phase !== 'pairing' && { request: null }),
      });
      return;
    }
    case 'joinRequest': {
      clearApprovalTimer();
      const request: JoinRequest = {
        requestId: event.requestId,
        deviceName: event.deviceName,
        verificationCode: event.verificationCode,
        receivedAt: Date.now(),
      };
      // The phase is the module's to set: it moves to `pairing` only from `waiting`, and a request
      // that arrives while files move must not turn the screen around.
      set({ request });
      // The receiver gave up after this long; so does the sender's sheet. The phase is left alone:
      // the module tells it (a state event) when it expires the request on its side.
      approvalTimer = setTimeout(() => {
        if (get().request?.requestId === request.requestId) {
          set({ request: null, notice: 'join_timeout' });
        }
      }, P2P_JOIN_APPROVAL_TIMEOUT_MS);
      return;
    }
    case 'peer': {
      if (event.connected) {
        clearApprovalTimer();
        set((s) => ({
          peerName: event.name,
          peerLost: false,
          request: null,
          connectedAt: s.connectedAt ?? Date.now(),
        }));
      } else {
        set({ peerLost: true });
      }
      return;
    }
    case 'progress':
      if (event.progress.role === 'sender') onProgress(event.progress);
      return;
    case 'error':
      if (event.fatal) {
        set({ phase: 'error', error: event.code, finishedAt: Date.now() });
      } else {
        set({ notice: event.code });
      }
      return;
    case 'ended':
      if (event.role !== 'sender') return;
      stopListening();
      set((s) => ({
        phase: s.phase === 'error' ? 'error' : 'ended',
        endReason: event.reason,
        request: null,
        finishedAt: s.finishedAt ?? Date.now(),
      }));
      return;
    default:
      return;
  }
}

/**
 * Starts a session for a plan: server (hotspot, or the shared Wi-Fi), then the photo list. The
 * state moves through `starting` and `waiting`; failures end in phase `error` with a code.
 */
export async function startSender(plan: SharePlan): Promise<void> {
  await endSender();
  const gen = ++generation;
  const t = transport();
  rate = null;
  set({ ...INITIAL, phase: 'starting', plan });
  unsubscribe = t.onEvent((event) => onEvent(event, gen));
  try {
    const senderName = await currentSenderName();
    const info = await t.startSession({ senderName, mode: 'auto' });
    if (gen !== generation) {
      await t.endSession().catch(() => undefined);
      return;
    }
    set((s) => ({
      info,
      startedAt: Date.now(),
      phase: s.phase === 'starting' ? 'waiting' : s.phase,
    }));
    await t.setManifest(plan.request);
  } catch (error) {
    if (gen !== generation) return;
    stopListening();
    await t.endSession().catch(() => undefined);
    set({ phase: 'error', error: codeOf(error), finishedAt: Date.now() });
  }
}

/** Starts again with the same plan (after an error). */
export function restartSender(): Promise<void> {
  const plan = get().plan;
  return plan ? startSender(plan) : Promise.resolve();
}

/** 允许 / 拒绝 for the pending join request. */
export async function answerJoin(allow: boolean): Promise<void> {
  const request = get().request;
  if (!request) return;
  clearApprovalTimer();
  // The sheet goes; the phase follows what the module reports once it has handled the answer.
  set({ request: null });
  try {
    await transport().approveJoin(request.requestId, allow);
  } catch (error) {
    set({ notice: codeOf(error) });
  }
}

/** 结束会话: stops the server and the hotspot. Safe to call at any time. */
export async function endSender(): Promise<void> {
  const { phase } = get();
  generation++;
  stopListening();
  if (senderActive(phase)) {
    set({ phase: 'ended', endReason: 'ended', request: null, finishedAt: Date.now() });
  }
  await transport()
    .endSession()
    .catch(() => undefined);
}

/** Forgets a finished session (a new share starts from nothing). */
export function resetSender(): void {
  generation++;
  stopListening();
  rate = null;
  set(INITIAL);
}

export function clearSenderNotice(): void {
  set({ notice: null });
}
