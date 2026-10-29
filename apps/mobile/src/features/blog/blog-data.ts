import {
  BLOG_LIMITS,
  docLimitOf,
  docStats,
  mergeRegenerated,
  preservedParts,
  reconcileEdits,
  validateDoc,
  type BlogDoc,
  type DocLimit,
} from '@hereandthen/blog-schema';
import type { BlogTripSummary } from '@hereandthen/core';
import { blogByIdQuery, blogsOfTripQuery, upsertBlogQuery, type BlogRow } from '@hereandthen/db';
import type { TFunction } from 'i18next';

import { db } from '@/db';
import { formatDateRange, formatKm } from '@/features/trips/format';
import { i18n } from '@/i18n';
import { tCount } from '@/i18n/count';
import { newId } from '@/platform/ids';

import { generateDraft } from './draft';
import type { RegenerateResult } from './editor/types';

// Reading and writing the blog of the editor: create the draft of a trip, save what the editor
// reports, regenerate. All of it runs in the app (the editor only reports documents).

/** A blog opened for editing: the row and its document, read once. */
export type OpenBlog = {
  row: BlogRow;
  doc: BlogDoc;
};

export type OpenResult =
  { ok: true; blog: OpenBlog } | { ok: false; reason: 'notFound' | 'invalid' };

export function openBlog(blogId: string): OpenResult {
  const row = blogByIdQuery(db, blogId).all()[0];
  if (!row) return { ok: false, reason: 'notFound' };
  const checked = validateDoc(row.doc);
  if (!checked.ok) return { ok: false, reason: 'invalid' };
  return { ok: true, blog: { row, doc: checked.doc } };
}

/** The id of the most recently changed blog of a trip, or null. */
export function blogIdOfTrip(tripId: string): string | null {
  return blogsOfTripQuery(db, tripId).all()[0]?.id ?? null;
}

export type EnsureResult =
  { ok: true; id: string } | { ok: false; reason: 'missing' | 'invalid'; limit: DocLimit | null };

/**
 * The blog of a trip: the one it has, else a new draft generated from the trip. `missing` when the
 * trip does not exist; `invalid` when the draft does not pass `validateDoc` (the generator clamps
 * to the limits, so this is a bug guard: nothing is written then). The write is synchronous, so
 * calling it again (a screen built twice) finds the blog it made.
 */
export function ensureBlogForTrip(tripId: string): EnsureResult {
  const existing = blogIdOfTrip(tripId);
  if (existing) return { ok: true, id: existing };
  const draft = generateDraft(tripId);
  if (!draft) return { ok: false, reason: 'missing', limit: null };
  const checked = validateDoc(draft.doc);
  if (!checked.ok) return { ok: false, reason: 'invalid', limit: docLimitOf(checked.error) };
  const id = newId();
  const now = Date.now();
  db.transaction((tx) => {
    upsertBlogQuery(tx, {
      id,
      tripId,
      doc: checked.doc,
      title: draft.title,
      coverPhotoId: draft.coverPhotoId,
      tripSummary: draft.tripSummary,
      generatedAt: now,
      now,
    }).run();
  });
  return { ok: true, id };
}

/** Result of saving what the editor reported. */
export type SaveOutcome =
  { status: 'saved' | 'unchanged' | 'missing' } | { status: 'invalid'; limit: DocLimit };

/**
 * Saves a document the editor reported (JSON text). It is checked with `validateDoc` first; the
 * blocks the user changed or moved get `edited` (`reconcileEdits`), so regenerating keeps them.
 * A document that fails the check is not written: the outcome names the limit, and the editor
 * keeps the text and tries again.
 */
export function saveEditorDoc(blogId: string, json: string): SaveOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { status: 'invalid', limit: 'other' };
  }
  const checked = validateDoc(parsed);
  if (!checked.ok) return { status: 'invalid', limit: docLimitOf(checked.error) };
  const row = blogByIdQuery(db, blogId).all()[0];
  if (!row) return { status: 'missing' };
  const before = validateDoc(row.doc);
  const next = reconcileEdits(before.ok ? before.doc : null, checked.doc);
  if (before.ok && JSON.stringify(before.doc) === JSON.stringify(next)) {
    return { status: 'unchanged' };
  }
  // `reconcileEdits` only sets flags, but the result is what is written, so it is checked too.
  const written = validateDoc(next);
  if (!written.ok) return { status: 'invalid', limit: docLimitOf(written.error) };
  db.transaction((tx) => {
    upsertBlogQuery(tx, {
      id: blogId,
      tripId: row.tripId,
      doc: written.doc,
      now: Date.now(),
    }).run();
  });
  return { status: 'saved' };
}

/** The document of a blog as the database has it (JSON text), null when it is gone or invalid. */
export function storedDocJson(blogId: string): string | null {
  const row = blogByIdQuery(db, blogId).all()[0];
  if (!row) return null;
  const checked = validateDoc(row.doc);
  return checked.ok ? JSON.stringify(checked.doc) : null;
}

/** A sentence about the limit a document hit, with the numbers (`blog` namespace, `limit.*`). */
export function limitMessage(t: TFunction, limit: DocLimit | null): string {
  switch (limit) {
    case 'size':
      return t('limit.size', { max: Math.round(BLOG_LIMITS.maxBytes / 1024) });
    case 'blocks':
      return t('limit.blocks', {
        perDay: BLOG_LIMITS.maxBlocksPerDay,
        total: BLOG_LIMITS.maxBlocksTotal,
      });
    case 'text':
      return t('limit.text', { max: BLOG_LIMITS.maxTotalText.toLocaleString(i18n.language) });
    case 'photos':
      return t('limit.photos', { max: BLOG_LIMITS.maxCitedPhotos });
    case 'days':
      return t('limit.days', { max: BLOG_LIMITS.maxDays });
    default:
      return t('limit.other');
  }
}

export function saveTitle(blogId: string, title: string): void {
  const row = blogByIdQuery(db, blogId).all()[0];
  if (!row || row.title === title) return;
  db.transaction((tx) => {
    upsertBlogQuery(tx, {
      id: blogId,
      tripId: row.tripId,
      doc: row.doc,
      title,
      now: Date.now(),
    }).run();
  });
}

export function saveCover(blogId: string, photoId: string | null): void {
  const row = blogByIdQuery(db, blogId).all()[0];
  if (!row || row.coverPhotoId === photoId) return;
  db.transaction((tx) => {
    upsertBlogQuery(tx, {
      id: blogId,
      tripId: row.tripId,
      doc: row.doc,
      coverPhotoId: photoId,
      now: Date.now(),
    }).run();
  });
}

// ---- texts -------------------------------------------------------------------------------------

/** 「生成的草稿：N 天 · N 个地点 · 选用 N 张照片」, from the document as it is now. */
export function draftBanner(t: TFunction, doc: BlogDoc): string {
  const stats = docStats(doc);
  return t('banner.draft', {
    days: tCount(t, 'banner.days', stats.days),
    places: tCount(t, 'banner.places', stats.stops),
    photos: tCount(t, 'banner.photos', stats.photos),
  });
}

/** 「10月26日 – 10月28日 · 成都 → 亚丁 · 786 km」; empty for a blog that knows nothing of its trip. */
export function metaLine(summary: BlogTripSummary | null): string {
  if (!summary) return '';
  const tTrips = i18n.getFixedT(null, 'trips');
  const parts: string[] = [];
  if (summary.startAt !== null) {
    const offset = summary.offsetMin ?? undefined;
    parts.push(
      summary.endAt !== null
        ? formatDateRange(tTrips, summary.startAt, summary.endAt, offset)
        : formatDateRange(tTrips, summary.startAt, summary.startAt, offset),
    );
  }
  const t = i18n.getFixedT(null, 'blog');
  if (summary.originName && summary.destinationName) {
    parts.push(t('meta.route', { from: summary.originName, to: summary.destinationName }));
  } else if (summary.originName) {
    parts.push(summary.originName);
  }
  if (summary.distanceM !== null && summary.distanceM >= 100) {
    parts.push(t('meta.distance', { km: formatKm(summary.distanceM) }));
  }
  return parts.join(' · ');
}

// ---- regeneration ------------------------------------------------------------------------------

/**
 * 重新生成: a fresh draft of the trip merged into the blog (`mergeRegenerated`): what the user
 * wrote or changed stays. The title and the cover stay when the user has set them. Returns what
 * the editor shows (the merged document, the banner, the title and the cover). Nothing is written
 * when the blog or its trip is gone, or when the merged document does not pass `validateDoc`
 * (what the user kept plus the new draft can be too much): the blog stays as it was and the
 * result says why.
 */
export function regenerateBlog(blogId: string): RegenerateResult {
  const t = i18n.getFixedT(null, 'blog');
  const failed = (reason: string): RegenerateResult => ({
    ok: false,
    message: t('banner.regenerateFailed', { reason }),
  });
  const row = blogByIdQuery(db, blogId).all()[0];
  const draft = row ? generateDraft(row.tripId) : null;
  if (!row || !draft) return failed(t('tripMissing'));
  const current = validateDoc(row.doc);
  const merged = validateDoc(current.ok ? mergeRegenerated(current.doc, draft.doc) : draft.doc);
  if (!merged.ok) return failed(limitMessage(t, docLimitOf(merged.error)));

  const titleKept = row.title.trim() !== '' && row.title !== draft.title;
  const title = row.title.trim() !== '' ? row.title : draft.title;
  const cover = row.coverPhotoId ?? draft.coverPhotoId;
  const now = Date.now();
  db.transaction((tx) => {
    upsertBlogQuery(tx, {
      id: blogId,
      tripId: row.tripId,
      doc: merged.doc,
      title,
      coverPhotoId: cover,
      tripSummary: draft.tripSummary,
      generatedAt: now,
      now,
    }).run();
  });

  const kept = preservedParts(merged.doc);
  const what: string[] = [];
  if (titleKept) what.push(t('banner.keptTitle'));
  if (kept.days.length > 0) {
    what.push(t('banner.keptDays', { days: kept.days.join(t('banner.daySeparator')) }));
  }
  return {
    ok: true,
    doc: JSON.stringify(merged.doc),
    banner:
      what.length > 0
        ? t('banner.regenerated', { what: what.join(t('banner.keptJoin')) })
        : t('banner.regeneratedNothing'),
    meta: metaLine(draft.tripSummary),
    title,
    cover,
  };
}
