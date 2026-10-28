import Ionicons from '@expo/vector-icons/Ionicons';
import { formatYearMonth, type ViewportSummary } from '@hereandthen/core';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { tCount } from '@/i18n/count';
import { formatNumber } from '@/ui/format';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, text } from '@/ui/theme';

import type { LocatedPhoto } from './located-photos';
import { PhotoThumb } from './PhotoThumb';

export const STRIP_SIZE = 5;

/** `2023.04 – 2026.10`, or one month when both ends fall in it; empty without dates. */
function timeSpan(summary: ViewportSummary<LocatedPhoto>): string {
  const { earliest, latest } = summary;
  if (earliest == null || latest == null) return '';
  const from = formatYearMonth(earliest);
  const to = formatYearMonth(latest);
  return from === to ? from : `${from} – ${to}`;
}

/**
 * Content of the map's bottom panel: how many photos are in view, their time span, the newest
 * few as thumbnails, and the entries to 按朝向查看 and 共享这片区域 (M5, disabled).
 */
export function ViewportPanel({
  summary,
  libraryEmpty,
  filtered,
  onOpenPhoto,
  onOpenAll,
  onOpenHeading,
}: {
  summary: ViewportSummary<LocatedPhoto>;
  /** No indexed photo has a position at all. */
  libraryEmpty: boolean;
  /** A search or heading filter is hiding photos, which explains an empty view. */
  filtered: boolean;
  onOpenPhoto: (id: string) => void;
  onOpenAll: () => void;
  onOpenHeading: () => void;
}) {
  const { t } = useTranslation('map');
  const span = timeSpan(summary);
  const title = summary.strip.find((p) => p.placeName)?.placeName ?? t('panel.here');
  const emptyText = libraryEmpty
    ? t('panel.emptyLibrary')
    : filtered
      ? t('panel.noMatch')
      : t('panel.empty');

  return (
    <View accessibilityLabel={t('panel.label')} style={styles.panel}>
      <View style={styles.header}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text numberOfLines={1} style={styles.title}>
            {title}
          </Text>
          <MonoText style={text.caption}>
            {[tCount(t, 'panel.count', summary.count, { n: formatNumber(summary.count) }), span]
              .filter(Boolean)
              .join(' · ')}
          </MonoText>
        </View>
        <Pressable accessibilityRole="link" onPress={onOpenAll} hitSlop={8} style={styles.all}>
          <Text style={styles.allText}>{t('panel.all')}</Text>
        </Pressable>
      </View>

      {summary.strip.length > 0 ? (
        <View style={styles.strip}>
          {summary.strip.map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="imagebutton"
              accessibilityLabel={
                p.headingDeg != null
                  ? t('panel.photoKnown', { deg: Math.round(p.headingDeg) })
                  : t('panel.photoUnknown')
              }
              onPress={() => onOpenPhoto(p.id)}
              style={styles.cell}
            >
              <PhotoThumb photo={p.source} requestPx={192} style={StyleSheet.absoluteFill}>
                <View style={styles.degBadge}>
                  <MonoText style={styles.degText}>
                    {p.headingDeg != null
                      ? `${Math.round(p.headingDeg)}°`
                      : t('panel.unknownShort')}
                  </MonoText>
                </View>
              </PhotoThumb>
            </Pressable>
          ))}
          {/* Keep the cells at one fifth of the row when fewer photos are in view. */}
          {Array.from({ length: STRIP_SIZE - summary.strip.length }, (_, i) => (
            <View key={`pad-${i}`} style={styles.cell} />
          ))}
        </View>
      ) : (
        <Text style={[text.small, styles.empty]}>{emptyText}</Text>
      )}

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={onOpenHeading}
          style={({ pressed }) => [styles.action, pressed && { opacity: 0.7 }]}
        >
          <Ionicons name="compass-outline" size={18} color={colors.ink} />
          <Text style={styles.actionText}>{t('panel.viewByHeading')}</Text>
        </Pressable>
        {/* Sharing an area arrives with M5: the entry is shown but not active. */}
        <View
          accessibilityRole="button"
          accessibilityState={{ disabled: true }}
          style={[styles.action, { opacity: 0.6 }]}
        >
          <Ionicons name="share-social-outline" size={18} color={colors.ink} />
          <Text style={styles.actionText}>{t('panel.share')}</Text>
          <Text style={styles.badge}>{t('panel.shareBadge')}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 12, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  title: { fontSize: 17, fontWeight: '700', color: colors.ink },
  all: { paddingVertical: 8, paddingLeft: 12 },
  allText: { fontSize: 13, fontWeight: '500', color: colors.link },
  strip: { flexDirection: 'row', gap: 8, height: 62 },
  cell: { flex: 1, borderRadius: radii.inset, overflow: 'hidden' },
  degBadge: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(19, 23, 20, 0.72)',
  },
  degText: { fontSize: 10, color: colors.onInk },
  empty: { height: 62, textAlignVertical: 'center' },
  actions: { flexDirection: 'row', gap: 8 },
  action: {
    flex: 1,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radii.tile,
    borderWidth: 1,
    borderColor: colors.border,
  },
  actionText: { fontSize: 14, fontWeight: '500', color: colors.ink },
  badge: {
    fontSize: 10,
    color: colors.muted,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 6,
    paddingHorizontal: 4,
  },
});
