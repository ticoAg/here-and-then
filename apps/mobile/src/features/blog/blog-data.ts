import {
  docStats,
  mergeRegenerated,
  preservedParts,
  reconcileEdits,
  validateDoc,
  type BlogDoc,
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

/**
 * The blog of a trip: the one it has, else a new draft generated from the trip. Null when the
 * trip does not exist. The write is synchronous, so calling it again (a screen built twice) finds
 * the blog it made.
 */
export function ensureBlogForTrip(tripId: string): string | null {
  const existing = blogIdOfTrip(tripId);
  if (existing) return existing;
  const draft = generateDraft(tripId);
  if (!draft) return null;
  const id = newId();
  const now = Date.now();
  db.transaction((tx) => {
    upsertBlogQuery(tx, {
      id,
      tripId,
      doc: draft.doc,
      title: draft.title,
      coverPhotoId: draft.coverPhotoId,
      tripSummary: draft.tripSummary,
      generatedAt: now,
      now,
    }).run();
  });
  return id;
}

/** Result of saving what the editor reported. */
export type SaveOutcome = 'saved' | 'unchanged' | 'invalid' | 'missing';

/**
 * Saves a document the editor reported (JSON text). It is checked with `validateDoc` first; the
 * blocks the user changed or moved get `edited` (`reconcileEdits`), so regenerating keeps them.
 */
export function saveEditorDoc(blogId: string, json: string): SaveOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return 'invalid';
  }
  const checked = validateDoc(parsed);
  if (!checked.ok) return 'invalid';
  const row = blogByIdQuery(db, blogId).all()[0];
  if (!row) return 'missing';
  const before = validateDoc(row.doc);
  const next = reconcileEdits(before.ok ? before.doc : null, checked.doc);
  if (before.ok && JSON.stringify(before.doc) === JSON.stringify(next)) return 'unchanged';
  db.transaction((tx) => {
    upsertBlogQuery(tx, { id: blogId, tripId: row.tripId, doc: next, now: Date.now() }).run();
  });
  return 'saved';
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
 * wrote or changed stays. The title and the cover stay when the user has set them. Null when the
 * blog or its trip is gone. Returns what the editor shows: the merged document and the banner.
 */
export function regenerateBlog(blogId: string): RegenerateResult | null {
  const row = blogByIdQuery(db, blogId).all()[0];
  if (!row) return null;
  const draft = generateDraft(row.tripId);
  if (!draft) return null;
  const t = i18n.getFixedT(null, 'blog');
  const current = validateDoc(row.doc);
  const merged = current.ok ? mergeRegenerated(current.doc, draft.doc) : draft.doc;

  const titleKept = row.title.trim() !== '' && row.title !== draft.title;
  const title = row.title.trim() !== '' ? row.title : draft.title;
  const cover = row.coverPhotoId ?? draft.coverPhotoId;
  const now = Date.now();
  db.transaction((tx) => {
    upsertBlogQuery(tx, {
      id: blogId,
      tripId: row.tripId,
      doc: merged,
      title,
      coverPhotoId: cover,
      tripSummary: draft.tripSummary,
      generatedAt: now,
      now,
    }).run();
  });

  const kept = preservedParts(merged);
  const what: string[] = [];
  if (titleKept) what.push(t('banner.keptTitle'));
  if (kept.days.length > 0) {
    what.push(t('banner.keptDays', { days: kept.days.join(t('banner.daySeparator')) }));
  }
  return {
    doc: JSON.stringify(merged),
    banner:
      what.length > 0
        ? t('banner.regenerated', { what: what.join(t('banner.keptJoin')) })
        : t('banner.regeneratedNothing'),
    meta: metaLine(draft.tripSummary),
  };
}
