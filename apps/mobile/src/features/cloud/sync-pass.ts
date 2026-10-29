import {
  SYNC_PULL_DEFAULT_LIMIT,
  SYNC_PUSH_MAX_BLOGS,
  SYNC_PUSH_MAX_ROWS,
  type SyncBlogRow,
  type SyncPhotoRow,
  type SyncPushRequest,
  type SyncPushResponse,
} from '@hereandthen/core';
import {
  applyRemoteBlogs,
  applyRemotePhotos,
  applyRemoteZones,
  blankLeavingBlog,
  blogsToPushQuery,
  claimUnownedBlogs,
  claimUnownedForSync,
  createPushProgress,
  enforcePrivacyZones,
  keepLocalBlogContent,
  listPrivacyZonesQuery,
  markBlogsPushed,
  photosToPushQuery,
  privacyZonesToPushQuery,
  settleReplicaDeletes,
  toPrivacyZone,
  toSyncBlogRow,
  toSyncPhotoRow,
  toSyncPrivacyZoneRow,
  type PushCursor,
} from '@hereandthen/db';

import { db } from '@/db';
import { updateSetting, useSettings } from '@/features/sources/settings-store';

import { pullRows, pushRows } from './cloud-api';

// One sync pass (docs/tech-stack.md 7.3, 「同步模型」): push what changed here, then pull what
// changed on the server. Throws on a network or server error; everything done so far stays done
// (the watermark moves per page), so the next pass continues from there.

/** Pull pages per pass; the next pass goes on when the server still has more. */
const MAX_PULL_PAGES = 50;

export type PassOptions = {
  ownerId: string;
  now: () => number;
  /** Pull as well. A pass started by a local change pushes only (unless something was pushed). */
  pull: boolean;
  isCancelled: () => boolean;
};

export type PassResult = {
  pushed: number;
  pulledPhotos: number;
  pulledZones: number;
  /** Blogs of this device that a pull changed (M4). */
  pulledBlogs: number;
  /** Public photos taken back to private because a pulled zone covers them. */
  unpublished: number;
};

/** The first pass for an account: cursors belong to one account, a different one starts over. */
export function ensureSyncOwner(ownerId: string) {
  const settings = useSettings.getState();
  if (settings.syncOwnerId === ownerId) return;
  updateSetting('syncPullCursor', null);
  updateSetting('syncPushedAt', 0);
  updateSetting('syncOwnerId', ownerId);
}

export async function runSyncPass(options: PassOptions): Promise<PassResult> {
  const { ownerId, now } = options;
  const result: PassResult = {
    pushed: 0,
    pulledPhotos: 0,
    pulledZones: 0,
    pulledBlogs: 0,
    unpublished: 0,
  };
  // Before anything is claimed or cursors are reset: the account may have signed out meanwhile.
  if (options.isCancelled()) return result;
  ensureSyncOwner(ownerId);
  const startedAt = now();
  db.transaction((tx) => {
    claimUnownedForSync(tx, ownerId, startedAt);
    claimUnownedBlogs(tx, ownerId, startedAt);
  });

  result.pushed = await pushChanges(options, startedAt);
  if (options.pull || result.pushed > 0) {
    await pullChanges(options, result);
  }
  return result;
}

/** `enforcePrivacyZones` over all current zones; returns how many photos went private. */
function enforceActiveZones(tx: Parameters<typeof listPrivacyZonesQuery>[0], at: number): number {
  const active = listPrivacyZonesQuery(tx).all().map(toPrivacyZone);
  return enforcePrivacyZones(tx, active, at);
}

// ---- push -----------------------------------------------------------------------------------

async function pushChanges(options: PassOptions, startedAt: number): Promise<number> {
  const { ownerId } = options;
  const progress = createPushProgress({
    pushedAt: useSettings.getState().syncPushedAt,
    passStartedAt: startedAt,
  });
  const store = (value: number) => {
    if (value > useSettings.getState().syncPushedAt) updateSetting('syncPushedAt', value);
  };
  const floor = useSettings.getState().syncPushedAt;
  let pushed = 0;

  // Privacy zones first: the server derives the public columns of the photos from them.
  let zoneCursor: PushCursor = { updatedAt: floor, id: null };
  for (;;) {
    if (options.isCancelled()) return pushed;
    const zones = privacyZonesToPushQuery(db, {
      ownerId,
      after: zoneCursor,
      limit: SYNC_PUSH_MAX_ROWS,
    }).all();
    if (zones.length === 0) break;
    const response = await pushRows({ photos: [], privacyZones: zones.map(toSyncPrivacyZoneRow) });
    pushed += zones.length;
    const accepted = new Set(response.accepted.privacyZones);
    const rejected = new Map(response.rejected.privacyZones.map((r) => [r.id, r]));
    const newer = response.rejected.privacyZones.flatMap((r) =>
      r.reason === 'stale' && r.server ? [r.server] : [],
    );
    if (newer.length > 0) {
      // A zone adopted from the server may cover public photos: they go private at once.
      db.transaction((tx) => {
        if (applyRemoteZones(tx, ownerId, newer) > 0) enforceActiveZones(tx, options.now());
      });
    }
    for (const zone of zones) {
      const reason = rejected.get(zone.id)?.reason;
      if (accepted.has(zone.id) || reason === 'stale' || reason === 'invalid') {
        progress.settled(zone.updatedAt);
      } else {
        progress.unsettled(zone.updatedAt);
      }
    }
    const last = zones[zones.length - 1]!;
    zoneCursor = { updatedAt: last.updatedAt, id: last.id };
    if (zones.length < SYNC_PUSH_MAX_ROWS) break;
  }

  // Blogs next (a few at a time: their documents are large). They go before the photos so that
  // the watermark, which the photo pages store, never passes a blog the server has not settled.
  let blogCursor: PushCursor = { updatedAt: floor, id: null };
  for (;;) {
    if (options.isCancelled()) return pushed;
    const rows = blogsToPushQuery(db, {
      ownerId,
      after: blogCursor,
      limit: SYNC_PUSH_MAX_BLOGS,
    }).all();
    if (rows.length === 0) break;
    // A blog that left the Cloud goes without its content.
    const sent = rows.map((r) => blankLeavingBlog(toSyncBlogRow(r)));
    const response = await pushRows({ photos: [], privacyZones: [], blogs: sent });
    pushed += rows.length;
    settleBlogPage(ownerId, sent, response, progress, options.now());
    const last = rows[rows.length - 1]!;
    blogCursor = { updatedAt: last.updatedAt, id: last.id };
    if (rows.length < SYNC_PUSH_MAX_BLOGS) break;
  }

  let cursor: PushCursor = { updatedAt: floor, id: null };
  for (;;) {
    if (options.isCancelled()) return pushed;
    const rows = photosToPushQuery(db, { ownerId, after: cursor, limit: SYNC_PUSH_MAX_ROWS }).all();
    if (rows.length === 0) break;
    const request: SyncPushRequest = { photos: rows.map(toSyncPhotoRow), privacyZones: [] };
    const response = await pushRows(request);
    pushed += rows.length;
    settlePhotoPage(ownerId, request.photos, response, progress);
    const last = rows[rows.length - 1]!;
    cursor = { updatedAt: last.updatedAt, id: last.id };
    const full = rows.length >= SYNC_PUSH_MAX_ROWS;
    store(progress.pushedAt(full ? last.updatedAt : null));
    if (!full) return pushed;
  }
  store(progress.pushedAt(null));
  return pushed;
}

function settlePhotoPage(
  ownerId: string,
  sent: readonly SyncPhotoRow[],
  response: SyncPushResponse,
  progress: ReturnType<typeof createPushProgress>,
) {
  const accepted = new Set(response.accepted.photos);
  const rejected = new Map(response.rejected.photos.map((r) => [r.id, r]));
  const newer = response.rejected.photos.flatMap((r) =>
    r.reason === 'stale' && r.server ? [r.server] : [],
  );
  db.transaction((tx) => {
    // The server's row is newer: it wins here too.
    if (newer.length > 0) applyRemotePhotos(tx, ownerId, newer);
    // The server heard of the deletion: the replica state goes back to none.
    settleReplicaDeletes(
      tx,
      sent.filter((p) => accepted.has(p.id) && p.replicaState === 'pendingDelete'),
    );
  });
  for (const row of sent) {
    const reason = rejected.get(row.id)?.reason;
    if (accepted.has(row.id) || reason === 'stale' || reason === 'invalid') {
      progress.settled(row.updatedAt);
    } else {
      // clockSkew, or no answer for the row: try again in a later pass.
      progress.unsettled(row.updatedAt);
    }
  }
}

/**
 * What the server answered for a page of blogs: accepted ones are marked as seen by the server
 * (`cloud_synced_at`, only if unchanged since they were pushed), a blog the server has newer is
 * replaced by the server's version (its content kept when it only says "local only").
 */
function settleBlogPage(
  ownerId: string,
  sent: readonly SyncBlogRow[],
  response: SyncPushResponse,
  progress: ReturnType<typeof createPushProgress>,
  now: number,
) {
  const accepted = new Set(response.accepted.blogs ?? []);
  const rejected = new Map((response.rejected.blogs ?? []).map((r) => [r.id, r]));
  const newer = (response.rejected.blogs ?? []).flatMap((r) =>
    r.reason === 'stale' && r.server ? [r.server] : [],
  );
  db.transaction((tx) => {
    markBlogsPushed(
      tx,
      sent.filter((b) => accepted.has(b.id)).map((b) => ({ id: b.id, updatedAt: b.updatedAt })),
      now,
    );
    if (newer.length > 0) applyRemoteBlogs(tx, ownerId, keepLocalBlogContent(tx, ownerId, newer));
  });
  for (const row of sent) {
    const reason = rejected.get(row.id)?.reason;
    if (accepted.has(row.id) || reason === 'stale' || reason === 'invalid') {
      progress.settled(row.updatedAt);
    } else {
      progress.unsettled(row.updatedAt);
    }
  }
}

// ---- pull -----------------------------------------------------------------------------------

async function pullChanges(options: PassOptions, result: PassResult) {
  const { ownerId, now } = options;
  for (let page = 0; page < MAX_PULL_PAGES; page++) {
    if (options.isCancelled()) return;
    const response = await pullRows({
      cursor: useSettings.getState().syncPullCursor,
      limit: SYNC_PULL_DEFAULT_LIMIT,
    });
    db.transaction((tx) => {
      // Photos this device does not have are ignored (decision 3); zones are inserted or updated.
      result.pulledPhotos += applyRemotePhotos(tx, ownerId, response.photos).length;
      // Blogs this device does not have are ignored too; a "local only" marker keeps the text.
      const pulledBlogs = keepLocalBlogContent(tx, ownerId, response.blogs ?? []);
      result.pulledBlogs += applyRemoteBlogs(tx, ownerId, pulledBlogs).length;
      const zones = applyRemoteZones(tx, ownerId, response.privacyZones);
      result.pulledZones += zones;
      if (zones > 0) result.unpublished += enforceActiveZones(tx, now());
    });
    updateSetting('syncPullCursor', response.cursor);
    if (!response.hasMore) return;
  }
}
