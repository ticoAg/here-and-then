import { SOCIAL_FOLLOWS_PATH, type FollowBody, type FollowResponse } from '@hereandthen/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert } from 'react-native';

import { getAccount, requestSignIn } from '@/features/account/account-store';
import { postContent } from '@/features/public-content';

/**
 * The 关注 button of a photographer (screens 23 and 24): `POST /social/follows` sets the state, so
 * repeating it changes nothing. It is optimistic: the button flips at once and flips back with a
 * message when the server says no. Signed out, it asks for an account first
 * (`requestSignIn('account')`); the user who just signed in meant to follow, so that sets the
 * state to following whatever the screen showed before.
 */
export function useFollow(args: {
  userId: string;
  /** What the screen shows now; null while the viewer is unknown (signed out). */
  following: boolean | null;
  /** The new state, and the follower count when the server told it. */
  onChange: (following: boolean, followerCount: number | null) => void;
  /** The change is about to show (`Resource.touch`): older loads of the page must not undo it. */
  touch?: () => void;
  /** The change has settled (`Resource.refresh`): read the page again for the true state. */
  refresh?: () => void;
}) {
  const { t } = useTranslation('publicPhoto');
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const wasSignedIn = getAccount().status === 'signedIn';
      if (!wasSignedIn && !(await requestSignIn('account'))) return;
      const { userId, onChange } = args;
      const before = args.following === true;
      const next = wasSignedIn ? !before : true;
      args.touch?.();
      onChange(next, null);
      try {
        const body: FollowBody = { userId, following: next };
        const result = await postContent<FollowResponse>(SOCIAL_FOLLOWS_PATH, body);
        onChange(result.following, result.followerCount);
      } catch {
        onChange(wasSignedIn ? before : false, null);
        Alert.alert(t('photo.follow.failedTitle'), t('photo.follow.failed'));
      }
      args.refresh?.();
    } finally {
      setBusy(false);
    }
  };

  return { toggle, busy };
}
