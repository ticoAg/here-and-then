// Contract of the AuthProvider capability (docs/tech-stack.md 5 and 7.3): the account of the Cloud
// backend. Local mode never needs it. Sign-in is an emailed one-time code; sign-up needs an invite
// code. The implementation (Better Auth client + secure storage) belongs to the account feature
// and replaces `adapter.ts`; features only call `src/features/account/account-store.ts`.

/** The signed-in account as the app needs it. `name` is the display name shown as 拍摄者. */
export type AuthSession = {
  userId: string;
  email: string;
  name: string;
};

/** What the user is doing: `signIn` for an existing account, `signUp` for a new one. */
export type AuthIntent = 'signIn' | 'signUp';

export type SignUpDetails = {
  /** As typed; the server normalizes it (`normalizeInviteCode` of @hereandthen/core). */
  inviteCode: string;
  /** Display name for the new account. */
  name: string;
};

/**
 * Why a call failed, in terms the screen can word:
 * - `unsupported`: no server configured, or no implementation in this build.
 * - `network`: the server could not be reached.
 * - `invalidEmail`: the address is not acceptable.
 * - `noAccount`: `signIn` for an address without an account.
 * - `accountExists`: `signUp` for an address that already has one.
 * - `invalidCode`: the one-time code is wrong or expired.
 * - `invalidInvite`: the invite code is unknown, used up or expired.
 * - `rateLimited`: too many attempts; try again later.
 * - `unknown`: anything else.
 */
export type AuthErrorCode =
  | 'unsupported'
  | 'network'
  | 'invalidEmail'
  | 'noAccount'
  | 'accountExists'
  | 'invalidCode'
  | 'invalidInvite'
  | 'rateLimited'
  | 'unknown';

export class AuthError extends Error {
  readonly code: AuthErrorCode;

  constructor(code: AuthErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'AuthError';
    this.code = code;
  }
}

export interface AuthProvider {
  /** False when the build has no server (`appConfig.features.cloud`) or no implementation. */
  isSupported(): boolean;
  /** The stored session, or null when signed out. Does not reject. */
  getSession(): Promise<AuthSession | null>;
  /**
   * Emails a one-time code. Rejects with `AuthError`. `signUp` is required for the `signUp`
   * intent: the Worker checks the invite code and the name before it sends the mail.
   */
  requestCode(email: string, intent: AuthIntent, signUp?: SignUpDetails): Promise<void>;
  /**
   * Checks the code and signs in; `signUp` is given when the account is new, and creates it.
   * Rejects with `AuthError`. Resolves with the session.
   */
  verifyCode(email: string, code: string, signUp?: SignUpDetails): Promise<AuthSession>;
  /** Ends the session on the server (best effort) and forgets it here. Local data stays. */
  signOut(): Promise<void>;
  /**
   * Headers to put on a request to the Worker: `Authorization: Bearer <session token>`. Empty
   * when signed out. Read it for every request: the token can change.
   */
  authHeaders(): Promise<Record<string, string>>;
}
