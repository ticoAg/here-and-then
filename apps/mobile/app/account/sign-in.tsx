import { useLocalSearchParams } from 'expo-router';

import { SignInScreen } from '@/features/account/SignInScreen';
import { parseSignInParams } from '@/navigation/routes';

/**
 * 登录 / 注册 (#23), a modal. Open it through `requestSignIn(reason)`
 * (features/account/account-store.ts); the screen resolves that request.
 */
export default function SignInRoute() {
  const { reason } = parseSignInParams(useLocalSearchParams());
  return <SignInScreen reason={reason} />;
}
