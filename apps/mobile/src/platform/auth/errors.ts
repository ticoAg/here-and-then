import { AuthError } from './types';

/** What a failed Worker call looks like (better-fetch's error: HTTP status plus the JSON body). */
export type Failure = { status?: number; code?: string; message?: string };

/**
 * Maps a failure of the Worker to an `AuthErrorCode`. The codes are those of
 * `apps/api/src/auth/create-auth.ts` (`ACCOUNT_ERRORS`) and of Better Auth's email-OTP plugin.
 * No `status` means the request never got an answer.
 */
export function toAuthError(failure: Failure): AuthError {
  const { status, code, message } = failure;
  if (status === undefined || status === 0) return new AuthError('network', message);
  if (status === 429) return new AuthError('rateLimited', message);
  switch (code) {
    case 'INVALID_EMAIL':
      return new AuthError('invalidEmail', message);
    case 'NO_ACCOUNT':
      return new AuthError('noAccount', message);
    case 'ACCOUNT_EXISTS':
      return new AuthError('accountExists', message);
    case 'INVALID_INVITE':
      return new AuthError('invalidInvite', message);
    case 'INVALID_OTP':
    case 'OTP_EXPIRED':
    case 'TOO_MANY_ATTEMPTS':
      return new AuthError('invalidCode', message);
    default:
      return new AuthError('unknown', message);
  }
}

/** A thrown error from `fetch` is a network problem; an `AuthError` passes through. */
export function fromThrown(error: unknown): AuthError {
  if (error instanceof AuthError) return error;
  const message = error instanceof Error ? error.message : undefined;
  // fetch rejects with a TypeError ("Network request failed") when there is no connection; aborts
  // come from our own timeout.
  if (error instanceof TypeError || (error instanceof Error && error.name === 'AbortError')) {
    return new AuthError('network', message);
  }
  return new AuthError('unknown', message);
}
