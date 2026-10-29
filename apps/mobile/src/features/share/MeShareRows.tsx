import Ionicons from '@expo/vector-icons/Ionicons';
import { P2P_NAME_MAX_CHARS, resolveSenderName, sanitizeP2pName } from '@hereandthen/core';
import { receivedPhotoCountQuery } from '@hereandthen/db';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { db } from '@/db';
import { useAccount } from '@/features/account/account-store';
import { updateSetting, useSettings } from '@/features/sources/settings-store';
import { tCount } from '@/i18n/count';
import { routes } from '@/navigation/routes';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { formatNumber } from '@/ui/format';
import { colors, radii, spacing, text } from '@/ui/theme';

import { transport } from './transport';

/** The name a receiver sees for this phone, and where it comes from (decision 3 of 7.5). */
function useSenderName() {
  const user = useAccount((s) => s.user);
  const nickname = useSettings((s) => s.p2pNickname);
  const [deviceModel, setDeviceModel] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    transport()
      .capabilities()
      .then(
        (caps) => alive && setDeviceModel(caps.deviceName),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, []);
  const accountName = user?.name ?? null;
  return {
    accountName,
    nickname,
    deviceModel,
    name: resolveSenderName({ accountName, nickname, deviceModel }),
  };
}

/**
 * The 共享 rows of 我的: 收到的共享, 加入共享 and the name the other phone sees. The S6 tool is
 * linked with the other developer tools.
 */
export function MeShareRows() {
  const { t } = useTranslation('share');
  const { data } = useLiveQuery(receivedPhotoCountQuery(db));
  const received = data[0]?.n ?? 0;
  const sender = useSenderName();
  const [editing, setEditing] = useState(false);

  return (
    <>
      <Text style={[text.label, { marginTop: 8 }]}>{t('me.heading')}</Text>
      <Row
        icon="download-outline"
        title={t('me.received')}
        subtitle={
          received > 0
            ? tCount(t, 'me.receivedCount', received, { n: formatNumber(received) })
            : t('me.receivedEmpty')
        }
        onPress={() => router.push(routes.sharesReceived)}
      />
      <Row
        icon="qr-code-outline"
        title={t('home.join')}
        subtitle={t('me.joinSub')}
        onPress={() => router.push(routes.shareJoin())}
      />
      <Row
        icon="person-outline"
        title={t('me.nickname')}
        subtitle={
          sender.accountName
            ? t('me.nicknameAccount', { name: sender.accountName })
            : t('me.nicknameValue', { name: sender.name })
        }
        onPress={() => setEditing(true)}
      />
      {editing ? (
        <NicknameModal
          initial={sender.nickname ?? ''}
          placeholder={sender.deviceModel ?? 'Phone'}
          accountName={sender.accountName}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </>
  );
}

function Row({
  icon,
  title,
  subtitle,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  subtitle: string;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.row}>
      <View style={styles.tile}>
        <Ionicons name={icon} size={22} color={colors.ink} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={text.cardTitle}>{title}</Text>
        <Text style={text.caption} numberOfLines={2}>
          {subtitle}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.faint} />
    </Pressable>
  );
}

function NicknameModal({
  initial,
  placeholder,
  accountName,
  onClose,
}: {
  initial: string;
  placeholder: string;
  accountName: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation('share');
  const [value, setValue] = useState(initial);
  const save = () => {
    const clean = sanitizeP2pName(value);
    updateSetting('p2pNickname', clean === '' ? null : clean);
    onClose();
  };
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <Pressable accessibilityLabel={t('common:cancel')} style={styles.scrim} onPress={onClose} />
      <View pointerEvents="box-none" style={styles.centered}>
        <View style={styles.sheet}>
          <Text style={text.cardTitle}>{t('me.nicknameTitle')}</Text>
          <Text style={text.small}>{t('me.nicknameBody')}</Text>
          <TextInput
            value={value}
            onChangeText={setValue}
            accessibilityLabel={t('me.nickname')}
            placeholder={placeholder}
            placeholderTextColor={colors.placeholder}
            maxLength={P2P_NAME_MAX_CHARS}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={save}
            style={styles.input}
          />
          {accountName ? (
            <Text style={text.caption}>{t('me.nicknameAccountNote', { name: accountName })}</Text>
          ) : null}
          <View style={styles.actions}>
            <OutlineButton label={t('common:cancel')} onPress={onClose} style={{ flex: 1 }} />
            <PrimaryButton label={t('me.nicknameSave')} onPress={save} style={{ flex: 1 }} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: radii.card,
    backgroundColor: colors.card,
  },
  tile: {
    width: 40,
    height: 40,
    borderRadius: radii.tile,
    backgroundColor: colors.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(19, 23, 20, 0.4)' },
  centered: { flex: 1, justifyContent: 'center', padding: spacing.gutter },
  sheet: {
    gap: 10,
    padding: spacing.gutter,
    borderRadius: radii.hero,
    backgroundColor: colors.card,
  },
  input: {
    height: 48,
    paddingHorizontal: 14,
    borderRadius: radii.control,
    backgroundColor: colors.ground,
    fontSize: 16,
    color: colors.ink,
  },
  actions: { flexDirection: 'row', gap: 10, marginTop: 4 },
});
