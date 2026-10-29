import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

import { tCount } from '@/i18n/count';
import { OutlineButton, PrimaryButton } from '@/ui/Buttons';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { colors, radii } from '@/ui/theme';

/** Height of the bar at the bottom while the box tool is on. */
export const BOX_BAR_HEIGHT = 150;
/** Space between the dashed box and the edges of the map (the top is below the search box). */
export const BOX_MARGIN = { left: 20, right: 20, bottom: 16 } as const;

/**
 * The dashed rectangle of 框选 mode. It stays where it is on the screen: the user moves and
 * zooms the map under it, and 确定 shares what lies inside. Touches pass through to the map.
 */
export function BoxFrame({ top, bottom }: { top: number; bottom: number }) {
  return (
    <View
      pointerEvents="none"
      style={[styles.frame, { top, bottom, left: BOX_MARGIN.left, right: BOX_MARGIN.right }]}
    />
  );
}

/** Replaces the bottom panel while the box tool is on: what the box holds, 取消 and 确定. */
export function BoxBar({
  count,
  onCancel,
  onConfirm,
}: {
  /** Photos with a position inside the box. */
  count: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('map');
  return (
    <View style={styles.bar}>
      <View style={{ gap: 4 }}>
        <Text style={styles.title}>{t('box.title')}</Text>
        <Text style={styles.hint}>{t('box.hint')}</Text>
        <MonoText style={styles.count}>
          {tCount(t, 'box.count', count, { n: formatNumber(count) })}
        </MonoText>
      </View>
      <View style={styles.actions}>
        <OutlineButton label={t('box.cancel')} onPress={onCancel} style={{ flex: 1, height: 46 }} />
        <PrimaryButton
          label={t('box.confirm')}
          onPress={onConfirm}
          style={{ flex: 2, height: 46 }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    position: 'absolute',
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: colors.ink,
    borderRadius: 8,
    backgroundColor: 'rgba(19, 23, 20, 0.06)',
  },
  bar: {
    position: 'absolute',
    height: BOX_BAR_HEIGHT,
    paddingBottom: 12,
    left: 0,
    right: 0,
    bottom: 0,
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 14,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    backgroundColor: colors.card,
    shadowColor: colors.ink,
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: -2 },
    elevation: 8,
  },
  title: { fontSize: 17, fontWeight: '700', color: colors.ink },
  hint: { fontSize: 13, lineHeight: 18, color: colors.inkSoft },
  count: { fontSize: 13, color: colors.muted },
  actions: { flexDirection: 'row', gap: 10, borderRadius: radii.control },
});
