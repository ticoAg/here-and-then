import Ionicons from '@expo/vector-icons/Ionicons';
import {
  DISPLAY_NAME_MAX_LENGTH,
  isValidDisplayName,
  normalizeDisplayName,
} from '@hereandthen/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { routes } from '@/navigation/routes';
import { appConfig } from '@/platform/app-config';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { Card } from '@/ui/Card';
import { Notice } from '@/ui/Notice';
import { colors, spacing, text } from '@/ui/theme';

import { renameMe } from './account-api';
import { applyDisplayName, requestSignIn, signOut, useAccount } from './account-store';
import { Field } from './Field';

type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'error'; message: 'nameInvalid' | 'saveNetwork' | 'saveFailed' };

/**
 * 账号 (#23): the email, the editable display name (拍摄者名, shown on the public map) and sign
 * out. Signed out it offers to sign in instead.
 */
export function AccountScreen() {
  const { t } = useTranslation('account');
  const insets = useSafeAreaInsets();
  const { status, user } = useAccount();
  const cloud = appConfig.features.cloud;

  // What the user typed; null shows the stored name (so a name confirmed by the Worker, at startup
  // or after a save, appears by itself).
  const [draft, setDraft] = useState<string | null>(null);
  const name = draft ?? user?.name ?? '';
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });
  const [signingOut, setSigningOut] = useState(false);

  const signedIn = status === 'signedIn' && user !== null;
  const changed = signedIn && normalizeDisplayName(name) !== user.name;
  const canSave = changed && isValidDisplayName(name) && save.kind !== 'saving';

  const saveName = async () => {
    const next = normalizeDisplayName(name);
    setSave({ kind: 'saving' });
    const result = await renameMe(next);
    if (result.ok) {
      await applyDisplayName(result.me.name);
      setDraft(null);
      setSave({ kind: 'saved' });
    } else if (result.reason === 'unauthorized') {
      // The session is gone on the Worker: the phone signs out, local data stays.
      await signOut();
      setSave({ kind: 'idle' });
    } else {
      setSave({
        kind: 'error',
        message:
          result.reason === 'invalidName'
            ? 'nameInvalid'
            : result.reason === 'network'
              ? 'saveNetwork'
              : 'saveFailed',
      });
    }
  };

  const confirmSignOut = () => {
    Alert.alert(t('account.signOutConfirmTitle'), t('account.signOutConfirmMessage'), [
      { text: t('common:cancel'), style: 'cancel' },
      {
        text: t('account.signOut'),
        style: 'destructive',
        onPress: () => {
          setSigningOut(true);
          void signOut().finally(() => {
            setSigningOut(false);
            leave();
          });
        },
      },
    ]);
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common:back')}
          onPress={leave}
          style={styles.headerSide}
        >
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">
          {t('account.title')}
        </Text>
        <View style={styles.headerSide} />
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
        >
          {!cloud ? (
            <Notice tone="warn">{t('account.unavailable')}</Notice>
          ) : signedIn ? (
            <>
              <Card style={styles.card}>
                <View style={styles.emailRow}>
                  <Ionicons name="person-circle-outline" size={28} color={colors.ink} />
                  <View style={styles.flex}>
                    <Text style={text.label}>{t('account.emailLabel')}</Text>
                    <Text style={text.cardTitle} selectable numberOfLines={1}>
                      {user.email}
                    </Text>
                  </View>
                </View>
                <Field
                  label={t('account.nameLabel')}
                  hint={t('account.nameHint')}
                  placeholder={t('account.namePlaceholder')}
                  value={name}
                  onChangeText={(v) => {
                    setDraft(v);
                    setSave({ kind: 'idle' });
                  }}
                  maxLength={DISPLAY_NAME_MAX_LENGTH}
                  returnKeyType="done"
                  onSubmitEditing={() => canSave && void saveName()}
                />
                {save.kind === 'error' ? (
                  <Notice tone="error">{t(`account.${save.message}`)}</Notice>
                ) : null}
                {save.kind === 'saved' && !changed ? <Notice>{t('account.saved')}</Notice> : null}
                <PrimaryButton
                  label={save.kind === 'saving' ? t('account.saving') : t('account.save')}
                  disabled={!canSave}
                  onPress={() => void saveName()}
                />
              </Card>

              <OutlineButton
                label={t('account.signOut')}
                disabled={signingOut}
                onPress={confirmSignOut}
              />
            </>
          ) : status === 'unknown' ? null : (
            <Card style={styles.card}>
              <Text style={text.cardTitle}>{t('account.signedOut.title')}</Text>
              <Text style={text.body}>{t('account.signedOut.lead')}</Text>
              <PrimaryButton
                label={t('account.signedOut.action')}
                onPress={() => void requestSignIn('account')}
              />
            </Card>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

function leave() {
  if (router.canGoBack()) router.back();
  else router.replace(routes.me);
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.ground },
  header: {
    height: 44,
    paddingHorizontal: spacing.gutter,
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerSide: { width: 44, height: 44, marginLeft: -10, justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.ink },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 12, gap: 16 },
  card: { gap: 14, padding: 16 },
  emailRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
