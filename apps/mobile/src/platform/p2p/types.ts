// Contract of the P2PTransport capability (docs/tech-stack.md 5 and 7.5): one-off, device to
// device sharing of photos, never through the server. A sender runs a session (a local-only
// hotspot or the shared Wi-Fi, an HTTP server and an encryption key); a receiver joins it with
// the QR or the 8-digit code and pulls the files. The native module `modules/p2p-transfer`
// implements it; `fake.ts` implements it in memory for development without two phones.
//
// The data types are the module's (`modules/p2p-transfer/src/P2pTransfer.types.ts`) and are
// re-exported here so features import them from `@/platform/p2p`. The protocol rules (QR text,
// codes, manifest) are in `@hereandthen/core` (`p2p-protocol.ts`, `p2p-selection.ts`).
//
// Every call rejects with a `P2pError` whose `code` is a `P2pErrorCode`.

import type {
  P2pCapabilities,
  P2pDownloadOptions,
  P2pDownloadSummary,
  P2pEvent,
  P2pJoinResult,
  P2pManifestRequest,
  P2pMode,
  P2pPermissionStatus,
  P2pRole,
  P2pSessionInfo,
  P2pStartSessionOptions,
} from '../../../modules/p2p-transfer';

export type {
  P2pCapabilities,
  P2pDownloadOptions,
  P2pDownloadSummary,
  P2pEndReason,
  P2pErrorCode,
  P2pEvent,
  P2pJoinPhase,
  P2pJoinResult,
  P2pManifestRequest,
  P2pMode,
  P2pPermission,
  P2pPermissionStatus,
  P2pProgress,
  P2pQuality,
  P2pReceivedItem,
  P2pRole,
  P2pSessionInfo,
  P2pSessionState,
  P2pSourceItem,
  P2pStartSessionOptions,
} from '../../../modules/p2p-transfer';

export interface P2PTransport {
  /** False when there is no native module (or it is only the skeleton). Everything else then rejects `unsupported`, except `capabilities`. */
  isSupported(): boolean;
  /** What this phone can do now. All false when unsupported. */
  capabilities(): Promise<P2pCapabilities>;
  /** Whether the phone can start a local-only hotspot (the QR path anywhere). */
  hotspotSupported(): Promise<boolean>;
  /**
   * Runtime permissions for a role on a network path. Ask before `startSession` (the sender: the
   * `hotspot` path, which `auto` tries first) and before `joinWithQr` (the path of the QR's mode);
   * the `lan` path, which is also the session code's, needs none. The camera permission for
   * scanning is expo-camera's.
   */
  permissionStatus(role: P2pRole, path: P2pMode): Promise<P2pPermissionStatus>;
  requestPermissions(role: P2pRole, path: P2pMode): Promise<P2pPermissionStatus>;
  /** `FLAG_SECURE` on the app's window while the QR code is on screen (no screenshot or recording of the key). */
  setScreenSecure(secure: boolean): Promise<void>;

  // Sender
  /** Starts a session and resolves with what to show: the QR text, the code, the mode. One at a time. */
  startSession(options: P2pStartSessionOptions): Promise<P2pSessionInfo>;
  /** Sets the photos on offer (see the module contract for when it may be called again). */
  setManifest(request: P2pManifestRequest): Promise<void>;
  /** Answers a `joinRequest` event. */
  approveJoin(requestId: string, allow: boolean): Promise<void>;
  /** Ends the session, stops the hotspot, forgets the key. Safe to call when nothing runs. */
  endSession(): Promise<void>;

  // Receiver
  /** Joins from the QR text a scanner returned. */
  joinWithQr(payload: string): Promise<P2pJoinResult>;
  /** Joins with the 8-digit code (spaces and dashes are fine); the sender must approve. */
  joinWithCode(code: string): Promise<P2pJoinResult>;
  /** Pulls the files into `destDir` (a `file://` directory URI). Resolves when all are stored or given up on. */
  download(destDir: string, options?: P2pDownloadOptions): Promise<P2pDownloadSummary>;
  /** Stops a join or a download on the receiver. */
  cancel(): Promise<void>;
  /**
   * Copies a received file into the system photo library (the receiver's explicit action). The
   * copy then becomes an ordinary library photo; the app's own copy is unchanged.
   */
  saveToLibrary(uri: string, displayName: string, mime: string): Promise<{ uri: string }>;

  /** Subscribes to the event stream of either role. Returns the unsubscribe function. */
  onEvent(listener: (event: P2pEvent) => void): () => void;
}
