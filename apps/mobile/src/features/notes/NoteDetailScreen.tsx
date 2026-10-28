import Ionicons from '@expo/vector-icons/Ionicons';
import {
  decideOnSite,
  formatCoordinates,
  joinTrip,
  leaveTrip,
  type Language,
} from '@hereandthen/core';
import {
  noteDetailQuery,
  notePhotosQuery,
  notePoiQuery,
  notePoiUsedQuery,
  setNotePoiQuery,
  setNoteTripQuery,
  softDeleteNote,
  updateNoteContentQuery,
} from '@hereandthen/db';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { db } from '@/db';
import { formatCaptureDate } from '@/features/photo/format';
import { useActiveTrip } from '@/features/trips/active-trip';
import { i18n } from '@/i18n';
import {
  consumePickerResult,
  newRequestId,
  usePickerResult,
  type PoiPickResult,
} from '@/navigation/picker-result';
import { routes } from '@/navigation/routes';
import { mediaFiles } from '@/platform/media-files';
import { transcriber } from '@/platform/transcriber';
import { MonoText } from '@/ui/MonoText';
import { colors, radii, spacing, text } from '@/ui/theme';

import { noteDir } from './media-paths';
import { JoinTripChip, PoiChip, TripChip } from './NoteChips';
import { NotePhotoThumb } from './PhotoPanel';
import { poiDisplayName } from './poi-display';
import { afterNoteTripChanged } from './trip-link';
import { usePoiById, useTripById } from './use-lookups';
import { useTranscription } from './use-transcription';
import { VideoPreview } from './VideoPreview';
import {
  RecordingPlayback,
  SpokenLanguageChips,
  TranscriptionStatus,
  type SpokenLanguage,
} from './VoicePanel';

const SAVE_DEBOUNCE_MS = 700;

const SPOKEN_TO_WHISPER: Record<SpokenLanguage, Language | undefined> = {
  auto: undefined,
  'zh-Hans': 'zh-Hans',
  ja: 'ja',
  en: 'en',
};

function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace(routes.map);
}

/**
 * `/note/[id]`: a saved note. The text (or the transcript of a voice note) is edited in place and
 * saved as the user types; the place can be changed, the note can be taken out of its trip (or put
 * into the active one), and it can be deleted. Voice and video play here.
 */
export function NoteDetailScreen({ id }: { id: string }) {
  const { t } = useTranslation('notes');
  const insets = useSafeAreaInsets();
  const language = i18n.language || 'en';

  const { data } = useLiveQuery(noteDetailQuery(db, id), [id]);
  const note = data[0];
  const { data: photoRows } = useLiveQuery(notePhotosQuery(db, id), [id]);

  const activeTrip = useActiveTrip();
  const noteTrip = useTripById(note?.tripId ?? null);
  const poi = usePoiById(note?.poiId ?? null);
  const poiName = poi ? poiDisplayName(poi.names, language) : null;

  // ---- editing the text -------------------------------------------------------------------------
  const [draft, setDraft] = useState<string | null>(null);
  const isVoice = note?.kind === 'voice';
  const stored = (isVoice ? note?.transcript : note?.body) ?? '';
  const shown = draft ?? stored;
  const latest = useRef({ draft, isVoice });
  latest.current = { draft, isVoice };

  const write = (value: string) => {
    const trimmed = value.trim();
    updateNoteContentQuery(
      db,
      latest.current.isVoice
        ? { id, transcript: trimmed === '' ? null : trimmed, now: Date.now() }
        : { id, body: trimmed === '' ? null : trimmed, now: Date.now() },
    ).run();
  };

  useEffect(() => {
    if (draft == null) return;
    const timer = setTimeout(() => write(draft), SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // `write` only reads refs and `id`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  // Leaving with a change that the debounce has not written yet writes it now.
  useEffect(
    () => () => {
      if (latest.current.draft != null) write(latest.current.draft);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // ---- transcription of a voice note ------------------------------------------------------------
  const [spoken, setSpoken] = useState<SpokenLanguage>('auto');
  const transcription = useTranscription();
  const transcribeNow = async () => {
    if (!note?.mediaRef) return;
    const result = await transcription.run(
      mediaFiles.uriOf(note.mediaRef),
      SPOKEN_TO_WHISPER[spoken],
    );
    if (result) {
      updateNoteContentQuery(db, {
        id,
        transcript: result.text === '' ? null : result.text,
        transcriptLang: result.language,
        now: Date.now(),
      }).run();
      setDraft(null);
    }
  };

  // ---- the place ----------------------------------------------------------------------------------
  const [requestId] = useState(() => newRequestId());
  const picked = usePickerResult<PoiPickResult>(requestId);
  useEffect(() => {
    if (!picked || !note) return;
    consumePickerResult(requestId);
    const target = picked.poiId ? notePoiQuery(db, picked.poiId).all()[0] : undefined;
    let onSite: boolean | undefined;
    let checkInDistanceM: number | null | undefined;
    if (note.checkIn) {
      // The fix of a check-in was judged fresh when the note was saved; a photo's age is not
      // known now, so only a device position can vouch for a place that is picked later.
      if (target && note.lat != null && note.lng != null) {
        const decision = decideOnSite({
          position: { lat: note.lat, lng: note.lng },
          poi: target,
          evidence:
            note.locationSource === 'device'
              ? { source: 'device', accuracyM: note.locationAccuracyM, ageMs: 0, mocked: false }
              : { source: 'photo', ageMs: Number.POSITIVE_INFINITY },
        });
        onSite = decision.onSite;
        checkInDistanceM = decision.distanceM;
      } else {
        onSite = false;
        checkInDistanceM = null;
      }
    }
    const now = Date.now();
    db.transaction((tx) => {
      setNotePoiQuery(tx, {
        id,
        poiId: picked.poiId,
        source: picked.poiId ? 'manual' : null,
        onSite,
        checkInDistanceM,
        now,
      }).run();
      if (picked.poiId) notePoiUsedQuery(tx, { poiId: picked.poiId, now }).run();
    });
  }, [picked, note, id, requestId]);

  const changePoi = () =>
    router.push(
      routes.pickPoi({
        purpose: note?.checkIn ? 'checkIn' : 'note',
        requestId,
        lat: note?.lat ?? undefined,
        lng: note?.lng ?? undefined,
        poiId: note?.poiId ?? undefined,
      }),
    );

  // ---- the trip -----------------------------------------------------------------------------------
  const changeTrip = (join: boolean) => {
    if (!note) return;
    const current = {
      tripId: note.tripId,
      tripSource: note.tripSource,
      excludedTripId: note.excludedTripId,
    };
    const next = join && activeTrip ? joinTrip(current, activeTrip.id) : leaveTrip(current);
    setNoteTripQuery(db, { id, choice: next, now: Date.now() }).run();
    afterNoteTripChanged({ noteId: id, joinedTripId: next.tripId, leftTripId: note.tripId });
  };

  // ---- deleting -----------------------------------------------------------------------------------
  const confirmDelete = () =>
    Alert.alert(t('detail.deleteTitle'), t('detail.deleteMessage'), [
      { text: t('common:cancel'), style: 'cancel' },
      {
        text: t('detail.delete'),
        style: 'destructive',
        onPress: () => {
          if (!note) return;
          latest.current = { draft: null, isVoice };
          setDraft(null);
          softDeleteNote(db, { id, now: Date.now() });
          mediaFiles.removeDir(noteDir(id));
          afterNoteTripChanged({ noteId: id, joinedTripId: null, leftTripId: note.tripId });
          goBack();
        },
      },
    ]);

  if (!note) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
        <Header title={t('detail.title')} back={t('common:back')} />
        <View style={styles.empty}>
          <Text style={text.cardTitle}>{t('detail.notFound')}</Text>
        </View>
      </View>
    );
  }

  const inTrip = note.tripId != null;
  const canJoin = !inTrip && activeTrip != null;
  const poiSource = note.poiSource;
  const distance = note.checkIn ? note.checkInDistanceM : null;
  const hasPosition = note.lat != null && note.lng != null;

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
      <Header
        title={t(`kind.${note.kind}`)}
        back={t('common:back')}
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('detail.delete')}
            onPress={confirmDelete}
            hitSlop={8}
            style={styles.headerButton}
          >
            <Ionicons name="trash-outline" size={22} color={colors.ink} />
          </Pressable>
        }
      />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.date}>{formatCaptureDate(note.createdAt, null, language)}</Text>

        <View style={styles.chips}>
          {inTrip && noteTrip ? (
            <TripChip name={noteTrip.name} onLeave={() => changeTrip(false)} />
          ) : canJoin ? (
            <JoinTripChip onPress={() => changeTrip(true)} />
          ) : null}
          <PoiChip
            name={poiName}
            source={poiSource}
            distanceM={distance}
            pending={note.poiMatchPending}
            onPress={changePoi}
          />
          {note.checkIn ? (
            <View style={[styles.checkBadge, note.onSite && styles.checkBadgeOn]}>
              <Ionicons
                name={note.onSite ? 'checkmark-circle' : 'location-outline'}
                size={14}
                color={note.onSite ? colors.onInk : colors.ink}
              />
              <Text style={[styles.checkBadgeText, note.onSite && styles.checkBadgeTextOn]}>
                {note.onSite ? t('detail.onSite') : t('detail.checkedIn')}
              </Text>
            </View>
          ) : null}
        </View>

        {note.kind === 'voice' && note.mediaRef ? (
          <View style={styles.block}>
            <RecordingPlayback uri={mediaFiles.uriOf(note.mediaRef)} />
            {transcriber.isSupported() ? (
              <>
                <SpokenLanguageChips value={spoken} onChange={setSpoken} />
                <TranscriptionStatus
                  state={transcription.state}
                  hasAudio
                  onRun={() => void transcribeNow()}
                  onCancel={transcription.cancel}
                />
              </>
            ) : null}
          </View>
        ) : null}

        {note.kind === 'video' && note.mediaRef ? (
          <VideoPreview
            mediaRef={note.mediaRef}
            thumbRef={note.mediaThumbRef}
            durationMs={note.durationMs}
          />
        ) : null}

        {note.kind === 'photoText' ? <PhotoStrip photos={photoRows} /> : null}

        {note.kind !== 'video' ? (
          <TextInput
            accessibilityLabel={isVoice ? t('voice.transcriptLabel') : t('text.label')}
            value={shown}
            onChangeText={setDraft}
            placeholder={isVoice ? t('voice.transcriptPlaceholder') : t('text.placeholder')}
            placeholderTextColor={colors.muted}
            multiline
            style={styles.textInput}
          />
        ) : null}

        <View style={styles.meta}>
          <MetaRow label={t('detail.position')}>
            {hasPosition ? (
              <MonoText style={styles.metaValue}>
                {formatCoordinates({ lat: note.lat!, lng: note.lng! })}
              </MonoText>
            ) : (
              <Text style={styles.metaMuted}>{t('detail.noPosition')}</Text>
            )}
          </MetaRow>
          <MetaRow label={t('visibility.label')}>
            <View style={styles.visibilityValue}>
              <Text style={styles.metaValue}>{t(`storage.${note.storageState}`)}</Text>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{t('visibility.badge')}</Text>
              </View>
            </View>
          </MetaRow>
        </View>
      </ScrollView>
    </View>
  );
}

function PhotoStrip({
  photos,
}: {
  photos: readonly { id: string; sourceKind: 'mediastore' | 'folder' | 'photokit'; sourceId: string }[];
}) {
  const { t } = useTranslation('notes');
  if (photos.length === 0) return <Text style={text.caption}>{t('detail.noPhotos')}</Text>;
  const size = 96;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
      {photos.map((photo) => (
        <Pressable
          key={photo.id}
          accessibilityRole="imagebutton"
          onPress={() => router.push(routes.photo(photo.id))}
        >
          <NotePhotoThumb photo={photo} size={size} />
        </Pressable>
      ))}
    </ScrollView>
  );
}

function MetaRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.metaRow}>
      <Text style={styles.metaLabel}>{label}</Text>
      <View style={styles.metaRight}>{children}</View>
    </View>
  );
}

function Header({
  title,
  back,
  right,
}: {
  title: string;
  back: string;
  right?: React.ReactNode;
}) {
  return (
    <View style={styles.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={back}
        onPress={goBack}
        hitSlop={8}
        style={styles.headerButton}
      >
        <Ionicons name="chevron-back" size={24} color={colors.ink} />
      </Pressable>
      <Text style={styles.title}>{title}</Text>
      <View style={styles.headerRight}>{right}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.card },
  header: {
    height: 44,
    paddingHorizontal: spacing.gutter - 6,
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerRight: { width: 44, alignItems: 'flex-end' },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.ink },
  empty: { padding: spacing.gutter, alignItems: 'center' },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 8, gap: 14 },
  date: { fontSize: 13, color: colors.muted },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  checkBadge: {
    height: 32,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  checkBadgeOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  checkBadgeText: { fontSize: 13, color: colors.ink },
  checkBadgeTextOn: { color: colors.onInk },
  block: { gap: 12, padding: 14, borderRadius: 18, backgroundColor: colors.ground },
  strip: { gap: 6 },
  textInput: {
    minHeight: 120,
    paddingVertical: 4,
    fontSize: 17,
    lineHeight: 27,
    color: colors.ink,
    textAlignVertical: 'top',
  },
  meta: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.tabBorder },
  metaRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.tabBorder,
  },
  metaLabel: { fontSize: 14, color: colors.ink },
  metaRight: { flexShrink: 1, alignItems: 'flex-end' },
  metaValue: { fontSize: 14, color: colors.inkSoft },
  metaMuted: { fontSize: 14, color: colors.muted },
  visibilityValue: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: colors.surface2,
  },
  badgeText: { fontSize: 11, color: colors.inkSoft },
});
