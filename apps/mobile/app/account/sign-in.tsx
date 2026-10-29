import { useLocalSearchParams } from 'expo-router';

import { Placeholder } from '@/features/Placeholder';
import { parseSignInParams } from '@/navigation/routes';

/**
 * 登录 / 注册 (#23), a modal. Placeholder until the account feature replaces it. Open it through
 * `requestSignIn(reason)` (features/account/account-store.ts); the real screen must call
 * `finishSignInRequest` when it succeeds or is dismissed.
 */
export default function SignInRoute() {
  const { reason } = parseSignInParams(useLocalSearchParams());
  return <Placeholder title={`Sign in (${reason})`} />;
}
