import { p2pErrorCodeOf, type P2pErrorCode } from '@hereandthen/core';

/** The one error type of the P2P capability. `code` is the P2P error code, not the native `ERR_P2P_...`. */
export class P2pError extends Error {
  readonly code: P2pErrorCode;

  constructor(code: P2pErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'P2pError';
    this.code = code;
  }
}

/** Turns whatever a native call rejected with into a `P2pError`; unknown failures are `internal`. */
export function toP2pError(error: unknown): P2pError {
  if (error instanceof P2pError) return error;
  const code = p2pErrorCodeOf(error) ?? 'internal';
  const message = error instanceof Error ? error.message : undefined;
  return new P2pError(code, message);
}
