import Ionicons from '@expo/vector-icons/Ionicons';
import {
  formatPublicTaken,
  parsePlaceRef,
  type PublicPhotoDto,
  type PublicStopDto,
} from '@hereandthen/core';
import {
  poiCardNumbers,
  type BlogBlock,
  type BlogDoc,
  type DaySectionNode,
  type InlineNode,
  type NoteQuoteNode,
  type PhotoGridNode,
  type PhotoNode,
  type PoiCardNode,
  type RouteMapNode,
} from '@hereandthen/blog-schema';
import { Image } from 'expo-image';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { publicImageUrl } from '@/features/explore/public-api-client';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing } from '@/ui/theme';

import { RouteDrawing } from './RouteDrawing';

// A native renderer of the public blog document (`PublicBlogDto.doc`, the output of
// `toPublicDoc`), for screen 22's 沿途 section: day sections with their title, paragraphs and
// headings with bold, italic and links, photos and photo grids (a tap opens the public photo),
// place cards (an OSM place opens its page), route maps drawn from the blog's public stops, and
// note quotes. It draws only what the document says and never reaches for anything private: the
// public document has no note ids, exact note positions or local keys. Pass a document that
// `validateDoc` accepted. The Web page renders the same document with `renderHtml`.

const GRID_GAP = 4;

export type BlogDocViewProps = {
  doc: BlogDoc;
  /** The public photos the document cites, by id. A photo that is not here is not drawn. */
  photos: ReadonlyMap<string, PublicPhotoDto>;
  /** The blog's public route, for the route map blocks. */
  stops: readonly PublicStopDto[];
  onOpenPhoto: (photoId: string) => void;
  onOpenPlace: (place: {
    provider: 'osm';
    providerId: string;
    name: string;
    lat: number;
    lng: number;
  }) => void;
};

export function BlogDocView({ doc, photos, stops, onOpenPhoto, onOpenPlace }: BlogDocViewProps) {
  // The number of a place card is its number in the route, so it matches the drawing above.
  const numbers = useMemo(() => {
    const byCard = new Map<BlogBlock, number>();
    const list = poiCardNumbers(doc);
    let i = 0;
    for (const day of doc.content) {
      for (const block of day.content) {
        if (block.type === 'poiCard') byCard.set(block, list[i++] ?? 0);
      }
    }
    return byCard;
  }, [doc]);

  return (
    <View style={styles.doc}>
      {doc.content.map((day) => (
        <DaySection
          key={`day-${day.attrs.day}`}
          day={day}
          numbers={numbers}
          photos={photos}
          stops={stops}
          onOpenPhoto={onOpenPhoto}
          onOpenPlace={onOpenPlace}
        />
      ))}
    </View>
  );
}

function DaySection({
  day,
  numbers,
  photos,
  stops,
  onOpenPhoto,
  onOpenPlace,
}: Omit<BlogDocViewProps, 'doc'> & {
  day: DaySectionNode;
  numbers: ReadonlyMap<BlogBlock, number>;
}) {
  const { t } = useTranslation('publicBlog');
  const title = day.attrs.title.trim();
  return (
    <View style={styles.day}>
      <Text accessibilityRole="header" style={styles.dayTitle}>
        {title
          ? t('dayTitleNamed', { day: day.attrs.day, title })
          : t('dayTitle', { day: day.attrs.day })}
      </Text>
      {day.content.map((block, i) => (
        <Block
          key={i}
          block={block}
          number={numbers.get(block) ?? 0}
          photos={photos}
          stops={stops}
          onOpenPhoto={onOpenPhoto}
          onOpenPlace={onOpenPlace}
        />
      ))}
    </View>
  );
}

function Block({
  block,
  number,
  photos,
  stops,
  onOpenPhoto,
  onOpenPlace,
}: Omit<BlogDocViewProps, 'doc'> & { block: BlogBlock; number: number }) {
  switch (block.type) {
    case 'paragraph':
      return <Inline nodes={block.content} style={styles.paragraph} />;
    case 'heading':
      return (
        <Inline
          nodes={block.content}
          style={block.attrs.level === 3 ? styles.heading3 : styles.heading4}
          header
        />
      );
    case 'photo':
      return <PhotoBlock block={block} photos={photos} onOpenPhoto={onOpenPhoto} />;
    case 'photoGrid':
      return <PhotoGridBlock block={block} photos={photos} onOpenPhoto={onOpenPhoto} />;
    case 'poiCard':
      return <PoiCardBlock block={block} number={number} onOpenPlace={onOpenPlace} />;
    case 'routeMap':
      return <RouteMapBlock block={block} stops={stops} />;
    case 'noteQuote':
      return <NoteQuoteBlock block={block} />;
  }
}

// --- text -------------------------------------------------------------------------------------

function openLink(href: string) {
  // The document only holds http(s) links (validateDoc); checked again before leaving the app.
  if (/^https?:\/\//i.test(href)) void Linking.openURL(href).catch(() => {});
}

function Inline({
  nodes,
  style,
  header,
}: {
  nodes: readonly InlineNode[] | undefined;
  style: object;
  header?: boolean;
}) {
  if (!nodes || nodes.length === 0) return null;
  return (
    <Text accessibilityRole={header ? 'header' : undefined} style={style} selectable>
      {nodes.map((node, i) => {
        if (node.type === 'hardBreak') return '\n';
        const marks = node.marks ?? [];
        const link = marks.find((m) => m.type === 'link');
        return (
          <Text
            key={i}
            style={[
              marks.some((m) => m.type === 'bold') && styles.bold,
              marks.some((m) => m.type === 'italic') && styles.italic,
              link && styles.link,
            ]}
            onPress={link && link.type === 'link' ? () => openLink(link.attrs.href) : undefined}
            accessibilityRole={link ? 'link' : undefined}
          >
            {node.text}
          </Text>
        );
      })}
    </Text>
  );
}

// --- photos -----------------------------------------------------------------------------------

function HeadingBadge({ photo }: { photo: PublicPhotoDto }) {
  if (photo.headingDeg === null) return null;
  return (
    <View style={styles.badge}>
      <MonoText style={styles.badgeText}>{`${Math.round(photo.headingDeg)}°`}</MonoText>
    </View>
  );
}

const PhotoBlock = memo(function PhotoBlock({
  block,
  photos,
  onOpenPhoto,
}: {
  block: PhotoNode;
  photos: ReadonlyMap<string, PublicPhotoDto>;
  onOpenPhoto: (photoId: string) => void;
}) {
  const { t } = useTranslation('publicBlog');
  const photo = photos.get(block.attrs.photoId);
  if (!photo) return null;
  const ratio = photo.width > 0 && photo.height > 0 ? photo.width / photo.height : 4 / 3;
  return (
    <View style={styles.figure}>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={block.attrs.caption || t('photoOpen')}
        onPress={() => onOpenPhoto(photo.id)}
        style={[styles.photo, { aspectRatio: Math.min(1.9, Math.max(0.75, ratio)) }]}
      >
        <Image
          source={{ uri: publicImageUrl(photo.id, 'display') }}
          recyclingKey={photo.id}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={100}
          style={StyleSheet.absoluteFill}
        />
        <HeadingBadge photo={photo} />
      </Pressable>
      {block.attrs.caption ? <Text style={styles.caption}>{block.attrs.caption}</Text> : null}
    </View>
  );
});

const PhotoGridBlock = memo(function PhotoGridBlock({
  block,
  photos,
  onOpenPhoto,
}: {
  block: PhotoGridNode;
  photos: ReadonlyMap<string, PublicPhotoDto>;
  onOpenPhoto: (photoId: string) => void;
}) {
  const { t } = useTranslation('publicBlog');
  const { width } = useWindowDimensions();
  const shown = block.attrs.photoIds.flatMap((id) => {
    const photo = photos.get(id);
    return photo ? [photo] : [];
  });
  if (shown.length === 0) return null;
  const columns = shown.length === 2 || shown.length === 4 ? 2 : 3;
  const tile = Math.floor((width - spacing.gutter * 2 - GRID_GAP * (columns - 1)) / columns);
  return (
    <View style={styles.grid}>
      {shown.map((photo) => (
        <Pressable
          key={photo.id}
          accessibilityRole="imagebutton"
          accessibilityLabel={t('photoOpen')}
          onPress={() => onOpenPhoto(photo.id)}
          style={[styles.tile, { width: tile, height: columns === 2 ? tile * 0.75 : tile }]}
        >
          <Image
            source={{ uri: publicImageUrl(photo.id, 'thumb') }}
            recyclingKey={photo.id}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={100}
            style={StyleSheet.absoluteFill}
          />
          <HeadingBadge photo={photo} />
        </Pressable>
      ))}
    </View>
  );
});

// --- places, route maps, notes ----------------------------------------------------------------

const PoiCardBlock = memo(function PoiCardBlock({
  block,
  number,
  onOpenPlace,
}: {
  block: PoiCardNode;
  number: number;
  onOpenPlace: BlogDocViewProps['onOpenPlace'];
}) {
  const { t } = useTranslation('publicBlog');
  const a = block.attrs;
  const ref = a.provider === 'osm' ? parsePlaceRef(a.provider, a.providerId) : null;
  const open = ref
    ? () =>
        onOpenPlace({
          provider: 'osm',
          providerId: ref.providerId,
          name: a.name,
          lat: a.lat,
          lng: a.lng,
        })
    : undefined;
  return (
    <View style={styles.poi}>
      <View style={styles.poiNumber}>
        <MonoText medium style={styles.poiNumberText}>
          {String(number)}
        </MonoText>
      </View>
      <Pressable
        accessibilityRole={open ? 'link' : 'text'}
        accessibilityLabel={open ? t('placeOpen', { name: a.name }) : a.name}
        disabled={!open}
        onPress={open}
        style={styles.poiName}
      >
        <Text numberOfLines={2} style={styles.poiNameText}>
          {a.name}
        </Text>
        {open ? <Ionicons name="chevron-forward" size={14} color={colors.faint} /> : null}
      </Pressable>
      {a.onSite ? (
        <View style={styles.onSite}>
          <Ionicons name="location" size={12} color={colors.onInk} />
          <Text style={styles.onSiteText}>{t('onSite')}</Text>
        </View>
      ) : null}
    </View>
  );
});

const RouteMapBlock = memo(function RouteMapBlock({
  block,
  stops,
}: {
  block: RouteMapNode;
  stops: readonly PublicStopDto[];
}) {
  const { t } = useTranslation('publicBlog');
  const day = block.attrs.day;
  const drawn = useMemo(() => stops.filter((s) => day === null || s.day === day), [stops, day]);
  if (drawn.length === 0) return null;
  return (
    <RouteDrawing
      stops={drawn}
      numbers={drawn.map((s) => s.ord + 1)}
      height={160}
      label={day === null ? t('routeMapAll') : t('routeMapDay', { day })}
    />
  );
});

const NoteQuoteBlock = memo(function NoteQuoteBlock({ block }: { block: NoteQuoteNode }) {
  const { t } = useTranslation('publicBlog');
  const a = block.attrs;
  // The public document has the time only when the author chose minute precision.
  const when =
    a.time !== null && a.offsetMin !== null
      ? formatPublicTaken({ takenAt: a.time, takenOffsetMin: a.offsetMin, takenDate: null })
      : null;
  const meta = [a.kind === 'voice' ? t('noteVoice') : t('noteText'), when, a.place]
    .filter((x): x is string => !!x)
    .join(' · ');
  return (
    <View style={styles.quote}>
      <Text style={styles.quoteText} selectable>
        {a.text}
      </Text>
      <Text style={styles.quoteMeta}>{meta}</Text>
    </View>
  );
});

const styles = StyleSheet.create({
  doc: { gap: 20 },
  day: { gap: 12 },
  dayTitle: { fontSize: 18, lineHeight: 26, fontWeight: '700', color: colors.ink },
  paragraph: { fontSize: 15, lineHeight: 25, color: colors.inkSoft },
  heading3: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: colors.ink },
  heading4: { fontSize: 14, lineHeight: 22, fontWeight: '700', color: colors.ink },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  link: { color: colors.link, textDecorationLine: 'underline' },
  figure: { gap: 6 },
  photo: {
    width: '100%',
    borderRadius: radii.inset,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  caption: { fontSize: 12, lineHeight: 18, color: colors.muted },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GRID_GAP },
  tile: { borderRadius: radii.chip, overflow: 'hidden', backgroundColor: colors.surface2 },
  badge: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(19, 23, 20, 0.72)',
  },
  badgeText: { fontSize: 10, color: colors.onInk },
  poi: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  poiNumber: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  poiNumberText: { fontSize: 11, color: colors.onInk },
  poiName: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4 },
  poiNameText: { flexShrink: 1, fontSize: 16, fontWeight: '700', color: colors.ink },
  onSite: {
    height: 22,
    paddingLeft: 6,
    paddingRight: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  onSiteText: { fontSize: 11, color: colors.onInk },
  quote: {
    gap: 4,
    paddingLeft: 12,
    paddingVertical: 2,
    borderLeftWidth: 3,
    borderLeftColor: colors.accent,
  },
  quoteText: { fontSize: 15, lineHeight: 24, fontStyle: 'italic', color: colors.inkSoft },
  quoteMeta: { fontSize: 12, lineHeight: 18, color: colors.muted },
});
