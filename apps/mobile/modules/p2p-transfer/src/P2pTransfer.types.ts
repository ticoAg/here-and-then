/**
 * Platform contract of the `p2p-transfer` module (docs/tech-stack.md 5 and 7.5): what the Kotlin
 * implementation in ../android must provide and a future Swift one must match. Features never
 * use it directly: they go through the `P2PTransport` capability in `src/platform/p2p`, whose
 * adapter wraps this module.
 *
 * The protocol (QR format, session code, pairing handshake, HTTP endpoints, framing, keys,
 * errors, limits) is specified in docs/tech-stack.md 7.5 and implemented as pure functions in
 * `packages/core/src/p2p-protocol.ts`; the module's unit tests must agree with its test
 * vectors. This file only says how JavaScript talks to the module.
 *
 * Errors: every rejection carries `code` = `ERR_P2P_<UPPER_SNAKE>` of a `P2pErrorCode`
 * (`peer_not_found` is `ERR_P2P_PEER_NOT_FOUND`); `p2pErrorCodeOf` in @hereandthen/core reads it.
 * The one exception to "reject" is progress after a session started: failures that end a
 * session arrive as an `error` event with `fatal: true` followed by an `ended` event.
 */

/** Same union as `P2pErrorCode` in @hereandthen/core (kept here so the module stays standalone). */
export type P2pErrorCode =
  | 'unsupported'
  | 'not_implemented'
  | 'permission_denied'
  | 'hotspot_unavailable'
  | 'hotspot_failed'
  | 'wifi_join_failed'
  | 'wifi_join_denied'
  | 'lan_unavailable'
  | 'peer_not_found'
  | 'invalid_payload'
  | 'version_unsupported'
  | 'unauthorized'
  | 'join_denied'
  | 'join_timeout'
  | 'busy'
  | 'session_ended'
  | 'session_expired'
  | 'too_many_items'
  | 'not_found'
  | 'not_ready'
  | 'range_invalid'
  | 'decrypt_failed'
  | 'hash_mismatch'
  | 'source_unavailable'
  | 'disk_full'
  | 'network_lost'
  | 'timeout'
  | 'cancelled'
  | 'internal';

export type P2pRole = 'sender' | 'receiver';

/** `hotspot`: the sender runs a local-only hotspot. `lan`: both phones are on one Wi-Fi network. */
export type P2pMode = 'hotspot' | 'lan';

/** 原图, or 长边 2048px (long edge at most 2048 px, JPEG, EXIF orientation applied). */
export type P2pQuality = 'original' | 'long2048';

/**
 * Runtime permissions the module needs, named without the platform: `nearbyWifiDevices` is
 * NEARBY_WIFI_DEVICES (Android 13+, declared `neverForLocation`), `fineLocation` is
 * ACCESS_FINE_LOCATION (Android 12 and below, for the local-only hotspot and joining one) and
 * `coarseLocation` is ACCESS_COARSE_LOCATION, which Android 12 wants asked for together with the
 * fine one (the user may grant only that: then `fineLocation` stays missing).
 * Only the hotspot path needs any of them: the LAN path (the session code, or a QR with mode
 * `lan`) needs none. The camera permission for scanning belongs to expo-camera, not to this module.
 */
export type P2pPermission = 'nearbyWifiDevices' | 'fineLocation' | 'coarseLocation';

export type P2pPermissionStatus = {
  granted: boolean;
  /** What is still missing; empty when `granted`. The coarse location is never reported alone. */
  missing: P2pPermission[];
  /** False when the system will not show the prompt again (the user must use the settings). */
  canAskAgain: boolean;
};

export type P2pCapabilities = {
  /** Android API level (0 where not applicable). */
  apiLevel: number;
  /** The phone can start a local-only hotspot (has Wi-Fi, API 26+). */
  hotspot: boolean;
  /** The phone can advertise and discover a LAN session (NSD). */
  lan: boolean;
  /** The Wi-Fi radio is on. A local-only hotspot needs it on. */
  wifiEnabled: boolean;
  /** The phone is connected to a Wi-Fi network: the LAN path needs it. */
  wifiConnected: boolean;
  /** Location services are on. Before Android 13 the hotspot cannot start without them. */
  locationEnabled: boolean;
  /** `Build.MODEL`, the default sender name. */
  deviceName: string | null;
};

// ---- sender -------------------------------------------------------------------------------

export type P2pStartSessionOptions = {
  /** The name the receiver sees (`resolveSenderName`). */
  senderName: string;
  /**
   * `hotspot`: start a local-only hotspot (rejects `hotspot_unavailable` / `hotspot_failed`).
   * `lan`: serve on the current Wi-Fi network (rejects `lan_unavailable` without one).
   * `auto`: try the hotspot, fall back to `lan`; `fallbackReason` then says why.
   */
  mode: P2pMode | 'auto';
  /** Idle time before the session ends. Default `P2P_IDLE_TIMEOUT_MS` (30 minutes). */
  idleTimeoutMs?: number;
};

export type P2pSessionInfo = {
  sessionId: string;
  mode: P2pMode;
  /** The text to draw as the QR code (`encodeQrPayload` of @hereandthen/core, key included). */
  qrPayload: string;
  /** The 8-digit session code, digits only. */
  code: string;
  /** The code can be used: `lan` mode with the NSD service registered. False in `hotspot` mode. */
  codeUsable: boolean;
  host: string;
  port: number;
  /** Hotspot mode only. */
  ssid?: string;
  passphrase?: string;
  /** Set when `auto` fell back from the hotspot to `lan`. */
  fallbackReason?: P2pErrorCode;
  /** Epoch ms at which an idle session would end if nothing happens (moves with activity). */
  idleDeadline: number;
};

/** One photo to offer. The original is opened on demand through `uri`; nothing is copied up front. */
export type P2pSourceItem = {
  /** Unique within the session, never reused; `[A-Za-z0-9_-]{1,64}`. Chosen by JavaScript. */
  id: string;
  /** Readable `content://` URI of the original (MediaStore, or a SAF document). */
  uri: string;
  /** File name of the original, for display on the receiver. */
  name: string;
  mime: string;
  /** Hints from the index; the manifest carries the pixels of the file actually sent. */
  width: number | null;
  height: number | null;
  takenAt: number | null;
  offsetMin: number | null;
  /**
   * `strip`: remove every GPS and heading tag from the file that is sent and leave `lat`, `lng`
   * and `heading` out of the manifest. `write`: set the file's GPS and GPSImgDirection to
   * `lat`/`lng`/`heading` (removing a tag whose value is null) and send them in the manifest.
   */
  metadata: 'strip' | 'write';
  lat: number | null;
  lng: number | null;
  heading: number | null;
};

export type P2pManifestRequest = {
  quality: P2pQuality;
  /** In the order the receiver gets them. At most `P2P_MAX_ITEMS`, else `too_many_items`. */
  items: P2pSourceItem[];
};

// ---- receiver -----------------------------------------------------------------------------

export type P2pJoinResult = {
  sessionId: string;
  mode: P2pMode;
  senderName: string;
  quality: P2pQuality;
  /** Whether the files carry position and heading. */
  metadata: boolean;
  /** Photos in the session. */
  total: number;
};

/** One item of the sender's manifest, as `parseManifestItem` of @hereandthen/core checks it. */
export type P2pReceivedItem = {
  id: string;
  name: string;
  bytes: number;
  mime: string;
  width: number;
  height: number;
  takenAt: number | null;
  offsetMin: number | null;
  lat?: number;
  lng?: number;
  heading?: number;
  sha256: string;
  nonce: string;
};

export type P2pDownloadOptions = {
  /** Manifest item ids to leave out (already stored from an earlier, interrupted download). */
  skipItemIds?: string[];
};

export type P2pDownloadSummary = {
  /** Files stored and verified in this call. */
  received: number;
  /** Files given up on after their attempts, with the last error. */
  failed: { id: string; code: P2pErrorCode }[];
  /** Bytes written (plain). */
  bytes: number;
};

// ---- events -------------------------------------------------------------------------------

export type P2pSessionState =
  /** Sender: starting the hotspot / the server. Receiver: joining the network or discovering. */
  | 'starting'
  /** Sender: ready, waiting for a receiver. */
  | 'waiting'
  /** Sender: a join request waits for `approveJoin`. Receiver: waiting for the sender's approval. */
  | 'pairing'
  /** A receiver is connected (both roles). */
  | 'connected'
  /** Files are moving. */
  | 'transferring'
  /** Everything was transferred (or given up on). The sender's session still lives until it ends. */
  | 'done'
  | 'ended';

/** Where the receiver is while `joinWithQr` / `joinWithCode` runs. */
export type P2pJoinPhase =
  | 'connectingWifi' // QR, hotspot: the system "connect to" dialog and the association
  | 'discovering' // code: looking for the sender with NSD
  | 'pairing' // code: key exchange; `verificationCode` is set from here on
  | 'awaitingApproval' // code: the sender's user must accept
  | 'joining'; // announcing to the sender (POST /join)

export type P2pEndReason =
  | 'ended' // the sender ended it
  | 'idle' // 30 minutes without activity
  | 'cancelled' // the receiver cancelled
  | 'completed' // the receiver finished and left
  | 'sender_ended' // receiver side: the sender ended or the session expired
  | 'error';

/** Progress of the whole session: files stored by an earlier, interrupted download count as done. */
export type P2pProgress = {
  role: P2pRole;
  itemsTotal: number;
  /** Items fully transferred (sender: fully served; receiver: stored and verified). */
  itemsDone: number;
  itemsFailed: number;
  /** Plain bytes. `bytesTotal` is the sum over the items prepared so far and may grow. */
  bytesDone: number;
  bytesTotal: number;
  /** The file in flight, if any. */
  current: { id: string; bytesDone: number; bytes: number } | null;
};

export type P2pEvent =
  | { type: 'state'; role: P2pRole; state: P2pSessionState }
  /** Sender, code path: someone asks to join. Answer with `approveJoin(requestId, allow)`. */
  | { type: 'joinRequest'; requestId: string; deviceName: string; verificationCode: string }
  /** Receiver: progress of `joinWithQr` / `joinWithCode`. */
  | { type: 'joinPhase'; phase: P2pJoinPhase; verificationCode?: string }
  /** Sender: a receiver connected (`POST /join`) or has not been heard from for a while. */
  | { type: 'peer'; connected: boolean; name: string | null }
  /** At most four per second. */
  | { type: 'progress'; progress: P2pProgress }
  /**
   * Receiver: one file is stored (renamed from `.part`) and its hash matched. `name` is the file's
   * name inside the `destDir` of `download`; the stored path is `destDir` plus `name` (the `uri`
   * may spell the app's folder differently from the document directory JavaScript knows).
   */
  | { type: 'fileReceived'; item: P2pReceivedItem; uri: string; name: string }
  | { type: 'fileFailed'; itemId: string; code: P2pErrorCode }
  /**
   * `fatal` errors are followed by `ended`. A `joinWith*` or `download` call that fails or is
   * cancelled emits `ended` (reason `error` or `cancelled`) just before its promise rejects.
   */
  | { type: 'error'; code: P2pErrorCode; message: string; fatal: boolean }
  | { type: 'ended'; role: P2pRole; reason: P2pEndReason };

// ---- the native module --------------------------------------------------------------------

export type P2pTransferNativeModule = {
  /**
   * True when the Kotlin side implements the module. The skeleton returns false and every other
   * call rejects `not_implemented`; the implementation must return true.
   */
  isImplemented(): boolean;
  getCapabilities(): Promise<P2pCapabilities>;
  /**
   * What the role needs on a network path. The sender needs the hotspot path's permissions (it
   * tries the hotspot first); a receiver needs them only to join a hotspot (a QR with mode
   * `hotspot`), not on the `lan` path.
   */
  getPermissionStatus(role: P2pRole, path: P2pMode): Promise<P2pPermissionStatus>;
  /** Shows the system prompt for what is missing; resolves with the status afterwards. */
  requestPermissions(role: P2pRole, path: P2pMode): Promise<P2pPermissionStatus>;
  /**
   * Sets `FLAG_SECURE` on the app's window (true) or clears it: no screenshot, recents thumbnail
   * or screen recording while the QR code, which carries the session key, is on screen.
   */
  setScreenSecure(secure: boolean): Promise<void>;

  /**
   * Starts the hotspot (if any), the HTTP server and the NSD advertisement, generates the
   * session id, key and code, and resolves when the session can be joined. One session at a
   * time: a running one rejects `busy`. Needs the permissions of `getPermissionStatus('sender')`.
   * Emits `state` events from then on.
   */
  startSession(options: P2pStartSessionOptions): Promise<P2pSessionInfo>;
  /**
   * Sets (or, until the first file has been served, replaces) the photos on offer. The module
   * prepares them in order in the background: resizing to long edge 2048 when `quality` is
   * `long2048`, rewriting EXIF per `metadata`, hashing; it keeps at most `P2P_PREPARE_AHEAD`
   * prepared items ahead of what the receiver acknowledged. A receiver that joins before this
   * call is answered `not_ready` and retries. Rejects `busy` once a file has been served,
   * `too_many_items`, `invalid_payload` (a duplicate or malformed id), `session_ended`.
   */
  setManifest(request: P2pManifestRequest): Promise<void>;
  /** Answers a `joinRequest`. After `allow`, the sender sends the session key under the ECDH key. */
  approveJoin(requestId: string, allow: boolean): Promise<void>;
  /** Stops the server and the hotspot, forgets the keys and deletes prepared files. Idempotent. */
  endSession(): Promise<void>;

  /**
   * Receiver, QR path: joins the hotspot when the payload has one (system dialog; the module
   * binds its HTTP client to that network), then announces itself with `POST /join`. Resolves
   * when the sender accepted. `payload` is the QR text; the module validates it again.
   */
  joinWithQr(payload: string): Promise<P2pJoinResult>;
  /**
   * Receiver, code path: finds the sender with NSD, runs the pairing handshake, waits for the
   * sender's approval (`joinPhase` events carry the verification code to show) and then joins
   * like `joinWithQr`. `code` is 8 digits. Rejects `peer_not_found`, `join_denied`, `join_timeout`.
   */
  joinWithCode(code: string): Promise<P2pJoinResult>;
  /**
   * Receiver: pulls the manifest and every file not in `skipItemIds` into `destDir` (a
   * `file://` directory URI inside the app's `files/p2p/` that the module creates), one at a
   * time, resuming a `.part` file from its
   * last complete chunk. Emits `progress`, `fileReceived`, `fileFailed`. Resolves when every item
   * is stored or given up on; rejects `cancelled`, `session_ended` or a fatal error. It refuses
   * (`disk_full`, before fetching the files of the offending manifest page) a session whose
   * photos add up to more than 8 GiB or more than the free space less 256 MiB. Success, failure
   * and cancel all end the receiver's local session: to try again, join again.
   */
  download(destDir: string, options: P2pDownloadOptions): Promise<P2pDownloadSummary>;
  /** Receiver: stops a join or a download. The session on the sender stays up. */
  cancel(): Promise<void>;
  /**
   * Copies a received file (a `file://` URI inside the app's `files/p2p/`; anything else is
   * refused, and so is a file whose first bytes are not the image type it is said to be) into the system photo library, in
   * `Pictures/HereAndThen` (MediaStore insert; no permission is needed for the app's own
   * inserts), keeping the file as it is, EXIF included. Resolves with the new `content://` URI.
   * The copy is then an ordinary library photo that the next scan indexes: this is the
   * receiver's explicit choice (decision 1 of 7.5).
   */
  saveToLibrary(uri: string, displayName: string, mime: string): Promise<{ uri: string }>;

  /** The one event stream of the module (see `P2pEvent`). */
  addListener(event: 'onEvent', listener: (e: P2pEvent) => void): { remove(): void };
};
