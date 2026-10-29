import type { PublishOutcome } from '@hereandthen/core';
import type { TFunction } from 'i18next';

import { tCount } from '@/i18n/count';

/**
 * What a finished publish tells the user: 「上传并公开 N 张」 or 「公开 N 张」 (or both counts when
 * only some were uploaded), followed by how many photos the privacy zones skipped.
 */
export function outcomeMessage(
  t: TFunction<'publish'>,
  outcome: PublishOutcome,
  otherAccount = 0,
): string {
  const { published, uploaded, skippedPrivacyZone } = outcome;
  const parts: string[] = [];
  if (published === 0) parts.push(t('done.none'));
  else if (uploaded === published) parts.push(tCount(t, 'done.uploadAndPublish', published));
  else if (uploaded === 0) parts.push(tCount(t, 'done.publish', published));
  else parts.push(tCount(t, 'done.partlyUploaded', published, { m: uploaded }));
  if (skippedPrivacyZone > 0) parts.push(tCount(t, 'done.skipped', skippedPrivacyZone));
  if (otherAccount > 0) parts.push(tCount(t, 'done.otherAccount', otherAccount));
  return parts.join(t('done.join'));
}
