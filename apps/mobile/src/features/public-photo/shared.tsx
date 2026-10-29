import Ionicons from '@expo/vector-icons/Ionicons';
import { avatarInitial, avatarToneIndex } from '@hereandthen/core';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { routes } from '@/navigation/routes';
import { OutlineButton } from '@/ui/Buttons';
import { colors, radii, spacing, text } from '@/ui/theme';

import type { ResourceState } from './useContentResource';

/** Back to where the user came from; to the map when the screen was opened from a link. */
export function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace(routes.map);
}

// ---- avatar --------------------------------------------------------------------------------------

/** The pastel colours of the prototype's avatars. */
const TONES = ['#9DB59A', '#D9C49B', '#B9CFD9', '#E7B98A', '#C9CCC8'] as const;

/** A coloured disc with the first letter of the name, from the id so it stays the same. */
export function Avatar({ id, name, size }: { id: string; name: string; size: number }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.avatar,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: TONES[avatarToneIndex(id, TONES.length)],
        },
      ]}
    >
      <Text style={[styles.avatarText, { fontSize: Math.round(size * 0.4) }]}>
        {avatarInitial(name)}
      </Text>
    </View>
  );
}

// ---- buttons -------------------------------------------------------------------------------------

/** 关注 / 已关注: filled dark when not following, outlined when following. */
export function FollowButton({
  following,
  busy,
  onPress,
  large,
  style,
}: {
  following: boolean;
  busy: boolean;
  onPress: () => void;
  /** The 48 px button of the profile card; the photo row uses the compact pill. */
  large?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useTranslation('publicPhoto');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: following, busy }}
      onPress={onPress}
      disabled={busy}
      style={({ pressed }) => [
        large ? styles.followLarge : styles.followPill,
        following ? styles.followOn : styles.followOff,
        pressed && { opacity: 0.8 },
        style,
      ]}
    >
      <Text
        style={[
          large ? styles.followLargeText : styles.followPillText,
          { color: following ? colors.ink : colors.onInk },
        ]}
      >
        {following ? t('photo.follow.following') : t('photo.follow.follow')}
      </Text>
    </Pressable>
  );
}

/** The 44 px round back button on a photo or a plain page. */
export function BackButton({ onPhoto }: { onPhoto?: boolean }) {
  const { t } = useTranslation('publicPhoto');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('back')}
      onPress={goBack}
      hitSlop={4}
      style={[styles.back, onPhoto && styles.backOnPhoto]}
    >
      <Ionicons name="chevron-back" size={24} color={colors.ink} />
    </Pressable>
  );
}

// ---- states --------------------------------------------------------------------------------------

/** Loading, gone (404) and failed pages. `gone` names the 404 words (`photoGone` or `userGone`). */
export function StateScreen({
  state,
  gone,
  onRetry,
}: {
  state: Exclude<ResourceState<unknown>, { status: 'ready' }>;
  gone: 'photoGone' | 'userGone';
  onRetry: () => void;
}) {
  const { t } = useTranslation('publicPhoto');
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.state, { paddingTop: insets.top + spacing.sm }]}>
      <View style={styles.stateTop}>
        <BackButton />
      </View>
      <View style={styles.stateBody}>
        {state.status === 'loading' ? (
          <>
            <ActivityIndicator color={colors.ink} />
            <Text style={text.caption}>{t('state.loading')}</Text>
          </>
        ) : state.status === 'notFound' ? (
          <>
            <Ionicons name="eye-off-outline" size={28} color={colors.muted} />
            <Text style={styles.stateTitle}>{t(`state.${gone}.title`)}</Text>
            <Text style={[text.body, styles.stateText]}>{t(`state.${gone}.body`)}</Text>
            <OutlineButton
              label={t('state.backToMap')}
              onPress={() => router.replace(routes.map)}
              style={styles.stateButton}
            />
          </>
        ) : (
          <>
            <Ionicons name="cloud-offline-outline" size={28} color={colors.muted} />
            <Text style={[text.body, styles.stateText]}>{t(`state.error.${state.kind}`)}</Text>
            {state.kind === 'notConfigured' ? null : (
              <OutlineButton
                label={t('state.retry')}
                onPress={onRetry}
                style={styles.stateButton}
              />
            )}
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontWeight: '700', color: colors.ink },
  followPill: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: radii.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  followPillText: { fontSize: 13, fontWeight: '500' },
  followLarge: {
    height: 48,
    borderRadius: radii.control,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  followLargeText: { fontSize: 15, fontWeight: '700' },
  followOn: { backgroundColor: colors.card, borderColor: colors.border },
  followOff: { backgroundColor: colors.ink, borderColor: colors.ink },
  back: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backOnPhoto: { borderRadius: 22, backgroundColor: 'rgba(255, 255, 255, 0.92)' },
  state: { flex: 1, backgroundColor: colors.ground, paddingHorizontal: spacing.gutter },
  stateTop: { height: 44, marginLeft: -10, justifyContent: 'center' },
  stateBody: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingBottom: 80,
  },
  stateTitle: { ...text.cardTitle, textAlign: 'center' },
  stateText: { textAlign: 'center' },
  stateButton: { alignSelf: 'stretch', marginTop: 8 },
});
