import {
  P2P_MAX_ITEMS,
  decodeQrPayload,
  isP2pItemId,
  normalizeSessionCode,
  sanitizeP2pName,
} from '@hereandthen/core';

import { nativeP2pTransfer } from '../../../modules/p2p-transfer';
import type { P2pCapabilities, P2pPermissionStatus } from '../../../modules/p2p-transfer';
import { P2pError, toP2pError } from './errors';
import type { P2PTransport } from './types';

// Adapter over the local Expo module `modules/p2p-transfer` (docs/tech-stack.md 7.5). It checks
// what it can before crossing into native code (so the same bad input fails the same way in the
// fake) and turns every rejection into a `P2pError`.

const NO_CAPABILITIES: P2pCapabilities = {
  apiLevel: 0,
  hotspot: false,
  lan: false,
  wifiEnabled: false,
  wifiConnected: false,
  locationEnabled: false,
  deviceName: null,
};

const NO_PERMISSION: P2pPermissionStatus = { granted: false, missing: [], canAskAgain: false };

/** The module when it is linked and implemented; otherwise null (the skeleton returns false). */
function implemented() {
  return nativeP2pTransfer != null && nativeP2pTransfer.isImplemented() ? nativeP2pTransfer : null;
}

function requireNative() {
  const native = implemented();
  if (!native) throw new P2pError('unsupported', 'P2P transfer is not available in this build.');
  return native;
}

async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw toP2pError(error);
  }
}

async function capabilities(): Promise<P2pCapabilities> {
  const native = implemented();
  return native ? call(() => native.getCapabilities()) : NO_CAPABILITIES;
}

export const p2pAdapter: P2PTransport = {
  isSupported: () => implemented() != null,

  capabilities,

  async hotspotSupported() {
    return (await capabilities()).hotspot;
  },

  async permissionStatus(role, path) {
    const native = implemented();
    return native ? call(() => native.getPermissionStatus(role, path)) : NO_PERMISSION;
  },

  requestPermissions: (role, path) => call(() => requireNative().requestPermissions(role, path)),

  async setScreenSecure(secure) {
    const native = implemented();
    if (native) await call(() => native.setScreenSecure(secure));
  },

  startSession(options) {
    return call(async () => {
      const native = requireNative();
      const session = await native.startSession({
        ...options,
        senderName: sanitizeP2pName(options.senderName) || 'Phone',
      });
      // The QR text is built natively; never hand the screen one it could not scan back.
      const decoded = decodeQrPayload(session.qrPayload);
      if (!decoded.ok || decoded.payload.sessionId !== session.sessionId) {
        await native.endSession().catch(() => undefined);
        throw new P2pError('internal', 'The module produced an invalid QR payload.');
      }
      return session;
    });
  },

  setManifest(request) {
    return call(async () => {
      const native = requireNative();
      if (request.items.length > P2P_MAX_ITEMS) throw new P2pError('too_many_items');
      const ids = new Set<string>();
      for (const item of request.items) {
        if (!isP2pItemId(item.id) || ids.has(item.id)) throw new P2pError('invalid_payload');
        ids.add(item.id);
      }
      await native.setManifest(request);
    });
  },

  approveJoin: (requestId, allow) => call(() => requireNative().approveJoin(requestId, allow)),

  async endSession() {
    const native = implemented();
    if (native) await call(() => native.endSession());
  },

  joinWithQr(payload) {
    return call(async () => {
      const native = requireNative();
      const decoded = decodeQrPayload(payload);
      if (!decoded.ok) {
        throw new P2pError(
          decoded.reason === 'unsupported_version' ? 'version_unsupported' : 'invalid_payload',
        );
      }
      return native.joinWithQr(payload.trim());
    });
  },

  joinWithCode(code) {
    return call(async () => {
      const native = requireNative();
      const normalized = normalizeSessionCode(code);
      if (normalized === null) throw new P2pError('invalid_payload');
      return native.joinWithCode(normalized);
    });
  },

  download: (destDir, options = {}) =>
    call(() => requireNative().download(destDir, { skipItemIds: options.skipItemIds ?? [] })),

  async cancel() {
    const native = implemented();
    if (native) await call(() => native.cancel());
  },

  saveToLibrary: (uri, displayName, mime) =>
    call(() => requireNative().saveToLibrary(uri, displayName, mime)),

  onEvent(listener) {
    const native = implemented();
    if (!native) return () => {};
    const subscription = native.addListener('onEvent', (event) => {
      try {
        listener(event);
      } catch {
        // A faulty listener must not stop the others or the module.
      }
    });
    return () => subscription.remove();
  },
};
