import Ionicons from '@expo/vector-icons/Ionicons';
import {
  DISPLAY_NAME_MAX_LENGTH,
  OTP_EXPIRES_IN_SECONDS,
  OTP_LENGTH,
  isPlausibleInviteCode,
  isValidDisplayName,
  isValidEmail,
  normalizeDisplayName,
  normalizeEmail,
} from '@hereandthen/core';
import { claimUnowned } from '@hereandthen/db';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { routes, type SignInReason } from '@/navigation/routes';
import { appConfig } from '@/platform/app-config';
import {
  AuthError,
  authProvider,
  type AuthErrorCode,
  type AuthIntent,
  type SignUpDetails,
} from '@/platform/auth';
import { Card } from '@/ui/Card';
import { PrimaryButton } from '@/ui/Buttons';
import { Notice } from '@/ui/Notice';
import { colors, fonts, radii, spacing, text } from '@/ui/theme';

import { finishSignInRequest, setSession } from './account-store';
import { Field } from './Field';

/** Seconds before a new code can be asked for (the Worker allows five requests a minute). */
const RESEND_COOLDOWN_S = 60;

type Step = 'details' | 'code';
/** `sendFailed`: the mail could not be sent (the Worker answered with an error of its own). */
type ShownError = AuthErrorCode | 'sendFailed';

/**
 * 登录 / 注册 (#23), a modal opened by `requestSignIn(reason)`. Step 1 asks for the email (and, to
 * sign up, an invite code and a display name), step 2 for the 6-digit code that was emailed. On
 * success the local rows without an owner are claimed for the account (decision 2 of
 * docs/tech-stack.md 7.3) and the pending `requestSignIn` resolves `true`; leaving the screen any
 * other way resolves it `false`.
 */
export function SignInScreen({ reason }: { reason: SignInReason }) {
  const { t } = useTranslation('account');
  const insets = useSafeAreaInsets();

  const [mode, setMode] = useState<AuthIntent>('signIn');
  const [step, setStep] = useState<Step>('details');
  const [email, setEmail] = useState('');
  const [invite, setInvite] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const [resent, setResent] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const busyRef = useRef(false);
  const done = useRef(false);
  /** The screen was left (cancelled): the pending `requestSignIn` has been answered `false`. */
  const left = useRef(false);

  // The sign-in request is open until the screen is left; any exit but success answers `false`.
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      if (!done.current) finishSignInRequest(false);
    };
  }, []);

  useEffect(() => {
    if (step !== 'code') return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [step]);

  const cloud = appConfig.features.cloud;
  const emailValue = normalizeEmail(email);
  const details: SignUpDetails | undefined =
    mode === 'signUp' ? { inviteCode: invite.trim(), name: normalizeDisplayName(name) } : undefined;
  const detailsValid =
    isValidEmail(emailValue) &&
    (mode === 'signIn' || (isPlausibleInviteCode(invite) && isValidDisplayName(name)));
  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));

  /** Runs one request at a time; shows the failure. */
  const run = useCallback(async (job: () => Promise<void>, onFail?: (c: AuthErrorCode) => void) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (e) {
      const failure = e instanceof AuthError ? e.code : 'unknown';
      onFail?.(failure);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const sendCode = (resend: boolean) =>
    run(
      async () => {
        await authProvider.requestCode(emailValue, mode, details);
        setStep('code');
        setCode('');
        setResent(resend);
        const sentAt = Date.now();
        setNow(sentAt);
        setResendAt(sentAt + RESEND_COOLDOWN_S * 1000);
      },
      (c) => setError(c === 'unknown' ? 'sendFailed' : c),
    );

  const verify = (otp: string) =>
    run(
      async () => {
        const session = await authProvider.verifyCode(emailValue, otp, details);
        // Rows made before the account existed now belong to it. Idempotent, so a failure here is
        // not worth undoing the sign-in for.
        try {
          db.transaction((tx) => {
            claimUnowned(tx, session.userId, Date.now());
          });
        } catch (e) {
          console.warn('Could not claim the local rows for the account', e);
        }
        setSession(session);
        // Cancelled while the code was being checked: the caller was told `false` and stopped.
        // The account stays signed in (the code was valid), but there is no screen to close, and
        // going back now would pop whatever is on top.
        if (left.current) return;
        done.current = true;
        finishSignInRequest(true);
        leave();
      },
      (c) => {
        setError(c);
        if (c === 'invalidCode') setCode('');
        // The invite was used up while the code was on its way: back to the form.
        if (c === 'invalidInvite') setStep('details');
      },
    );

  const onCodeChange = (value: string) => {
    // Pasting "123 456" or a whole line of text works: only the digits count.
    const digits = value.replace(/\D/g, '').slice(0, OTP_LENGTH);
    setCode(digits);
    if (digits.length === OTP_LENGTH) void verify(digits);
  };

  const switchMode = (next: AuthIntent) => {
    setMode(next);
    setError(null);
  };

  const cancel = () => leave();

  const errorAction =
    error === 'noAccount'
      ? { label: t('signIn.errors.noAccountAction'), onPress: () => switchMode('signUp') }
      : error === 'accountExists'
        ? { label: t('signIn.errors.accountExistsAction'), onPress: () => switchMode('signIn') }
        : undefined;

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          onPress={cancel}
          style={[styles.headerSide, { alignItems: 'flex-start' }]}
        >
          <Text style={styles.headerText}>{t('common:cancel')}</Text>
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">
          {mode === 'signIn' ? t('signIn.titleSignIn') : t('signIn.titleSignUp')}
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
          <Card style={styles.lead}>
            <Ionicons name="cloud-outline" size={22} color={colors.ink} />
            <Text style={[text.body, styles.leadText]}>{t(`signIn.reason.${reason}`)}</Text>
          </Card>

          {!cloud ? (
            <Notice tone="warn">{t('signIn.errors.unsupported')}</Notice>
          ) : step === 'details' ? (
            <Card style={styles.form}>
              <View style={styles.segmented}>
                {(['signIn', 'signUp'] as const).map((m) => (
                  <Pressable
                    key={m}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: mode === m }}
                    onPress={() => switchMode(m)}
                    style={[styles.segment, mode === m && styles.segmentOn]}
                  >
                    <Text style={[styles.segmentText, mode === m && styles.segmentTextOn]}>
                      {t(`signIn.mode.${m}`)}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {mode === 'signUp' ? (
                <>
                  <Field
                    label={t('signIn.invite.label')}
                    hint={t('signIn.invite.hint')}
                    placeholder={t('signIn.invite.placeholder')}
                    value={invite}
                    onChangeText={(v) => setInvite(v.toUpperCase())}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    returnKeyType="next"
                  />
                  <Field
                    label={t('signIn.name.label')}
                    hint={t('signIn.name.hint')}
                    placeholder={t('signIn.name.placeholder')}
                    value={name}
                    onChangeText={setName}
                    maxLength={DISPLAY_NAME_MAX_LENGTH}
                    returnKeyType="next"
                  />
                </>
              ) : null}

              <Field
                label={t('signIn.email.label')}
                hint={t('signIn.email.hint')}
                placeholder={t('signIn.email.placeholder')}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoComplete="email"
                textContentType="emailAddress"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="send"
                onSubmitEditing={() => detailsValid && void sendCode(false)}
              />

              {error ? (
                <Notice tone="error" action={errorAction}>
                  {t(`signIn.errors.${error}`)}
                </Notice>
              ) : null}

              <PrimaryButton
                label={busy ? t('signIn.sending') : t('signIn.send')}
                disabled={!detailsValid || busy}
                onPress={() => void sendCode(false)}
              />
              <Text style={text.caption}>{t('signIn.localNote')}</Text>
            </Card>
          ) : (
            <Card style={styles.form}>
              <Text style={text.cardTitle}>{t('signIn.code.title')}</Text>
              <Text style={text.body}>
                {t('signIn.code.sent', {
                  email: emailValue,
                  minutes: Math.round(OTP_EXPIRES_IN_SECONDS / 60),
                })}
              </Text>

              <View style={styles.codeBlock}>
                <Text style={text.label}>{t('signIn.code.label')}</Text>
                <TextInput
                  accessibilityLabel={t('signIn.code.label')}
                  value={code}
                  onChangeText={onCodeChange}
                  keyboardType="number-pad"
                  autoComplete="sms-otp"
                  textContentType="oneTimeCode"
                  autoFocus
                  editable={!busy}
                  placeholder="000000"
                  placeholderTextColor={colors.border}
                  style={styles.codeInput}
                />
              </View>

              {error ? <Notice tone="error">{t(`signIn.errors.${error}`)}</Notice> : null}
              {resent && !error ? <Notice>{t('signIn.code.resent')}</Notice> : null}

              <PrimaryButton
                label={
                  busy
                    ? t('signIn.code.verifying')
                    : mode === 'signIn'
                      ? t('signIn.code.verifySignIn')
                      : t('signIn.code.verifySignUp')
                }
                disabled={code.length !== OTP_LENGTH || busy}
                onPress={() => void verify(code)}
              />

              <View style={styles.codeLinks}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: wait > 0 || busy }}
                  disabled={wait > 0 || busy}
                  onPress={() => void sendCode(true)}
                  style={styles.link}
                >
                  <Text style={[styles.linkText, (wait > 0 || busy) && styles.linkDisabled]}>
                    {wait > 0 ? t('signIn.code.resendIn', { s: wait }) : t('signIn.code.resend')}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => {
                    setStep('details');
                    setCode('');
                    setError(null);
                  }}
                  style={styles.link}
                >
                  <Text style={[styles.linkText, busy && styles.linkDisabled]}>
                    {t('signIn.code.changeEmail')}
                  </Text>
                </Pressable>
              </View>
            </Card>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

/** Closes the modal. */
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
  headerSide: { width: 64, height: 44, justifyContent: 'center' },
  headerText: { fontSize: 15, color: colors.ink },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.ink },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 12, gap: 12 },
  lead: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  leadText: { flex: 1 },
  form: { gap: 14, padding: 16 },
  segmented: {
    flexDirection: 'row',
    gap: 3,
    padding: 3,
    borderRadius: radii.tile,
    backgroundColor: colors.tabBorder,
  },
  segment: {
    flex: 1,
    height: 36,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentOn: { backgroundColor: colors.card },
  segmentText: { fontSize: 14, fontWeight: '500', color: colors.ink },
  segmentTextOn: { fontWeight: '700' },
  codeBlock: { gap: 6 },
  codeInput: {
    height: 64,
    borderRadius: radii.control,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.card,
    textAlign: 'center',
    fontFamily: fonts.monoMedium,
    fontSize: 30,
    letterSpacing: 8,
    color: colors.ink,
  },
  codeLinks: { flexDirection: 'row', justifyContent: 'space-between' },
  link: { minHeight: 44, justifyContent: 'center' },
  linkText: { fontSize: 14, fontWeight: '500', color: colors.link },
  linkDisabled: { color: colors.placeholder },
});
