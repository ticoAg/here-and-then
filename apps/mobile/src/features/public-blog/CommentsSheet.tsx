import Ionicons from '@expo/vector-icons/Ionicons';
import { COMMENT_MAX_LENGTH, formatPublicTaken, type PublicCommentDto } from '@hereandthen/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { requestSignIn, useAccount } from '@/features/account/account-store';
import { formatNumber } from '@/ui/format';
import { Notice } from '@/ui/Notice';
import { colors, radii, text } from '@/ui/theme';

import { ContentApiError } from '../public-content';
import { fetchComments, removeComment, sendComment } from './blog-client';

const SHEET_HEIGHT = '78%';

/** `2026-10-05 14:32` in the phone's own time zone. */
const commentTime = (createdAt: number) =>
  formatPublicTaken({
    takenAt: createdAt,
    takenOffsetMin: -new Date(createdAt).getTimezoneOffset(),
    takenDate: null,
  }) ?? '';

/**
 * The comments of a public blog (the comment button of screen 22): newest first, paged, with a
 * box to write one when signed in and a delete link on the comments the viewer may delete (their
 * own, or any on their blog). `onCount` tells the screen the new total so the bar stays right.
 */
export function CommentsSheet({
  blogId,
  visible,
  total,
  onClose,
  onCount,
}: {
  blogId: string;
  visible: boolean;
  /** The count the screen shows; used until the first page says otherwise. */
  total: number;
  onClose: () => void;
  onCount: (total: number) => void;
}) {
  // An overlay of the screen, not a `Modal`: the sign-in screen is a route and would open
  // underneath a native modal.
  if (!visible) return null;
  return (
    <View style={StyleSheet.absoluteFill}>
      <Panel blogId={blogId} initialTotal={total} onClose={onClose} onCount={onCount} />
    </View>
  );
}

type Load = 'loading' | 'ready' | 'error';

function Panel({
  blogId,
  initialTotal,
  onClose,
  onCount,
}: {
  blogId: string;
  initialTotal: number;
  onClose: () => void;
  onCount: (total: number) => void;
}) {
  const { t } = useTranslation('publicBlog');
  const insets = useSafeAreaInsets();
  const userId = useAccount((s) => s.user?.userId ?? null);
  const [load, setLoad] = useState<Load>('loading');
  const [items, setItems] = useState<PublicCommentDto[]>([]);
  const [total, setTotal] = useState(initialTotal);
  const [cursor, setCursor] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  // The back button closes the sheet before it leaves the screen.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  // The first page, and again when the account changes (what may be deleted depends on who asks).
  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    fetchComments(blogId, null, { signal: controller.signal }).then(
      (page) => {
        setItems(page.comments);
        setTotal(page.total);
        setCursor(page.nextCursor);
        setLoad('ready');
        onCount(page.total);
      },
      (e: unknown) => {
        if (e instanceof ContentApiError && e.kind === 'aborted') return;
        setLoad('error');
      },
    );
    return () => controller.abort();
  }, [blogId, userId, onCount]);

  const retry = useCallback(() => {
    setLoad('loading');
    fetchComments(blogId, null).then(
      (page) => {
        setItems(page.comments);
        setTotal(page.total);
        setCursor(page.nextCursor);
        setLoad('ready');
        onCount(page.total);
      },
      () => setLoad('error'),
    );
  }, [blogId, onCount]);

  const loadMore = async () => {
    if (!cursor || more) return;
    setMore(true);
    try {
      const page = await fetchComments(blogId, cursor);
      // A comment written meanwhile could appear twice across pages: keep the first.
      setItems((list) => {
        const seen = new Set(list.map((c) => c.id));
        return [...list, ...page.comments.filter((c) => !seen.has(c.id))];
      });
      setCursor(page.nextCursor);
      setTotal(page.total);
    } catch {
      setProblem(t('comments.loadFailed'));
    } finally {
      setMore(false);
    }
  };

  const words = (e: unknown, fallback: string) => {
    if (e instanceof ContentApiError) {
      if (e.status === 429) return t('comments.rateLimited');
      if (e.kind === 'notFound') return t('comments.gone');
    }
    return fallback;
  };

  const send = async () => {
    const body = draft.trim();
    if (body === '' || sending) return;
    if (!(await requestSignIn('account'))) return;
    setSending(true);
    setProblem(null);
    try {
      const made = await sendComment(blogId, body);
      setItems((list) => [made, ...list.filter((c) => c.id !== made.id)]);
      setTotal((n) => n + 1);
      onCount(total + 1);
      setDraft('');
    } catch (e) {
      if (e instanceof ContentApiError && e.kind === 'unauthorized') {
        // The session ran out: ask for the sign-in again on the next try.
        setProblem(t('state.unauthorized'));
      } else {
        setProblem(words(e, t('comments.sendFailed')));
      }
    } finally {
      setSending(false);
    }
  };

  const confirmDelete = (comment: PublicCommentDto) => {
    Alert.alert(t('comments.deleteTitle'), t('comments.deleteBody'), [
      { text: t('common:cancel'), style: 'cancel' },
      {
        text: t('comments.delete'),
        style: 'destructive',
        onPress: () => {
          removeComment(comment.id).then(
            () => {
              setItems((list) => list.filter((c) => c.id !== comment.id));
              setTotal((n) => Math.max(0, n - 1));
              onCount(Math.max(0, total - 1));
            },
            (e: unknown) => setProblem(words(e, t('comments.deleteFailed'))),
          );
        },
      },
    ]);
  };

  const signedIn = userId !== null;
  const left = COMMENT_MAX_LENGTH - draft.length;

  return (
    <View style={styles.backdrop}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('comments.close')}
        onPress={onClose}
        style={StyleSheet.absoluteFill}
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.sheet, { height: SHEET_HEIGHT }]}
      >
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>
            {t('comments.titleCount', { n: formatNumber(total) })}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('comments.close')}
            onPress={onClose}
            hitSlop={10}
          >
            <Ionicons name="close" size={22} color={colors.ink} />
          </Pressable>
        </View>

        {load === 'loading' ? (
          <View style={styles.center}>
            <ActivityIndicator />
          </View>
        ) : load === 'error' ? (
          <View style={styles.pad}>
            <Notice tone="error" action={{ label: t('state.retry'), onPress: retry, filled: true }}>
              {t('comments.loadFailed')}
            </Notice>
          </View>
        ) : (
          <FlatList
            data={items}
            keyExtractor={(c) => c.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.list}
            ListEmptyComponent={
              <Text style={[text.small, styles.empty]}>{t('comments.empty')}</Text>
            }
            ItemSeparatorComponent={Divider}
            renderItem={({ item }) => (
              <View style={styles.comment}>
                <View style={styles.commentHead}>
                  <Text numberOfLines={1} style={styles.author}>
                    {item.author.name}
                  </Text>
                  <Text style={styles.time}>{commentTime(item.createdAt)}</Text>
                  {item.canDelete ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => confirmDelete(item)}
                      hitSlop={8}
                    >
                      <Text style={styles.delete}>{t('comments.delete')}</Text>
                    </Pressable>
                  ) : null}
                </View>
                <Text style={styles.body} selectable>
                  {item.body}
                </Text>
              </View>
            )}
            ListFooterComponent={
              cursor ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void loadMore()}
                  disabled={more}
                  style={styles.more}
                >
                  {more ? (
                    <ActivityIndicator size="small" />
                  ) : (
                    <Text style={styles.moreText}>{t('comments.loadMore')}</Text>
                  )}
                </Pressable>
              ) : undefined
            }
          />
        )}

        <View style={[styles.composer, { paddingBottom: insets.bottom + 10 }]}>
          {problem ? <Text style={styles.problem}>{problem}</Text> : null}
          {signedIn ? (
            <View style={styles.inputRow}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                accessibilityLabel={t('comments.placeholder')}
                placeholder={t('comments.placeholder')}
                placeholderTextColor={colors.muted}
                maxLength={COMMENT_MAX_LENGTH}
                multiline
                style={styles.input}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: sending || draft.trim() === '' }}
                disabled={sending || draft.trim() === ''}
                onPress={() => void send()}
                style={[styles.send, (sending || draft.trim() === '') && styles.sendOff]}
              >
                {sending ? (
                  <ActivityIndicator size="small" color={colors.onInk} />
                ) : (
                  <Text style={styles.sendText}>{t('comments.send')}</Text>
                )}
              </Pressable>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => void requestSignIn('account')}
              style={styles.signIn}
            >
              <Text style={styles.signInText}>{t('comments.signIn')}</Text>
            </Pressable>
          )}
          {signedIn && left <= 60 ? (
            <Text style={text.caption}>{t('comments.charsLeft', { n: left })}</Text>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

function Divider() {
  return <View style={styles.divider} />;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(19, 23, 20, 0.45)' },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pad: { padding: 16 },
  list: { paddingHorizontal: 16, paddingVertical: 8, flexGrow: 1 },
  empty: { paddingVertical: 24, textAlign: 'center' },
  comment: { gap: 4, paddingVertical: 10 },
  commentHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  author: { flexShrink: 1, fontSize: 13, fontWeight: '700', color: colors.ink },
  time: { flex: 1, fontSize: 11, color: colors.muted },
  delete: { fontSize: 12, color: colors.link },
  body: { fontSize: 14, lineHeight: 21, color: colors.inkSoft },
  divider: { height: 1, backgroundColor: colors.divider },
  more: { height: 44, alignItems: 'center', justifyContent: 'center' },
  moreText: { fontSize: 13, fontWeight: '500', color: colors.link },
  composer: {
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
    backgroundColor: colors.card,
  },
  problem: { fontSize: 12, color: colors.error },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 110,
    paddingHorizontal: 12,
    paddingTop: 11,
    paddingBottom: 11,
    borderRadius: radii.tile,
    backgroundColor: colors.ground,
    fontSize: 15,
    color: colors.ink,
  },
  send: {
    height: 44,
    minWidth: 64,
    paddingHorizontal: 14,
    borderRadius: radii.tile,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendOff: { backgroundColor: colors.borderSoft },
  sendText: { fontSize: 14, fontWeight: '700', color: colors.onInk },
  signIn: {
    height: 44,
    borderRadius: radii.tile,
    borderWidth: 1.5,
    borderColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signInText: { fontSize: 14, fontWeight: '700', color: colors.ink },
});
