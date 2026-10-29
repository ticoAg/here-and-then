import {
  clampPublishedAt,
  lwwWinner,
  parseSyncBlogRow,
  SYNC_MAX_CLOCK_SKEW_MS,
  type PrivacyZone,
  type SyncBlogRow,
  type SyncPushResponse,
} from '@hereandthen/core';
import { validateDoc } from '@hereandthen/blog-schema';
import type { BatchItem } from 'drizzle-orm/batch';
import { inArray } from 'drizzle-orm';

import { blogs, type BlogRow, type Db } from '../db';
import { asTombstone, isTombstone, sameBlog, toSyncBlog } from './convert';
import { deriveBlog, HIDDEN_COLUMNS, type DerivedBlog } from './derive';
import { blogWriteStatements, placeStatements } from './store';

// The blogs of `POST /cloud/sync/push` (docs/tech-stack.md 7.4, decisions 12 and 13): one judgement
// per row (owner guard, clock, document, last write wins), one `db.batch` per accepted row that
// writes the blog, its `server_seq`, its public route and the places its stops name.

/** Ids per `IN (...)` lookup; D1 allows 100 bound parameters per statement. */
const LOOKUP_CHUNK = 80;

export type BlogPushContext = {
  db: Db;
  userId: string;
  now: number;
  /** The owner's zones as they are now. */
  zones: readonly PrivacyZone[];
  /** `updatedAt` to store for a row that lost last write wins but narrows exposure; null = no. */
  narrowingUpdatedAt: (
    stored: { updatedAt: number },
    incoming: { updatedAt: number },
  ) => number | null;
};

/** The rows the response does not mention yet get their arrays. */
function responseArrays(response: SyncPushResponse) {
  response.accepted.blogs ??= [];
  response.rejected.blogs ??= [];
  return { accepted: response.accepted.blogs, rejected: response.rejected.blogs };
}

/** The `id` of a row that failed validation, for the rejection entry; empty if it has none. */
function rawId(value: unknown): string {
  const id = (value as { id?: unknown } | null)?.id;
  return typeof id === 'string' ? id : '';
}

/**
 * A pushed blog that gives the public less than the stored one: a public blog that stops being
 * public, a blog that is deleted, or one that goes back to local only. A device with a fast clock
 * must not undo such a withdrawal made on a device with a correct one (same rule as photos).
 */
export function narrowsBlog(stored: SyncBlogRow, incoming: SyncBlogRow): boolean {
  const storedPublic = stored.deletedAt === null && stored.storageState === 'cloudPublic';
  const incomingPublic = incoming.deletedAt === null && incoming.storageState === 'cloudPublic';
  return (
    (storedPublic && !incomingPublic) ||
    (stored.deletedAt === null && incoming.deletedAt !== null) ||
    (stored.storageState !== 'localOnly' && incoming.storageState === 'localOnly')
  );
}

async function loadBlogs(db: Db, ids: readonly string[]): Promise<Map<string, BlogRow>> {
  const found = new Map<string, BlogRow>();
  for (let i = 0; i < ids.length; i += LOOKUP_CHUNK) {
    for (const row of await db
      .select()
      .from(blogs)
      .where(inArray(blogs.id, ids.slice(i, i + LOOKUP_CHUNK)))) {
      found.set(row.id, row);
    }
  }
  return found;
}

/**
 * Judges and stores the pushed blog rows; fills `response.accepted.blogs` / `rejected.blogs`.
 * Rows are independent: a bad row does not stop the others.
 */
export async function pushBlogRows(
  ctx: BlogPushContext,
  raw: readonly unknown[],
  response: SyncPushResponse,
): Promise<void> {
  const { db, userId } = ctx;
  const { accepted, rejected } = responseArrays(response);
  const futureLimit = ctx.now + SYNC_MAX_CLOCK_SKEW_MS;

  const rows: SyncBlogRow[] = [];
  for (const value of raw) {
    const row = parseSyncBlogRow(value);
    if (!row) {
      rejected.push({ id: rawId(value), reason: 'invalid' });
    } else if (
      row.updatedAt > futureLimit ||
      (row.deletedAt !== null && row.deletedAt > futureLimit)
    ) {
      rejected.push({ id: row.id, reason: 'clockSkew' });
    } else {
      // The publish time orders the public lists: a time in the future must not pin the blog.
      rows.push({ ...row, publishedAt: clampPublishedAt(row.publishedAt, ctx.now) });
    }
  }
  const stored = await loadBlogs(
    db,
    rows.map((r) => r.id),
  );

  for (const pushed of rows) {
    const current = stored.get(pushed.id);
    if (current && current.ownerId !== userId) {
      // Somebody else's id: refused without saying anything about it.
      rejected.push({ id: pushed.id, reason: 'invalid' });
      continue;
    }

    // What the server would store for this row.
    let row: SyncBlogRow;
    let derived: DerivedBlog;
    if (isTombstone(pushed)) {
      if (!current) {
        // Never seen and not wanted in the Cloud: nothing to keep, nothing to store.
        accepted.push(pushed.id);
        continue;
      }
      row = asTombstone(pushed);
      derived = { columns: HIDDEN_COLUMNS, stops: [] };
    } else {
      const checked = validateDoc(pushed.doc);
      if (!checked.ok) {
        rejected.push({ id: pushed.id, reason: 'invalid' });
        continue;
      }
      row = { ...pushed, doc: checked.doc };
      derived = deriveBlog(row, checked.doc, ctx.zones);
    }

    if (current) {
      const server = toSyncBlog(current);
      if (sameBlog(server, row)) {
        accepted.push(row.id);
        continue;
      }
      if (lwwWinner(server, row) === 'local') {
        const updatedAt = narrowsBlog(server, row) ? ctx.narrowingUpdatedAt(server, row) : null;
        if (updatedAt === null) {
          rejected.push({ id: row.id, reason: 'stale', server });
          continue;
        }
        row = { ...row, updatedAt };
      }
    }

    const extra: BatchItem<'sqlite'>[] = placeStatements(db, derived.stops, ctx.now);
    const statements = blogWriteStatements(db, userId, row, derived, extra);
    await db.batch(statements as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
    accepted.push(row.id);
    // A later copy of the same id in this request is judged against this one.
    stored.set(row.id, { ...row, ownerId: userId, ...derived.columns, serverSeq: 0 });
  }
}
