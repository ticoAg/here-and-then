import native from './src/P2pTransferModule';

export type * from './src/P2pTransfer.types';

/** The native module, or null when it is not part of this build. Use `@/platform/p2p`. */
export const nativeP2pTransfer = native;
