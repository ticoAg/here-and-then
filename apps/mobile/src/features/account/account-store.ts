import { router } from 'expo-router';
import { create } from 'zustand';

import { routes, type SignInReason } from '@/navigation/routes';
import { appConfig } from '@/platform/app-config';
import { authProvider, type AuthSession } from '@/platform/auth';

// The account state every feature reads. The sign-in flow itself belongs to the account feature
// (issue #23): it calls `setSession` / `refreshAccount` / `finishSignInRequest`. Other features
// only use `useAccount()` and `requestSignIn()`.
//
// Local mode never needs an account. Ask for one only at the first Cloud action: setting a photo
// to Cloud private or public, turning on automatic Cloud sync, publishing. Adding a privacy zone
// does not need one (it syncs once the user signs in later).
//
//   if (!(await requestSignIn('cloudStorage'))) return;   // stays local when the user backs out
//   changeStorage(...)

export type AccountStatus = 'unknown' | 'signedOut' | 'signedIn';

export type AccountUser = AuthSession;

type AccountState = {
  /** `unknown` until the stored session was read once (`refreshAccount`). */
  status: AccountStatus;
  user: AccountUser | null;
};

export const useAccount = create<AccountState>()(() => ({ status: 'unknown', user: null }));

/** Sets the signed-in session, or signed out with null. Called by the account feature. */
export function setSession(session: AuthSession | null) {
  useAccount.setState(
    session ? { status: 'signedIn', user: session } : { status: 'signedOut', user: null },
  );
}

/** Reads the stored session from the AuthProvider into the store. Call once at app start. */
export async function refreshAccount() {
  setSession(await authProvider.getSession());
}

/** Plain read for code outside React (sync engine, actions). */
export const getAccount = () => useAccount.getState();

type Waiter = (signedIn: boolean) => void;
const waiters: Waiter[] = [];

/**
 * Makes sure the user has an account before a Cloud action. Resolves `true` at once when already
 * signed in. Otherwise it opens the sign-in screen (`/account/sign-in?reason=...`, a modal) and
 * resolves when the user has signed in (`true`) or closed the screen (`false`). Resolves `false`
 * without opening anything when the build has no server (`appConfig.features.cloud`).
 *
 * The sign-in screen must call `finishSignInRequest(true)` after a successful sign-in and
 * `finishSignInRequest(false)` when it is dismissed without one.
 */
export function requestSignIn(reason: SignInReason): Promise<boolean> {
  if (!appConfig.features.cloud) return Promise.resolve(false);
  if (getAccount().status === 'signedIn') return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const first = waiters.length === 0;
    waiters.push(resolve);
    if (first) router.push(routes.signIn({ reason }));
  });
}

/** Resolves every pending `requestSignIn`. Called by the sign-in screen (account feature). */
export function finishSignInRequest(signedIn: boolean) {
  for (const resolve of waiters.splice(0)) resolve(signedIn);
}
