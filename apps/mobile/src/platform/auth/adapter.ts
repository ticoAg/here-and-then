import { AuthError, type AuthProvider } from './types';

// Placeholder until the account feature (issue #23) lands: the app is a local-only app and
// reports that accounts are not supported. The real adapter (Better Auth Expo client, session
// token in expo-secure-store) replaces the body of this file; `types.ts` is the contract.

export const authProvider: AuthProvider = {
  isSupported: () => false,
  getSession: async () => null,
  requestCode: async () => {
    throw new AuthError('unsupported');
  },
  verifyCode: async () => {
    throw new AuthError('unsupported');
  },
  signOut: async () => {},
  authHeaders: async () => ({}),
};
