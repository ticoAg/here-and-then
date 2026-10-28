import Ionicons from '@expo/vector-icons/Ionicons';
import {
  evaluateCheckIn,
  poiDisplayName,
  joinTrip,
  leaveTrip,
  type Language,
  type NoteTripChoice,
  type PositionCandidate,
} from '@hereandthen/core';
import type { NoteKind } from '@hereandthen/db';
import type { TFunction } from 'i18next';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useActiveTrip } from '@/features/trips/active-trip';
import { i18n } from '@/i18n';
import {
  consumePickerResult,
  newRequestId,
  usePickerResult,
  type PoiPickResult,
} from '@/navigation/picker-result';
import { routes, type NoteFrom } from '@/navigation/routes';
import { useVoiceRecorder } from '@/platform/audio';
import { newId } from '@/platform/ids';
import { mediaFiles } from '@/platform/media-files';
import { mediaPicker } from '@/platform/media-picker';
import { transcriber } from '@/platform/transcriber';
import { colors, radii, spacing, text } from '@/ui/theme';

import { acquireFix, type FixResult } from './location-fix';
import { noteDir, voiceRel } from './media-paths';
import { JoinTripChip, PoiChip, PoiSuggestion, TripChip } from './NoteChips';
import { PhotoPanel } from './PhotoPanel';
import { matchPoiForNote } from './poi-link';
import { saveNote, type NotePosition } from './save-note';
import { stageVideo } from './stage-video';
import { resolveNoteTrip } from './trip-link';
import { useTranscription } from './use-transcription';
import { NOTE_PHOTO_LIMIT, usePhotoChoices } from './use-photo-choices';
import { usePoiById, useTripById } from './use-lookups';
import { VideoCaptureModal } from './VideoCaptureModal';
import { VideoPanel, type StagedVideo } from './VideoPanel';
import { VoicePanel, type SpokenLanguage } from './VoicePanel';

const KINDS: readonly NoteKind[] = ['text', 'voice', 'photoText', 'video'];

/** A device fix older than this is replaced by a new one when a check-in is saved. */
const REFRESH_FIX_AFTER_MS = 90_000;

type MatchState = 'idle' | 'matching' | 'done' | 'unavailable';

const SPOKEN_TO_WHISPER: Record<SpokenLanguage, Language | undefined> = {
  auto: undefined,
  'zh-Hans': 'zh-Hans',
  ja: 'ja',
  en: 'en',
};

/**
 * 18 随手记, the quick-note form (a modal). A note is a text, a voice recording (optionally
 * transcribed on the device), photos with a caption, or a video, and can also be a check-in.
 * It starts in the active trip and at the place matched to the device position; both can be
 * changed before saving. Saving never waits for the network: a note whose place could not be
 * matched is saved with `poiMatchPending` and settled later (`pending-poi.ts`).
 */
export function NewNoteScreen({
  tripId: requestedTripId,
  poiId: presetPoiId,
}: {
  tripId: string | null;
  poiId: string | null;
  from: NoteFrom;
}) {
  const { t } = useTranslation('notes');
  const insets = useSafeAreaInsets();
  const language = i18n.language || 'en';

  // ---- identity and cleanup -----------------------------------------------------------------
  const [noteId] = useState(() => newId());
  const saved = useRef(false);
  useEffect(
    () => () => {
      // Leaving without saving takes the media files of the draft with it.
      if (!saved.current) mediaFiles.removeDir(noteDir(noteId));
    },
    [noteId],
  );

  // ---- kind and content ---------------------------------------------------------------------
  const [kind, setKind] = useState<NoteKind>('text');
  const [body, setBody] = useState('');
  const [caption, setCaption] = useState('');

  // ---- trip -----------------------------------------------------------------------------------
  const activeTrip = useActiveTrip();
  const requestedTrip = useTripById(requestedTripId);
  const [tripOverride, setTripOverride] = useState<NoteTripChoice | null>(null);
  const tripChoice =
    tripOverride ?? resolveNoteTrip({ requestedTripId, activeTripId: activeTrip?.id ?? null });
  const trip =
    tripChoice.tripId == null
      ? null
      : tripChoice.tripId === activeTrip?.id
        ? activeTrip
        : tripChoice.tripId === requestedTrip?.id
          ? requestedTrip
          : null;
  const joinTarget = activeTrip ?? requestedTrip;
  const autoPoi = trip ? trip.autoPoi : true;
  const visibility = trip?.defaultVisibility ?? 'localOnly';

  // ---- position and place ---------------------------------------------------------------------
  const [fixResult, setFixResult] = useState<FixResult | null>(null);
  const [poiId, setPoiId] = useState<string | null>(presetPoiId);
  const [poiSource, setPoiSource] = useState<'auto' | 'manual' | null>(
    presetPoiId ? 'manual' : null,
  );
  /** The user chose or cleared the place: the app does not match over it. */
  const [poiTouched, setPoiTouched] = useState(presetPoiId != null);
  const [suggestion, setSuggestion] = useState<{ id: string; distanceM: number | null } | null>(
    null,
  );
  const [matchState, setMatchState] = useState<MatchState>('idle');
  const poi = usePoiById(poiId);
  const suggested = usePoiById(suggestion?.id ?? null);

  // ---- check-in ---------------------------------------------------------------------------------
  const [checkInOn, setCheckInOn] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);

  // ---- media ------------------------------------------------------------------------------------
  const recorder = useVoiceRecorder();
  const [micError, setMicError] = useState<'denied' | 'error' | null>(null);
  const [transcribeOn, setTranscribeOn] = useState(
    () => transcriber.isSupported() && transcriber.canDownload(),
  );
  const [spoken, setSpoken] = useState<SpokenLanguage>('auto');
  const [transcript, setTranscript] = useState('');
  const transcriptLang = useRef<string | null>(null);
  const transcription = useTranscription();
  const photos = usePhotoChoices();
  const [video, setVideo] = useState<StagedVideo | null>(null);
  const [videoBusy, setVideoBusy] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);

  // ---- saving -----------------------------------------------------------------------------------
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  // The position at the moment the form opens. The permission is asked once, here.
  useEffect(() => {
    let alive = true;
    void acquireFix({ ask: true, maxAgeMs: 60_000, timeoutMs: 10_000 }).then((result) => {
      if (alive) setFixResult(result);
    });
    return () => {
      alive = false;
    };
  }, []);

  const selectedPhotos = useMemo(
    () => photos.choices.filter((p) => photos.selected.includes(p.id)),
    [photos.choices, photos.selected],
  );

  /** Where the user can vouch from, in order of preference: the device, then photo GPS. */
  const candidates = useMemo<PositionCandidate[]>(() => {
    const list: PositionCandidate[] = [];
    const fix = fixResult?.fix;
    if (fix) {
      list.push({
        source: 'device',
        lat: fix.lat,
        lng: fix.lng,
        accuracyM: fix.accuracyM,
        timestamp: fix.timestamp,
        mocked: fix.mocked,
      });
    }
    if (kind === 'photoText') {
      for (const p of selectedPhotos) {
        if (p.lat != null && p.lng != null && p.takenAt != null) {
          list.push({ source: 'photo', photoId: p.id, lat: p.lat, lng: p.lng, takenAt: p.takenAt });
        }
      }
    }
    return list;
  }, [fixResult, kind, selectedPhotos]);

  const matchAt = candidates[0] ?? null;
  const matchKey = matchAt ? `${matchAt.lat.toFixed(4)},${matchAt.lng.toFixed(4)}` : null;
  const matchedFor = useRef<string | null>(null);

  // Match a place to the position, once per position, unless the user has taken over the place.
  useEffect(() => {
    if (!matchAt || !matchKey || poiTouched || !autoPoi || matchedFor.current === matchKey) return;
    matchedFor.current = matchKey;
    let alive = true;
    setMatchState('matching');
    void matchPoiForNote({
      lat: matchAt.lat,
      lng: matchAt.lng,
      accuracyM: matchAt.source === 'device' ? matchAt.accuracyM : null,
    })
      .then((result) => {
        if (!alive) return;
        const { match } = result;
        setMatchState(result.settled ? 'done' : 'unavailable');
        if (match.confidence === 'auto' && match.poi) {
          setPoiId(match.poi.id);
          setPoiSource('auto');
        } else if (match.confidence === 'suggest' && match.poi) {
          setSuggestion({ id: match.poi.id, distanceM: match.distanceM });
        }
      })
      .catch(() => alive && setMatchState('unavailable'));
    return () => {
      alive = false;
    };
    // `matchAt` is covered by `matchKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchKey, poiTouched, autoPoi]);

  const evaluation = useMemo(
    () =>
      evaluateCheckIn({
        candidates,
        poi: poi ? { lat: poi.lat, lng: poi.lng } : null,
        now,
      }),
    [candidates, poi, now],
  );
  const poiName = poi ? poiDisplayName(poi.names, language) || null : null;
  const poiDistance = poi ? evaluation.distanceM : null;

  // ---- the place picker -------------------------------------------------------------------------
  const [requestId] = useState(() => newRequestId());
  const picked = usePickerResult<PoiPickResult>(requestId);
  useEffect(() => {
    if (!picked) return;
    // The picker answers through a store outside React: applying it here is the subscription.
    /* eslint-disable react-hooks/set-state-in-effect */
    setPoiId(picked.poiId);
    setPoiSource(picked.poiId ? 'manual' : null);
    setPoiTouched(true);
    setSuggestion(null);
    if (!picked.poiId) setCheckInOn(false);
    /* eslint-enable react-hooks/set-state-in-effect */
    consumePickerResult(requestId);
  }, [picked, requestId]);

  const openPicker = () =>
    router.push(
      routes.pickPoi({
        purpose: checkInOn ? 'checkIn' : 'note',
        requestId,
        lat: matchAt?.lat,
        lng: matchAt?.lng,
        poiId: poiId ?? undefined,
      }),
    );

  // ---- voice -------------------------------------------------------------------------------------
  const voiceFile = voiceRel(noteId);
  const voiceUri = mediaFiles.uriOf(voiceFile);

  const toggleRecording = async () => {
    if (recorder.state === 'recording') {
      await recorder.stop();
      return;
    }
    setMicError(null);
    mediaFiles.ensureDir(noteDir(noteId));
    const result = await recorder.start(voiceUri);
    if (result !== 'ok') setMicError(result);
  };

  const discardRecording = () => {
    recorder.reset();
    mediaFiles.remove(voiceFile);
    transcription.cancel();
    transcription.reset();
    setTranscript('');
    transcriptLang.current = null;
  };

  const runTranscription = useCallback(async () => {
    const result = await transcription.run(voiceUri, SPOKEN_TO_WHISPER[spoken]);
    if (result) {
      setTranscript(result.text);
      transcriptLang.current = result.language;
    }
  }, [transcription, voiceUri, spoken]);

  // When a recording stops and transcription is on, transcribe it unless there is text already.
  const lastAutoTranscribed = useRef(0);
  useEffect(() => {
    if (
      recorder.state === 'stopped' &&
      recorder.durationMs > 0 &&
      transcribeOn &&
      transcript.trim() === '' &&
      transcription.state.status === 'idle' &&
      lastAutoTranscribed.current !== recorder.durationMs
    ) {
      lastAutoTranscribed.current = recorder.durationMs;
      void runTranscription();
    }
  }, [
    recorder.state,
    recorder.durationMs,
    transcribeOn,
    transcript,
    transcription.state.status,
    runTranscription,
  ]);

  // ---- video -------------------------------------------------------------------------------------
  const takeVideo = async (cacheUri: string, knownDurationMs: number | null) => {
    setVideoBusy(true);
    setVideoError(null);
    try {
      mediaFiles.ensureDir(noteDir(noteId));
      setVideo(await stageVideo({ noteId, cacheUri, knownDurationMs, previous: video }));
    } catch (e) {
      setVideoError(t('video.failed', { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setVideoBusy(false);
    }
  };

  const chooseVideo = async () => {
    const picked = await mediaPicker.pickVideo();
    if (picked) await takeVideo(picked.uri, picked.durationMs);
  };

  // ---- photo tab ---------------------------------------------------------------------------------
  const { activate: activatePhotos } = photos;
  useEffect(() => {
    if (kind === 'photoText') activatePhotos();
  }, [kind, activatePhotos]);

  // ---- saving ------------------------------------------------------------------------------------
  const effectiveCheckIn = checkInOn && poiId != null;
  const hasContent =
    body.trim() !== '' ||
    caption.trim() !== '' ||
    recorder.durationMs > 0 ||
    transcript.trim() !== '' ||
    photos.selected.length > 0 ||
    video != null;

  const contentReady =
    kind === 'text'
      ? body.trim() !== ''
      : kind === 'voice'
        ? recorder.durationMs > 0
        : kind === 'photoText'
          ? photos.selected.length > 0 || caption.trim() !== ''
          : video != null;
  const canSave = !saving && (contentReady || effectiveCheckIn);

  const cancel = () => {
    if (!hasContent) {
      router.back();
      return;
    }
    Alert.alert(t('discard.title'), t('discard.message'), [
      { text: t('discard.keep'), style: 'cancel' },
      { text: t('discard.confirm'), style: 'destructive', onPress: () => router.back() },
    ]);
  };

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setSaveFailed(false);
    try {
      if (recorder.state === 'recording') await recorder.stop();
      transcription.cancel();

      // A check-in vouches for "now": refresh a fix that has gone stale while the form was open.
      let fix = fixResult?.fix ?? null;
      if (effectiveCheckIn && (!fix || Date.now() - fix.timestamp > REFRESH_FIX_AFTER_MS)) {
        const fresh = await acquireFix({ ask: false, maxAgeMs: 10_000, timeoutMs: 6_000 });
        if (fresh.fix) fix = fresh.fix;
      }
      const at = Date.now();
      const list: PositionCandidate[] = [];
      if (fix) {
        list.push({
          source: 'device',
          lat: fix.lat,
          lng: fix.lng,
          accuracyM: fix.accuracyM,
          timestamp: fix.timestamp,
          mocked: fix.mocked,
        });
      }
      list.push(...candidates.filter((c) => c.source === 'photo'));
      const result = evaluateCheckIn({
        candidates: list,
        poi: poi ? { lat: poi.lat, lng: poi.lng } : null,
        now: at,
      });

      let position: NotePosition | null = null;
      const chosen = result.chosen;
      if (chosen) {
        position = {
          lat: chosen.lat,
          lng: chosen.lng,
          source: chosen.source,
          accuracyM: chosen.source === 'device' ? chosen.accuracyM : null,
        };
      } else if (poi && poiSource === 'manual') {
        position = { lat: poi.lat, lng: poi.lng, source: 'manual', accuracyM: null };
      }

      const hasVoice = kind === 'voice' && recorder.durationMs > 0;
      const voiceMs = hasVoice ? Math.max(recorder.durationMs, 1) : 0;
      const matchNeverRan = matchState === 'idle' || matchState === 'matching';
      saveNote({
        id: noteId,
        kind,
        body: kind === 'text' ? body : kind === 'photoText' ? caption : '',
        voice: hasVoice
          ? {
              mediaRef: voiceFile,
              durationMs: voiceMs,
              transcript: transcribeOn || transcript.trim() !== '' ? transcript : '',
              transcriptLang: transcriptLang.current ?? SPOKEN_TO_WHISPER[spoken] ?? null,
            }
          : undefined,
        video:
          kind === 'video' && video
            ? {
                mediaRef: video.mediaRef,
                mediaThumbRef: video.thumbRef,
                durationMs: video.durationMs,
              }
            : undefined,
        photoIds: kind === 'photoText' ? photos.selected : [],
        trip: tripChoice,
        visibility,
        poi: poiId && poiSource ? { id: poiId, source: poiSource } : null,
        position,
        checkIn: {
          on: effectiveCheckIn,
          onSite: effectiveCheckIn && result.onSite,
          distanceM: effectiveCheckIn ? result.distanceM : null,
        },
        // No place yet, a position to match, matching enabled, and no final answer: settle later.
        poiMatchPending:
          poiId == null &&
          position != null &&
          !poiTouched &&
          autoPoi &&
          (matchNeverRan || matchState === 'unavailable'),
        now: at,
      });
      saved.current = true;
      router.back();
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  };

  // ---- rendering ---------------------------------------------------------------------------------
  const recording = recorder.state === 'recording';
  const poiBusy = fixResult == null || matchState === 'matching';
  const checkInLine = checkInStatus({
    t,
    hasPoi: poiId != null,
    fixStatus: fixResult?.status ?? 'none',
    evaluation,
    waiting: fixResult == null,
  });
  const storageText = t(`storage.${visibility}`);

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" onPress={cancel} style={styles.headerSide}>
          <Text style={styles.headerText}>{t('common:cancel')}</Text>
        </Pressable>
        <Text style={styles.title}>{t('title')}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !canSave }}
          disabled={!canSave}
          onPress={() => void save()}
          style={[styles.headerSide, styles.headerRight]}
        >
          <Text style={[styles.headerText, styles.saveText, !canSave && styles.saveDisabled]}>
            {saving ? t('saving') : t('save')}
          </Text>
        </Pressable>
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
          <View style={styles.chips}>
            {trip ? (
              <TripChip name={trip.name} onLeave={() => setTripOverride(leaveTrip(tripChoice))} />
            ) : joinTarget && tripChoice.tripId == null ? (
              <JoinTripChip onPress={() => setTripOverride(joinTrip(tripChoice, joinTarget.id))} />
            ) : null}
            <PoiChip
              name={poiName}
              source={poiSource}
              distanceM={poiDistance}
              busy={poiBusy && !poiTouched && autoPoi}
              pending={matchState === 'unavailable'}
              onPress={openPicker}
            />
            {!poi && suggestion && suggested ? (
              <PoiSuggestion
                name={poiDisplayName(suggested.names, language) || t('poi.unnamed')}
                distanceM={suggestion.distanceM}
                onAccept={() => {
                  setPoiId(suggestion.id);
                  setPoiSource('manual');
                  setPoiTouched(true);
                  setSuggestion(null);
                }}
              />
            ) : null}
          </View>

          <View
            accessibilityRole="tablist"
            accessibilityLabel={t('kind.label')}
            style={styles.tabs}
          >
            {KINDS.map((k) => (
              <Pressable
                key={k}
                accessibilityRole="tab"
                accessibilityState={{ selected: kind === k }}
                disabled={recording && k !== 'voice'}
                onPress={() => setKind(k)}
                style={[styles.tab, kind === k && styles.tabOn]}
              >
                <Text style={[styles.tabText, kind === k && styles.tabTextOn]}>
                  {t(`kind.${k}`)}
                </Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.panel}>
            {kind === 'text' ? (
              <TextInput
                accessibilityLabel={t('text.label')}
                value={body}
                onChangeText={setBody}
                placeholder={t('text.placeholder')}
                placeholderTextColor={colors.muted}
                multiline
                autoFocus
                style={styles.textInput}
              />
            ) : null}
            {kind === 'voice' ? (
              <VoicePanel
                recorder={recorder}
                fileUri={voiceUri}
                transcribe={transcribeOn}
                onTranscribeChange={setTranscribeOn}
                transcriptionAvailable={transcriber.isSupported()}
                language={spoken}
                onLanguageChange={setSpoken}
                transcript={transcript}
                onTranscriptChange={setTranscript}
                transcription={transcription.state}
                onRunTranscription={() => void runTranscription()}
                onCancelTranscription={transcription.cancel}
                onDiscard={discardRecording}
                onToggleRecording={() => void toggleRecording()}
                micError={micError}
              />
            ) : null}
            {kind === 'photoText' ? (
              <PhotoPanel
                choices={photos.choices}
                selected={photos.selected}
                onToggle={photos.toggle}
                onPickFromLibrary={() => void photos.pickFromLibrary()}
                resolving={photos.resolving}
                notIndexed={photos.notIndexed}
                max={NOTE_PHOTO_LIMIT}
                caption={caption}
                onCaptionChange={setCaption}
              />
            ) : null}
            {kind === 'video' ? (
              <VideoPanel
                video={video}
                busy={videoBusy}
                error={videoError}
                onRecord={() => setCameraOpen(true)}
                onChoose={() => void chooseVideo()}
              />
            ) : null}
          </View>

          <View style={styles.checkCard}>
            <View style={[styles.checkIcon, effectiveCheckIn && styles.checkIconOn]}>
              <Ionicons
                name="location"
                size={22}
                color={effectiveCheckIn ? colors.onInk : colors.ink}
              />
            </View>
            <View style={styles.checkText}>
              <Text style={styles.checkTitle}>
                {poiName ? t('checkIn.titleAt', { poi: poiName }) : t('checkIn.title')}
              </Text>
              <Text style={text.caption}>{checkInLine}</Text>
            </View>
            <Switch
              accessibilityLabel={t('checkIn.title')}
              value={effectiveCheckIn}
              disabled={poiId == null}
              onValueChange={setCheckInOn}
              trackColor={{ false: colors.border, true: colors.ink }}
              thumbColor={colors.card}
            />
          </View>

          <View style={styles.visibility}>
            <Text style={styles.visibilityLabel}>{t('visibility.label')}</Text>
            <View style={styles.visibilityValue}>
              <Text style={styles.visibilityText}>
                {trip ? t('visibility.followTrip', { state: storageText }) : storageText}
              </Text>
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{t('visibility.badge')}</Text>
              </View>
            </View>
          </View>

          {saveFailed ? <Text style={styles.error}>{t('saveFailed')}</Text> : null}
        </ScrollView>
      </KeyboardAvoidingView>

      <VideoCaptureModal
        visible={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onRecorded={(uri) => {
          setCameraOpen(false);
          void takeVideo(uri, null);
        }}
      />
    </View>
  );
}

function checkInStatus(args: {
  t: TFunction;
  hasPoi: boolean;
  fixStatus: FixResult['status'];
  evaluation: ReturnType<typeof evaluateCheckIn>;
  waiting: boolean;
}): string {
  const { t, evaluation } = args;
  if (!args.hasPoi) return t('checkIn.needPoi');
  if (args.waiting) return t('checkIn.locating');
  if (evaluation.onSite && evaluation.distanceM != null) {
    return t('checkIn.onSite', { m: Math.round(evaluation.distanceM) });
  }
  if (evaluation.reason === 'no-position') {
    return args.fixStatus === 'mocked'
      ? t('checkIn.mocked')
      : args.fixStatus === 'denied' || args.fixStatus === 'off'
        ? t('checkIn.noPermission')
        : t('checkIn.noPosition');
  }
  const m = Math.round(evaluation.distanceM ?? 0);
  switch (evaluation.reason) {
    case 'too-far':
      return t('checkIn.tooFar', { m });
    case 'stale':
      return t('checkIn.stale', { m });
    case 'inaccurate':
      return t('checkIn.inaccurate', { m });
    case 'mocked':
      return t('checkIn.mocked');
    default:
      return t('checkIn.noPosition');
  }
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.card },
  header: {
    height: 44,
    paddingHorizontal: spacing.gutter,
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerSide: { width: 64, height: 44, justifyContent: 'center' },
  headerRight: { alignItems: 'flex-end' },
  headerText: { fontSize: 15, color: colors.ink },
  saveText: { fontWeight: '700' },
  saveDisabled: { color: colors.placeholder },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.ink },
  content: { paddingHorizontal: spacing.gutter, paddingTop: 12, gap: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tabs: {
    flexDirection: 'row',
    gap: 3,
    padding: 3,
    borderRadius: radii.tile,
    backgroundColor: '#E3E6E1',
  },
  tab: {
    flex: 1,
    height: 36,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabOn: { backgroundColor: colors.card },
  tabText: { fontSize: 14, fontWeight: '500', color: colors.ink },
  tabTextOn: { fontWeight: '700' },
  panel: { minHeight: 240 },
  textInput: {
    minHeight: 240,
    paddingVertical: 4,
    fontSize: 17,
    lineHeight: 27,
    color: colors.ink,
    textAlignVertical: 'top',
  },
  checkCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.tabBorder,
  },
  checkIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.tile,
    backgroundColor: colors.ground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkIconOn: { backgroundColor: colors.ink },
  checkText: { flex: 1, gap: 2 },
  checkTitle: { fontSize: 15, fontWeight: '700', color: colors.ink },
  visibility: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  visibilityLabel: { fontSize: 14, color: colors.ink },
  visibilityValue: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  visibilityText: { fontSize: 14, color: colors.inkSoft },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: colors.surface2,
  },
  badgeText: { fontSize: 11, color: colors.inkSoft },
  error: {
    fontSize: 13,
    lineHeight: 19,
    color: colors.error,
    padding: 10,
    borderRadius: radii.inset,
    backgroundColor: colors.errorBg,
  },
});
