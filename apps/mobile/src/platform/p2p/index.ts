import { appConfig } from '../app-config';
import { p2pAdapter } from './adapter';
import { createFakeP2PTransport } from './fake';
import type { P2PTransport } from './types';

export type * from './types';
export { P2pError, toP2pError } from './errors';
export { createFakeP2PTransport, type FakeP2POptions } from './fake';
export { p2pAdapter } from './adapter';

/**
 * The transport features use: the native module, or the in-memory fake when
 * `appConfig.features.p2pFake` is on (`EXPO_PUBLIC_P2P_FAKE=1`). A screen that wants the fake
 * regardless of the flag (the S6 tool's demo mode) calls `createFakeP2PTransport()` itself.
 */
export const p2p: P2PTransport = appConfig.features.p2pFake ? createFakeP2PTransport() : p2pAdapter;
