import Ionicons from '@expo/vector-icons/Ionicons';
import {
  formatPublicTaken,
  publicPhotoPath,
  publicTimePrecision,
  sameSpotUnavailableReason,
  type PublicPhotoDetailDto,
} from '@hereandthen/core';
import { Image } from 'expo-image';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { publicImageUrl } from '@/features/explore';
import { routes } from '@/navigation/routes';
import { tCount } from '@/i18n/count';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing, text } from '@/ui/theme';

import { HeadingDial } from './HeadingDial';
import { useLabels } from './labels';
import { LocationMiniMap } from './LocationMiniMap';
import { PhotoZoomModal } from './PhotoZoomModal';
import { Avatar, BackButton, FollowButton, StateScreen } from './shared';
import { useContentResource } from './useContentResource';
import { useFollow } from './useFollow';

const HERO_MIN = 260;
const HERO_MAX = 440;
const HERO_DEFAULT = 360;

/** The hero is as tall as the picture is, between a strip and the prototype's 440 px. */
function heroHeight(width: number, photo: { width: number; height: number }) {
  if (photo.width <= 0 || photo.height <= 0) return HERO_DEFAULT;
  return Math.round(Math.min(HERO_MAX, Math.max(HERO_MIN, (width * photo.height) / photo.width)));
}

/**
 * 23 公开照片详情 (prototype PublicPhoto): the photo large, who took it with 关注, the capture
 * date and heading as the photographer published them, where it was taken, the on-site place,
 * device information when shared, and the two actions 同机位对比 and 分享. Everything shown is
 * what `GET /public/photos/:id` returned: the screen has no way to know more than the
 * photographer published.
 */
export function PublicPhotoScreen({ id }: { id: string }) {
  const { state, reload, update, touch, refresh } = useContentResource<PublicPhotoDetailDto>(
    id ? publicPhotoPath(id) : null,
  );
  if (!id) return <StateScreen state={{ status: 'notFound' }} gone="photoGone" onRetry={reload} />;
  if (state.status !== 'ready')
    return <StateScreen state={state} gone="photoGone" onRetry={reload} />;
  return <Detail detail={state.data} update={update} touch={touch} refresh={refresh} />;
}

function Detail({
  detail,
  update,
  touch,
  refresh,
}: {
  detail: PublicPhotoDetailDto;
  update: (change: (d: PublicPhotoDetailDto) => PublicPhotoDetailDto) => void;
  touch: () => void;
  refresh: () => void;
}) {
  const { t } = useTranslation('publicPhoto');
  const labels = useLabels();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [zoom, setZoom] = useState(false);
  const { photo, place, sameSpot, blogs, viewer } = detail;
  const who = photo.photographer;
  const hero = heroHeight(width, photo);
  const date = formatPublicTaken(photo);
  const precision = publicTimePrecision(photo);
  const sector = labels.sector(photo.headingDeg);
  const reason = sameSpotUnavailableReason(photo);

  const follow = useFollow({
    userId: who.id,
    following: viewer?.following ?? null,
    touch,
    refresh,
    onChange: (following) =>
      update((d) => ({ ...d, viewer: { following, isSelf: d.viewer?.isSelf ?? false } })),
  });

  const share = async () => {
    try {
      // Photos have no Web page (docs/tech-stack.md 7.4): the link is the app's own, which opens
      // this screen for someone who has the app.
      const link = Linking.createURL(`/public/photo/${encodeURIComponent(photo.id)}`);
      await Share.share({ message: `${t('photo.share.message', { name: who.name })}\n${link}` });
    } catch {
      Alert.alert(t('photo.share.failed'));
    }
  };

  const title = place ? place.name : t('photo.title.byName', { name: who.name });

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: insets.bottom + spacing.lg }}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.hero, { height: hero }]}>
          <Image
            source={{ uri: publicImageUrl(photo.id, 'display') }}
            placeholder={{ uri: publicImageUrl(photo.id, 'thumb') }}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={150}
            accessibilityLabel={t('photo.hero.label', { name: who.name })}
            style={StyleSheet.absoluteFill}
          />
          <View style={[styles.heroButtons, { top: insets.top + 8 }]}>
            <BackButton onPhoto />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('photo.hero.expand')}
              onPress={() => setZoom(true)}
              style={styles.roundOnPhoto}
            >
              <Ionicons name="expand-outline" size={20} color={colors.ink} />
            </Pressable>
          </View>
          {place ? (
            <View style={styles.heroPill}>
              <Ionicons name="checkmark" size={12} color={colors.ink} />
              <Text style={styles.heroPillText}>{t('photo.onSite')}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.sheet}>
          <View style={styles.titleBlock}>
            <Text style={styles.title} accessibilityRole="header">
              {title}
            </Text>
            <Text style={text.caption}>
              {place ? t('photo.title.subOnSite') : t('photo.title.subPlain')}
            </Text>
          </View>

          <View style={styles.photographer}>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={t('photo.photographer.open', { name: who.name })}
              onPress={() => router.push(routes.publicUser(who.id))}
              style={styles.photographerLink}
            >
              <Avatar id={who.id} name={who.name} size={40} />
              <View style={styles.photographerText}>
                <Text numberOfLines={1} style={styles.photographerName}>
                  {who.name}
                </Text>
                <Text style={text.caption}>
                  {detail.photographerPhotoCount === undefined
                    ? t('photo.photographer.captionBare')
                    : tCount(t, 'photo.photographer.caption', detail.photographerPhotoCount)}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
            {viewer?.isSelf ? null : (
              <FollowButton
                following={viewer?.following ?? false}
                busy={follow.busy}
                onPress={() => void follow.toggle()}
              />
            )}
          </View>

          <Section title={t('photo.info.title')}>
            <Row label={t('photo.info.date')}>
              <View style={styles.dateValue}>
                <MonoText style={styles.rowValue}>{date ?? t('photo.info.dateUnknown')}</MonoText>
                {precision === 'none' ? null : (
                  <View style={styles.tag}>
                    <Text style={styles.tagText}>
                      {precision === 'minute'
                        ? t('photo.info.dateMinute')
                        : t('photo.info.dateDay')}
                    </Text>
                  </View>
                )}
              </View>
            </Row>
            <Row label={t('photo.info.heading')} tall>
              <View style={styles.headingValue}>
                {photo.headingDeg == null ? (
                  <Text style={[styles.rowValue, { color: colors.muted }]}>
                    {t('photo.info.headingUnknown')}
                  </Text>
                ) : (
                  <Text style={styles.rowValue}>
                    <MonoText medium style={styles.rowValue}>
                      {Math.round(photo.headingDeg)}°
                    </MonoText>
                    {sector ? ` · ${sector}` : ''}
                  </Text>
                )}
                <HeadingDial
                  headingDeg={photo.headingDeg}
                  label={
                    photo.headingDeg == null
                      ? t('photo.info.headingUnknownLabel')
                      : t('photo.info.headingLabel', {
                          name: sector,
                          deg: Math.round(photo.headingDeg),
                        })
                  }
                />
              </View>
            </Row>
          </Section>

          <Section title={t('photo.location.title')} gap={10}>
            <LocationMiniMap photo={photo} />
          </Section>

          {place ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={t('photo.place.open', { name: place.name })}
              onPress={() =>
                router.push(
                  routes.place({
                    provider: place.provider,
                    providerId: place.providerId,
                    lat: place.lat,
                    lng: place.lng,
                    name: place.name,
                  }),
                )
              }
              style={styles.placeRow}
            >
              <View style={styles.placePill}>
                <Ionicons name="checkmark" size={11} color={colors.ink} />
                <Text style={styles.placePillText}>{t('photo.onSite')}</Text>
              </View>
              <View style={styles.placeText}>
                <Text numberOfLines={1} style={styles.placeName}>
                  {place.name}
                </Text>
                <Text style={text.caption}>{t('photo.place.caption')}</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          ) : null}

          <Section title={t('photo.device.title')}>
            {photo.device ? (
              <>
                {photo.device.make || photo.device.model ? (
                  <Row label={t('photo.device.device')}>
                    <MonoText style={styles.rowValue}>
                      {[photo.device.make, photo.device.model].filter(Boolean).join(' ')}
                    </MonoText>
                  </Row>
                ) : null}
                {photo.device.focalLengthMm != null ? (
                  <Row label={t('photo.device.focal')}>
                    <MonoText style={styles.rowValue}>
                      {`${trimNumber(photo.device.focalLengthMm)} mm`}
                    </MonoText>
                  </Row>
                ) : null}
              </>
            ) : (
              <View style={styles.hiddenBox}>
                <Ionicons name="lock-closed-outline" size={18} color={colors.muted} />
                <Text style={styles.hiddenText}>{t('photo.device.hidden')}</Text>
              </View>
            )}
          </Section>

          {blogs.length > 0 ? (
            <Section title={t('photo.blogs.title')} gap={8}>
              {blogs.map((blog) => (
                <Pressable
                  key={blog.id}
                  accessibilityRole="link"
                  accessibilityLabel={t('photo.blogs.open', { title: blog.title })}
                  onPress={() => router.push(routes.publicBlog(blog.id))}
                  style={styles.blogRow}
                >
                  <Ionicons name="document-text-outline" size={18} color={colors.inkSoft} />
                  <Text numberOfLines={1} style={styles.blogTitle}>
                    {blog.title}
                  </Text>
                  <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                </Pressable>
              ))}
            </Section>
          ) : null}

          <View style={styles.actionsBlock}>
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: !sameSpot.comparable }}
                disabled={!sameSpot.comparable}
                onPress={() => router.push(routes.sameSpot(photo.id))}
                style={({ pressed }) => [
                  styles.compare,
                  sameSpot.comparable ? styles.compareOn : styles.compareOff,
                  pressed && { opacity: 0.8 },
                ]}
              >
                <Ionicons
                  name="copy-outline"
                  size={18}
                  color={sameSpot.comparable ? colors.onInk : colors.muted}
                />
                <Text
                  style={[
                    styles.compareText,
                    { color: sameSpot.comparable ? colors.onInk : colors.muted },
                  ]}
                >
                  {sameSpot.comparable && sameSpot.count > 0
                    ? t('photo.compare.labelCount', { n: sameSpot.count })
                    : t('photo.compare.label')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('photo.share.label')}
                onPress={() => void share()}
                style={styles.smallAction}
              >
                <Ionicons name="share-outline" size={20} color={colors.ink} />
                <Text style={styles.smallActionText}>{t('photo.share.label')}</Text>
              </Pressable>
            </View>
            {sameSpot.comparable ? null : (
              <Text style={text.caption}>{t(`photo.compare.${reason ?? 'both'}`)}</Text>
            )}
          </View>
        </View>
      </ScrollView>
      <PhotoZoomModal
        photoId={photo.id}
        label={t('photo.hero.label', { name: who.name })}
        visible={zoom}
        onClose={() => setZoom(false)}
      />
    </View>
  );
}

/** 6.86 for 6.86, 24 for 24.0. */
function trimNumber(n: number): string {
  return String(Math.round(n * 100) / 100);
}

function Section({
  title,
  gap = 4,
  children,
}: {
  title: string;
  gap?: number;
  children: ReactNode;
}) {
  return (
    <View style={{ gap }}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

function Row({ label, tall, children }: { label: string; tall?: boolean; children: ReactNode }) {
  return (
    <View style={[styles.row, tall && styles.rowTall]}>
      <Text style={styles.rowLabel}>{label}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.card },
  hero: { backgroundColor: colors.surface2 },
  heroButtons: {
    position: 'absolute',
    left: 12,
    right: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  roundOnPhoto: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroPill: {
    position: 'absolute',
    left: 16,
    bottom: 40,
    height: 24,
    paddingLeft: 6,
    paddingRight: 8,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  heroPillText: { fontSize: 12, fontWeight: '500', color: colors.ink },
  sheet: {
    marginTop: -24,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: colors.card,
    paddingTop: 20,
    paddingHorizontal: spacing.gutter,
    paddingBottom: 24,
    gap: 20,
  },
  titleBlock: { gap: 4 },
  title: { fontSize: 22, lineHeight: 32, fontWeight: '700', color: colors.ink },
  photographer: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  photographerLink: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  photographerText: { flex: 1, minWidth: 0, gap: 1 },
  photographerName: { fontSize: 14, fontWeight: '700', color: colors.ink },
  sectionTitle: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: colors.ink },
  row: {
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.divider,
  },
  rowTall: { height: 56 },
  rowLabel: { fontSize: 14, color: colors.muted },
  rowValue: { fontSize: 13, color: colors.ink },
  dateValue: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headingValue: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  tag: {
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 6,
    backgroundColor: colors.ground,
    justifyContent: 'center',
  },
  tagText: { fontSize: 11, color: colors.inkSoft },
  placeRow: {
    height: 64,
    paddingHorizontal: 14,
    borderRadius: radii.card,
    backgroundColor: colors.ground,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  placePill: {
    height: 22,
    paddingLeft: 6,
    paddingRight: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  placePillText: { fontSize: 11, fontWeight: '500', color: colors.ink },
  placeText: { flex: 1, minWidth: 0, gap: 1 },
  placeName: { fontSize: 15, fontWeight: '700', color: colors.ink },
  hiddenBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 14,
    backgroundColor: colors.ground,
  },
  hiddenText: { flex: 1, fontSize: 13, lineHeight: 20, color: colors.inkSoft },
  blogRow: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: radii.control,
    backgroundColor: colors.ground,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  blogTitle: { flex: 1, fontSize: 14, color: colors.ink },
  actionsBlock: { gap: 8 },
  actions: { flexDirection: 'row', gap: 8 },
  compare: {
    flex: 1,
    height: 52,
    borderRadius: radii.control,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  compareOn: { backgroundColor: colors.ink },
  compareOff: { backgroundColor: colors.tabBorder },
  compareText: { fontSize: 15, fontWeight: '700' },
  smallAction: {
    width: 64,
    height: 52,
    borderRadius: radii.control,
    borderWidth: 1.5,
    borderColor: colors.ink,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  smallActionText: { fontSize: 11, color: colors.ink },
});
