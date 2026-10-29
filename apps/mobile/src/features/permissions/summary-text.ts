import { summaryParts, type StorageState, type TransitionSummary } from '@hereandthen/core';
import type { TFunction } from 'i18next';

import { tCount } from '@/i18n/count';

/**
 * The message after a batch change, for example "已将 12 张设为 Cloud 私人：上传 6 张，取消公开 2
 * 张". The categories come from the plan's summary (`summaryParts`); empty ones are left out and
 * a change with nothing to name is just the first part. `t` is `useTranslation('permissions').t`.
 */
export function batchToastText(
  t: TFunction,
  target: Exclude<StorageState, 'cloudPublic'>,
  summary: TransitionSummary,
  otherAccount = 0,
): string {
  const note = otherAccount > 0 ? tCount(t, 'batchScreen.toast.otherAccount', otherAccount) : null;
  // Nothing was planned (every photo belongs to another account): the note is the whole message.
  if (summary.total === 0 && note) return note;
  const text = changedText(t, target, summary);
  return note ? t('batchScreen.toast.withNote', { text, note }) : text;
}

function changedText(
  t: TFunction,
  target: Exclude<StorageState, 'cloudPublic'>,
  summary: TransitionSummary,
): string {
  const head = tCount(t, `batchScreen.toast.${target}`, summary.total);
  const parts = summaryParts(target, summary).map((p) =>
    tCount(t, `batchScreen.toast.part.${p.kind}`, p.n),
  );
  if (parts.length === 0) return head;
  return t('batchScreen.toast.withParts', {
    head,
    parts: parts.join(t('batchScreen.toast.separator')),
  });
}
