import Ionicons from '@expo/vector-icons/Ionicons';
import { noteText } from '@hereandthen/core';
import { extractStops } from '@hereandthen/blog-schema';
import { blogs, notePoiQuery, poiByIdQuery, tripNotesQuery } from '@hereandthen/db';
import { eq } from 'drizzle-orm';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { getAccount, requestSignIn } from '@/features/account/account-store';
import { pickPoiName } from '@/features/trips/poi-name';
import { deviceOffsetMin } from '@/features/trips/format';
import { i18n } from '@/i18n';
import {
  consumePickerResult,
  newRequestId,
  usePickerResults,
  type PoiPickResult,
} from '@/navigation/picker-result';
import { routes } from '@/navigation/routes';
import { colors, radii } from '@/ui/theme';

import {
  draftBanner,
  ensureBlogForTrip,
  metaLine,
  openBlog,
  regenerateBlog,
  saveCover,
  saveEditorDoc,
  saveTitle,
  type OpenBlog,
} from './blog-data';
import BlogEditorDom, { type BlogEditorHandle } from './editor/BlogEditorDom';
import type { NoteChoice, PlaceChoice } from './editor/types';
import { editorStrings } from './editor-strings';
import { loadImageData } from './image-data';
import { NotePickerModal } from './NotePickerModal';
import { PhotoPickerModal } from './PhotoPickerModal';
import { unpublishBlog } from './publish-actions';
import { useKeyboardPadding } from './use-keyboard-padding';

/** Options of the WebView that hosts the editor. */
const DOM_OPTIONS = {
  style: { flex: 1 },
  containerStyle: { flex: 1 },
  bounces: false,
  overScrollMode: 'never',
  showsVerticalScrollIndicator: false,
} as const;

/** How long closing the screen waits for the editor to hand over its last change. */
const FLUSH_WAIT_MS = 600;

/**
 * 20 游记编辑. `blogId` null is the entry from a trip (`/blog/new?tripId=`): the trip's blog is
 * opened, or a draft is generated first.
 */
export function BlogEditorScreen({
  blogId,
  tripId,
}: {
  blogId: string | null;
  tripId: string | null;
}) {
  if (blogId === null) return <NewBlog tripId={tripId} />;
  return <OpenedBlog key={blogId} blogId={blogId} />;
}

function Header({
  onBack,
  right,
}: {
  onBack: () => void;
  right?: { label: string; onPress: () => void; busy?: boolean; light?: boolean };
}) {
  const { t } = useTranslation('blog');
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('back')}
        onPress={onBack}
        hitSlop={8}
        style={styles.back}
      >
        <Ionicons name="chevron-back" size={24} color={colors.ink} />
      </Pressable>
      <Text accessibilityRole="header" style={styles.headerTitle}>
        {t('title')}
      </Text>
      {right ? (
        <Pressable
          accessibilityRole="button"
          disabled={right.busy}
          onPress={right.onPress}
          style={[styles.publish, right.light && styles.publishLight]}
        >
          <Text style={[styles.publishText, right.light && { color: colors.ink }]}>
            {right.label}
          </Text>
        </Pressable>
      ) : (
        <View style={styles.publish} />
      )}
    </View>
  );
}

function Message({ text, onBack }: { text: string; onBack: () => void }) {
  return (
    <View style={styles.screen}>
      <Header onBack={onBack} />
      <View style={styles.center}>
        <Text style={styles.message}>{text}</Text>
      </View>
    </View>
  );
}

const goBack = () => (router.canGoBack() ? router.back() : router.replace(routes.trips));

/** The entry of a trip without a blog: generate the draft, then open the blog. */
function NewBlog({ tripId }: { tripId: string | null }) {
  const { t } = useTranslation('blog');
  const [missing, setMissing] = useState(tripId === null);
  useEffect(() => {
    if (tripId === null) return;
    // Let the screen show "generating" before the (synchronous) work starts.
    const timer = setTimeout(() => {
      const id = ensureBlogForTrip(tripId);
      if (id) router.replace(routes.blog(id));
      else setMissing(true);
    }, 60);
    return () => clearTimeout(timer);
  }, [tripId]);

  if (missing) return <Message text={t('tripMissing')} onBack={goBack} />;
  return (
    <View style={styles.screen}>
      <Header onBack={goBack} />
      <View style={styles.center}>
        <ActivityIndicator color={colors.ink} />
        <Text style={styles.message}>{t('generating')}</Text>
      </View>
    </View>
  );
}

function OpenedBlog({ blogId }: { blogId: string }) {
  const { t } = useTranslation('blog');
  const opened = useMemo(() => openBlog(blogId), [blogId]);
  if (!opened.ok) {
    return (
      <Message text={t(opened.reason === 'notFound' ? 'notFound' : 'invalid')} onBack={goBack} />
    );
  }
  return <Editor blog={opened.blog} />;
}

type Picker =
  | { kind: 'photos'; resolve: (ids: string[]) => void }
  | { kind: 'cover'; resolve: (ids: string[]) => void }
  | { kind: 'note'; resolve: (id: string | null) => void };

function Editor({ blog }: { blog: OpenBlog }) {
  const { t } = useTranslation('blog');
  const { t: tPoi } = useTranslation('poi');
  const insets = useSafeAreaInsets();
  const blogId = blog.row.id;
  const tripId = blog.row.tripId;

  // The state of the blog that the header shows (a live query that leaves the document out, so
  // the editor's own saves do not rebuild the page).
  const { data: stateRows } = useLiveQuery(
    db
      .select({ storageState: blogs.storageState, ownerId: blogs.ownerId })
      .from(blogs)
      .where(eq(blogs.id, blogId)),
    [blogId],
  );
  const isPublic = stateRows[0]?.storageState === 'cloudPublic';

  const keyboard = useKeyboardPadding();
  const domRef = useRef<BlogEditorHandle>(null);
  const flushWaiters = useRef<(() => void)[]>([]);
  const [picker, setPicker] = useState<Picker | null>(null);
  const pendingPlace = useRef<{
    requestId: string;
    resolve: (place: PlaceChoice | null) => void;
  } | null>(null);

  // Asks the editor to hand over what it has, and waits (not for long) until it has.
  const flushEditor = useCallback(
    () =>
      new Promise<void>((resolve) => {
        const handle = domRef.current;
        if (!handle) {
          resolve();
          return;
        }
        const timer = setTimeout(done, FLUSH_WAIT_MS);
        function done() {
          clearTimeout(timer);
          flushWaiters.current = flushWaiters.current.filter((w) => w !== done);
          resolve();
        }
        flushWaiters.current.push(done);
        try {
          handle.flush();
        } catch {
          // The page has not finished loading: it has nothing to hand over.
          done();
        }
      }),
    [],
  );

  const leave = useCallback(async () => {
    await flushEditor();
    goBack();
  }, [flushEditor]);

  // Android's back button leaves the same way: the last change is saved first.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        void leave();
        return true;
      });
      return () => sub.remove();
    }, [leave]),
  );

  // Back from the place picker: the answer is in the picker-result store, or there is none.
  useFocusEffect(
    useCallback(() => {
      const pending = pendingPlace.current;
      if (!pending) return;
      pendingPlace.current = null;
      const answer = usePickerResults.getState().results[pending.requestId] as
        PoiPickResult | undefined;
      consumePickerResult(pending.requestId);
      pending.resolve(answer?.poiId ? placeChoice(answer.poiId) : null);
    }, []),
  );

  const callbacks = useMemo(
    () => ({
      onDoc: async (json: string) => {
        saveEditorDoc(blogId, json);
      },
      onTitle: async (title: string) => {
        saveTitle(blogId, title);
      },
      loadImages: (ids: string[]) => loadImageData(ids),
      pickPhotos: () => new Promise<string[]>((resolve) => setPicker({ kind: 'photos', resolve })),
      pickCover: async () => {
        const ids = await new Promise<string[]>((resolve) => setPicker({ kind: 'cover', resolve }));
        const id = ids[0] ?? null;
        if (id) saveCover(blogId, id);
        return id;
      },
      pickPlace: () =>
        new Promise<PlaceChoice | null>((resolve) => {
          const requestId = newRequestId();
          pendingPlace.current = { requestId, resolve };
          const last = lastStop(blogId);
          router.push(
            routes.pickPoi({ requestId, purpose: 'note', lat: last?.lat, lng: last?.lng }),
          );
        }),
      pickNote: async () => {
        const noteId = await new Promise<string | null>((resolve) =>
          setPicker({ kind: 'note', resolve }),
        );
        return noteId ? noteChoice(tripId, noteId) : null;
      },
      regenerate: async () => regenerateBlog(blogId),
      onFlushed: async () => {
        for (const waiter of [...flushWaiters.current]) waiter();
      },
    }),
    [blogId, tripId],
  );

  const strings = useMemo(() => editorStrings(t), [t]);
  const kindLabels = useMemo(
    () => (tPoi('type', { returnObjects: true }) as Record<string, string>) ?? {},
    [tPoi],
  );

  // The page is built once: its props are values that do not change, so the WebView is not sent
  // them again when this screen renders for another reason.
  const initial = useMemo(
    () => ({
      doc: JSON.stringify(blog.doc),
      title: blog.row.title,
      cover: blog.row.coverPhotoId,
      meta: metaLine(blog.row.tripSummary),
      banner: blog.row.generatedAt !== null ? draftBanner(t, blog.doc) : '',
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [blogId],
  );
  const bottomInset = insets.bottom;
  const editor = useMemo(
    () => (
      <BlogEditorDom
        ref={domRef}
        dom={DOM_OPTIONS}
        initialDoc={initial.doc}
        initialTitle={initial.title}
        meta={initial.meta}
        coverPhotoId={initial.cover}
        banner={initial.banner}
        strings={strings}
        kindLabels={kindLabels}
        bottomInset={bottomInset}
        {...callbacks}
      />
    ),
    [initial, strings, kindLabels, bottomInset, callbacks],
  );

  const publish = async () => {
    await flushEditor();
    if (!isPublic) {
      router.push(routes.blogPublish(blogId));
      return;
    }
    Alert.alert(t('public.title'), t('public.message'), [
      { text: t('common:cancel'), style: 'cancel' },
      { text: t('public.edit'), onPress: () => router.push(routes.blogPublish(blogId)) },
      {
        text: t('public.withdraw'),
        style: 'destructive',
        onPress: () => void withdraw(),
      },
    ]);
  };

  const withdraw = async () => {
    // The server hears of the withdrawal through the sync, which needs the account.
    if (getAccount().status !== 'signedIn' && !(await requestSignIn('cloudStorage'))) return;
    unpublishBlog(blogId);
  };

  return (
    <View style={styles.screen}>
      <Header
        onBack={() => void leave()}
        right={{
          label: t(isPublic ? 'published' : 'publish'),
          onPress: () => void publish(),
          light: isPublic,
        }}
      />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        onLayout={keyboard.onLayout}
      >
        <View style={[styles.flex, { paddingBottom: keyboard.padding }]}>
          <View style={styles.loading} pointerEvents="none">
            <ActivityIndicator color={colors.muted} />
          </View>
          {editor}
        </View>
      </KeyboardAvoidingView>

      {picker?.kind === 'photos' || picker?.kind === 'cover' ? (
        <PhotoPickerModal
          tripId={tripId}
          mode={picker.kind === 'photos' ? 'many' : 'one'}
          onDone={(ids) => {
            picker.resolve(ids);
            setPicker(null);
          }}
          onClose={() => {
            picker.resolve([]);
            setPicker(null);
          }}
        />
      ) : null}
      {picker?.kind === 'note' ? (
        <NotePickerModal
          tripId={tripId}
          onPick={(id) => {
            picker.resolve(id);
            setPicker(null);
          }}
          onClose={() => {
            picker.resolve(null);
            setPicker(null);
          }}
        />
      ) : null}
    </View>
  );
}

// ---- what the pickers give back ----------------------------------------------------------------

/** The last place of the blog, to open the place picker near it. */
function lastStop(blogId: string): { lat: number; lng: number } | null {
  const result = openBlog(blogId);
  if (!result.ok) return null;
  const stops = extractStops(result.blog.doc);
  const last = stops[stops.length - 1];
  return last ? { lat: last.lat, lng: last.lng } : null;
}

function placeChoice(poiId: string): PlaceChoice | null {
  const poi = poiByIdQuery(db, poiId).all()[0];
  if (!poi) return null;
  const name = pickPoiName(poi.names, i18n.language);
  return {
    provider: poi.provider,
    providerId: poi.providerId,
    name: name ?? i18n.getFixedT(null, 'blog')('draft.unnamed'),
    lat: poi.lat,
    lng: poi.lng,
    kind: poi.type,
  };
}

function noteChoice(tripId: string, noteId: string): NoteChoice | null {
  const note = tripNotesQuery(db, tripId)
    .all()
    .find((n) => n.id === noteId);
  const text = note ? noteText(note) : null;
  if (!note || text === null) return null;
  const poi = note.poiId ? notePoiQuery(db, note.poiId).all()[0] : undefined;
  return {
    noteId: note.id,
    text: text.slice(0, 5000),
    kind: note.kind === 'voice' ? 'voice' : 'text',
    time: note.createdAt,
    offsetMin: deviceOffsetMin(note.createdAt),
    place: poi ? pickPoiName(poi.names, i18n.language) : null,
    lat: note.lat,
    lng: note.lng,
  };
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.card },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 6,
    gap: 8,
  },
  back: { width: 44, height: 44, marginLeft: -10, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.ink },
  publish: {
    minWidth: 72,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  publishLight: { backgroundColor: colors.ground },
  publishText: { fontSize: 14, fontWeight: '700', color: colors.onInk },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  message: { fontSize: 15, color: colors.muted, textAlign: 'center' },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
