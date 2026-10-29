import {
  decodeQrPayload,
  encodeQrPayload,
  generateSessionCode,
  generateSessionId,
  generateSessionKey,
  bytesToBase64Url,
  bytesToHex,
  normalizeSessionCode,
  receivedFileName,
  sha256,
  verificationCode,
  type P2pManifestItem,
} from '@hereandthen/core';
import { getRandomValues } from 'expo-crypto';
import { Directory, File } from 'expo-file-system';

import { P2pError } from './errors';
import type {
  P2PTransport,
  P2pCapabilities,
  P2pDownloadSummary,
  P2pEvent,
  P2pJoinResult,
  P2pManifestRequest,
  P2pMode,
  P2pProgress,
  P2pQuality,
  P2pSessionInfo,
  P2pSessionState,
} from './types';

// An in-memory P2PTransport (docs/tech-stack.md 7.5) so the share screens can be developed and
// shown without two phones. It sends the same events in the same order as the native module will,
// with delays that stand in for the hotspot, the handshake and the transfer.
//
// Sender: `startSession` resolves with a valid QR text and code; after `joinDelayMs` a virtual
// receiver joins ("Demo Receiver") through the QR (hotspot mode) or the code (LAN mode: you get a
// `joinRequest` to answer with `approveJoin`), then takes the photos you set with `setManifest`.
// Receiver: `joinWithQr` / `joinWithCode` accept any valid input and find "Demo Sender";
// `download` writes small generated images (BMP, 120 x 80) into `destDir`.
//
// Failure triggers, to see the error states: the code 00000000 finds nobody (`peer_not_found`),
// 11111111 is denied (`join_denied`), 22222222 is not answered (`join_timeout`); a QR whose SSID
// contains "DENY" makes the user decline the Wi-Fi dialog (`wifi_join_denied`).
//
// Like the native module, a receiver's session ends with its `download` (it succeeded, failed or was
// cancelled): to try again the receiver joins again, and a photo it gave up on is offered afresh.

export type FakeP2POptions = {
  /** Multiplies every delay: 0.1 is ten times faster, 0 is as fast as timers go. Default 1. */
  speed?: number;
  /** Photos the demo sender offers to a receiver. Default 12. */
  receiveItems?: number;
  /** Milliseconds (before `speed`) until the virtual receiver joins a sender session. Default 3000. */
  joinDelayMs?: number;
  /** Overrides for what `capabilities()` reports, e.g. `{ hotspot: false }` to see the fallback. */
  capabilities?: Partial<P2pCapabilities>;
  /**
   * Ids of demo photos (`demo1`, `demo2`, ...) that fail the first time they are downloaded
   * (`hash_mismatch`) and arrive the next time, to see the partial state and the retry.
   */
  failFirstAttempt?: string[];
};

const DEMO_CAPABILITIES: P2pCapabilities = {
  apiLevel: 34,
  hotspot: true,
  lan: true,
  wifiEnabled: true,
  wifiConnected: true,
  locationEnabled: true,
  deviceName: 'Fake Phone',
};

// P-256 keys of the demo (private scalars 0x07.. and 0x09..), only to show a real verification code.
const DEMO_SENDER_KEY =
  'BB4YUy_UdUwC8wQdnHXOszuD_9gax85P6ILMscmLxYlupGwxHE4v9A3ZajZT5uRURdMt_khuztdcepDGoYiBwKM';
const DEMO_RECEIVER_KEY =
  'BHE1-k_ZOgnc6Yu_aBtL_PUOfA1jVOYq-wv_KjQpYXhl7UwfAt25Aj7lalV-UV1qncZsEfIglg3llDNN9Yh3ZyQ';

const IMAGE_W = 120;
const IMAGE_H = 80;

/** A 24-bit BMP with a diagonal gradient between two colours. */
function makeBmp(width: number, height: number, from: number[], to: number[]): Uint8Array {
  const rowBytes = width * 3; // 3 * width is a multiple of 4 for the sizes used here
  const size = 54 + rowBytes * height;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  view.setUint32(2, size, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, rowBytes * height, true);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = (x / width + (height - 1 - y) / height) / 2;
      const o = 54 + y * rowBytes + x * 3;
      out[o] = Math.round(from[2]! + (to[2]! - from[2]!) * t);
      out[o + 1] = Math.round(from[1]! + (to[1]! - from[1]!) * t);
      out[o + 2] = Math.round(from[0]! + (to[0]! - from[0]!) * t);
    }
  }
  return out;
}

function hslToRgb(h: number, s: number, l: number): number[] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

function demoImage(index: number) {
  const hue = (index * 47) % 360;
  const bytes = makeBmp(
    IMAGE_W,
    IMAGE_H,
    hslToRgb(hue, 0.7, 0.35),
    hslToRgb((hue + 40) % 360, 0.8, 0.7),
  );
  const nonce = new Uint8Array(12);
  getRandomValues(nonce);
  const item: P2pManifestItem = {
    id: `demo${index + 1}`,
    name: `IMG_${String(1000 + index)}.bmp`,
    bytes: bytes.length,
    mime: 'image/bmp',
    width: IMAGE_W,
    height: IMAGE_H,
    takenAt: Date.UTC(2026, 9, 20, 1, 0) + index * 10 * 60_000,
    offsetMin: 540,
    lat: 35.6586 + Math.sin(index) * 0.004,
    lng: 139.7454 + Math.cos(index) * 0.004,
    heading: (index * 30) % 360,
    sha256: bytesToHex(sha256(bytes)),
    nonce: bytesToBase64Url(nonce),
  };
  return { item, bytes };
}

export function createFakeP2PTransport(options: FakeP2POptions = {}): P2PTransport {
  const speed = options.speed ?? 1;
  const receiveItems = options.receiveItems ?? 12;
  const joinDelayMs = options.joinDelayMs ?? 3000;
  const caps: P2pCapabilities = { ...DEMO_CAPABILITIES, ...options.capabilities };
  const failFirst = new Set(options.failFirstAttempt ?? []);

  const listeners = new Set<(event: P2pEvent) => void>();
  const emit = (event: P2pEvent) => {
    for (const listener of [...listeners]) listener(event);
  };

  // One clock per role, so ending a sender session does not stop a receiver's download.
  // `cancelAll` rejects every pending `wait` with `cancelled` and drops the scheduled callbacks.
  const createClock = () => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const waiters = new Set<() => void>();
    return {
      wait: (ms: number) =>
        new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            timers.delete(timer);
            waiters.delete(abort);
            resolve();
          }, ms * speed);
          const abort = () => reject(new P2pError('cancelled'));
          timers.add(timer);
          waiters.add(abort);
        }),
      /** Runs `run` after `ms`; `scaled` false ignores `speed` (the idle timeout). */
      later: (ms: number, run: () => void, scaled = true) => {
        const timer = setTimeout(
          () => {
            timers.delete(timer);
            run();
          },
          scaled ? ms * speed : ms,
        );
        timers.add(timer);
      },
      cancelAll: () => {
        for (const timer of timers) clearTimeout(timer);
        timers.clear();
        const pending = [...waiters];
        waiters.clear();
        for (const abort of pending) abort();
      },
    };
  };
  const senderClock = createClock();
  const receiverClock = createClock();
  const random = (bytes: Uint8Array) => getRandomValues(bytes);

  // ---- sender ----------------------------------------------------------------------------------
  type Sender = {
    info: P2pSessionInfo;
    manifest: P2pManifestRequest | null;
    peer: boolean;
    transferring: boolean;
    pendingRequest: string | null;
    ended: boolean;
  };
  let sender: Sender | null = null;

  const senderState = (state: P2pSessionState) => emit({ type: 'state', role: 'sender', state });

  function connectPeer(s: Sender) {
    s.peer = true;
    emit({ type: 'peer', connected: true, name: 'Demo Receiver' });
    senderState('connected');
    if (s.manifest) startTransfer(s);
  }

  // A transfer that is cut short by the end of the session is not an error.
  function startTransfer(s: Sender) {
    transfer(s).catch(() => undefined);
  }

  async function transfer(s: Sender) {
    const manifest = s.manifest;
    if (!manifest || s.transferring) return;
    s.transferring = true;
    senderState('transferring');
    const perItem = 3_000_000; // plain bytes the progress bar pretends to move
    const bytesTotal = perItem * manifest.items.length;
    const progress = (done: number, bytes: number): P2pProgress => ({
      role: 'sender',
      itemsTotal: manifest.items.length,
      itemsDone: done,
      itemsFailed: 0,
      bytesDone: done * perItem + bytes,
      bytesTotal,
      current:
        done < manifest.items.length
          ? { id: manifest.items[done]!.id, bytesDone: bytes, bytes: perItem }
          : null,
    });
    for (let i = 0; i < manifest.items.length; i++) {
      for (const part of [0, 0.5]) {
        if (s.ended) return;
        emit({ type: 'progress', progress: progress(i, perItem * part) });
        await senderClock.wait(manifest.quality === 'original' ? 250 : 120);
      }
    }
    if (s.ended) return;
    emit({ type: 'progress', progress: progress(manifest.items.length, 0) });
    senderState('done');
  }

  function virtualReceiverJoins(s: Sender) {
    if (s.info.mode === 'hotspot') {
      connectPeer(s);
      return;
    }
    // LAN: the receiver typed the code, so the sender is asked.
    const requestId = `req${Date.now()}`;
    s.pendingRequest = requestId;
    senderState('pairing');
    emit({
      type: 'joinRequest',
      requestId,
      deviceName: 'Demo Receiver',
      verificationCode: verificationCode(s.info.sessionId, DEMO_SENDER_KEY, DEMO_RECEIVER_KEY),
    });
  }

  function endSender(reason: 'ended' | 'idle') {
    const s = sender;
    if (!s || s.ended) return;
    s.ended = true;
    sender = null;
    senderClock.cancelAll();
    senderState('ended');
    emit({ type: 'ended', role: 'sender', reason });
  }

  // ---- receiver --------------------------------------------------------------------------------
  type Receiver = { join: P2pJoinResult };
  let receiver: Receiver | null = null;
  let receiverBusy = false;
  let downloading = false;

  const receiverState = (state: P2pSessionState) =>
    emit({ type: 'state', role: 'receiver', state });

  async function finishJoin(mode: P2pMode, sessionId: string): Promise<P2pJoinResult> {
    emit({ type: 'joinPhase', phase: 'joining' });
    await receiverClock.wait(400);
    const join: P2pJoinResult = {
      sessionId,
      mode,
      senderName: 'Demo Sender',
      quality: 'long2048' satisfies P2pQuality,
      metadata: true,
      total: receiveItems,
    };
    receiver = { join };
    receiverState('connected');
    return join;
  }

  async function guardJoin<T>(run: () => Promise<T>): Promise<T> {
    if (receiverBusy) throw new P2pError('busy');
    receiverBusy = true;
    receiverState('starting');
    try {
      return await run();
    } catch (error) {
      // Before the promise rejects: the state moves on, and the screen can read the reason.
      receiverState('ended');
      emit({
        type: 'ended',
        role: 'receiver',
        reason: error instanceof P2pError && error.code === 'cancelled' ? 'cancelled' : 'error',
      });
      throw error;
    } finally {
      receiverBusy = false;
    }
  }

  // ---- the capability -----------------------------------------------------------------------------
  return {
    isSupported: () => true,
    capabilities: async () => caps,
    hotspotSupported: async () => caps.hotspot,
    permissionStatus: async () => ({ granted: true, missing: [], canAskAgain: true }),
    requestPermissions: async () => ({ granted: true, missing: [], canAskAgain: true }),
    setScreenSecure: async () => undefined,

    async startSession(opts) {
      if (sender) throw new P2pError('busy');
      let mode: P2pMode;
      let fallbackReason: P2pSessionInfo['fallbackReason'];
      if (opts.mode === 'hotspot' || (opts.mode === 'auto' && caps.hotspot)) {
        if (!caps.hotspot) throw new P2pError('hotspot_unavailable');
        mode = 'hotspot';
      } else {
        if (opts.mode === 'auto') fallbackReason = 'hotspot_unavailable';
        if (!caps.wifiConnected) throw new P2pError('lan_unavailable');
        mode = 'lan';
      }
      const placeholder: Sender = {
        info: null as unknown as P2pSessionInfo,
        manifest: null,
        peer: false,
        transferring: false,
        pendingRequest: null,
        ended: false,
      };
      sender = placeholder;
      senderState('starting');
      await senderClock.wait(600);
      if (placeholder.ended || sender !== placeholder) throw new P2pError('cancelled');

      const sessionId = generateSessionId(random);
      const host = mode === 'hotspot' ? '192.168.43.1' : '192.168.1.23';
      const ssid = mode === 'hotspot' ? 'AndroidShare_4827' : undefined;
      const passphrase = mode === 'hotspot' ? 'fake-pass-1935' : undefined;
      const qrPayload = encodeQrPayload({
        version: 1,
        sessionId,
        key: generateSessionKey(random),
        mode,
        host,
        port: 8421,
        ...(ssid && passphrase && { ssid, passphrase }),
      });
      const info: P2pSessionInfo = {
        sessionId,
        mode,
        qrPayload,
        code: generateSessionCode(random),
        codeUsable: mode === 'lan',
        host,
        port: 8421,
        ...(ssid && passphrase && { ssid, passphrase }),
        ...(fallbackReason && { fallbackReason }),
        idleDeadline: Date.now() + 30 * 60_000,
      };
      placeholder.info = info;
      senderState('waiting');
      senderClock.later(joinDelayMs, () => virtualReceiverJoins(placeholder));
      senderClock.later(30 * 60_000, () => endSender('idle'), false);
      return info;
    },

    async setManifest(request: P2pManifestRequest) {
      const s = sender;
      if (!s) throw new P2pError('session_ended');
      if (s.transferring) throw new P2pError('busy');
      s.manifest = request;
      if (s.peer) startTransfer(s);
    },

    async approveJoin(requestId, allow) {
      const s = sender;
      if (!s) throw new P2pError('session_ended');
      if (s.pendingRequest !== requestId) throw new P2pError('not_found');
      s.pendingRequest = null;
      if (allow) connectPeer(s);
      else senderState('waiting');
    },

    async endSession() {
      endSender('ended');
    },

    async joinWithQr(payload) {
      const decoded = decodeQrPayload(payload);
      if (!decoded.ok) {
        throw new P2pError(
          decoded.reason === 'unsupported_version' ? 'version_unsupported' : 'invalid_payload',
        );
      }
      const qr = decoded.payload;
      return guardJoin(async () => {
        if (qr.mode === 'hotspot') {
          emit({ type: 'joinPhase', phase: 'connectingWifi' });
          await receiverClock.wait(900);
          if (qr.ssid?.includes('DENY')) throw new P2pError('wifi_join_denied');
        }
        return finishJoin(qr.mode, qr.sessionId);
      });
    },

    async joinWithCode(code) {
      const normalized = normalizeSessionCode(code);
      if (normalized === null) throw new P2pError('invalid_payload');
      return guardJoin(async () => {
        emit({ type: 'joinPhase', phase: 'discovering' });
        await receiverClock.wait(800);
        if (normalized === '00000000') throw new P2pError('peer_not_found');
        const sessionId = generateSessionId(random);
        const sas = verificationCode(sessionId, DEMO_SENDER_KEY, DEMO_RECEIVER_KEY);
        emit({ type: 'joinPhase', phase: 'pairing', verificationCode: sas });
        await receiverClock.wait(500);
        receiverState('pairing');
        emit({ type: 'joinPhase', phase: 'awaitingApproval', verificationCode: sas });
        await receiverClock.wait(1800);
        if (normalized === '11111111') throw new P2pError('join_denied');
        if (normalized === '22222222') throw new P2pError('join_timeout');
        return finishJoin('lan', sessionId);
      });
    },

    async download(destDir, opts = {}) {
      const r = receiver;
      if (!r) throw new P2pError('session_ended', 'Join a session first.');
      if (downloading) throw new P2pError('busy');
      downloading = true;
      try {
        const skip = new Set(opts.skipItemIds ?? []);
        const dir = new Directory(destDir);
        dir.create({ intermediates: true, idempotent: true });
        receiverState('transferring');

        // Progress counts the whole session: files stored by an earlier download count as done.
        const all = Array.from({ length: receiveItems }, (_, i) => demoImage(i));
        const skipped = all.filter(({ item }) => skip.has(item.id));
        const todo = all.filter(({ item }) => !skip.has(item.id));
        const summary: P2pDownloadSummary = { received: 0, failed: [], bytes: 0 };
        const skippedBytes = skipped.reduce((n, { item }) => n + item.bytes, 0);
        const progress = (current: P2pProgress['current'], partial = 0): P2pProgress => ({
          role: 'receiver',
          itemsTotal: all.length,
          itemsDone: skipped.length + summary.received,
          itemsFailed: summary.failed.length,
          bytesDone: skippedBytes + summary.bytes + partial,
          bytesTotal: all.reduce((n, { item }) => n + item.bytes, 0),
          current,
        });
        for (const { item, bytes } of todo) {
          for (const part of [0, 0.5]) {
            const done = Math.floor(bytes.length * part);
            emit({
              type: 'progress',
              progress: progress({ id: item.id, bytesDone: done, bytes: bytes.length }, done),
            });
            await receiverClock.wait(150);
          }
          if (failFirst.delete(item.id)) {
            summary.failed.push({ id: item.id, code: 'hash_mismatch' });
            emit({ type: 'fileFailed', itemId: item.id, code: 'hash_mismatch' });
            continue;
          }
          const name = receivedFileName(item);
          const file = new File(dir, name);
          file.create({ overwrite: true, intermediates: true });
          file.writeSync(bytes);
          summary.received += 1;
          summary.bytes += bytes.length;
          emit({ type: 'fileReceived', item, uri: file.uri, name });
        }
        emit({ type: 'progress', progress: progress(null) });
        receiverState('done');
        emit({ type: 'ended', role: 'receiver', reason: 'completed' });
        return summary;
      } catch (error) {
        receiverState('ended');
        emit({
          type: 'ended',
          role: 'receiver',
          reason: error instanceof P2pError && error.code === 'cancelled' ? 'cancelled' : 'error',
        });
        throw error;
      } finally {
        downloading = false;
        // The native module forgets the session when a download ends, whatever way it ended.
        if (receiver === r) receiver = null;
      }
    },

    async cancel() {
      const r = receiver;
      receiver = null;
      // A join or download in flight rejects `cancelled` (and emits `ended` itself); a receiver
      // that is only connected is ended here.
      const inFlight = receiverBusy || downloading;
      receiverClock.cancelAll();
      if (r && !inFlight) {
        receiverState('ended');
        emit({ type: 'ended', role: 'receiver', reason: 'cancelled' });
      }
    },

    // The fake has no library: the copy "is" the file it was given.
    saveToLibrary: async (uri) => ({ uri }),

    onEvent(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
