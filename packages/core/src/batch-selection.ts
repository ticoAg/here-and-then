import { isInAnyPrivacyZone, type PrivacyZone } from './privacy';
import type { StorageState } from './public-rules';
import type { TransitionSummary } from './storage-transitions';
import type { TimelineGroup, TimelinePhoto } from './timeline';

// The model behind the batch settings screen (13): which photos are selected, how the groups and
// rows of the list are laid out, which photos lie in a privacy zone, and the parts of the message
// shown after a change. Pure, so the screen only renders it.
//
// The selection is a `Set` of photo ids. A library of 20 000 photos must stay responsive, so
// nothing here builds a per-photo object for selecting: "select all" is one Set made from the id
// list, and counting a group walks its ids once.

export type Selection = ReadonlySet<string>;

export const EMPTY_SELECTION: Selection = new Set<string>();

/** A new selection with `id` flipped. */
export function toggleId(selection: Selection, id: string): Set<string> {
  const next = new Set(selection);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** A new selection with every id of `ids` selected (`on`) or removed. */
export function setIds(selection: Selection, ids: readonly string[], on: boolean): Set<string> {
  const next = new Set(selection);
  for (const id of ids) {
    if (on) next.add(id);
    else next.delete(id);
  }
  return next;
}

/** True when `ids` is not empty and every one of them is selected. */
export function allSelected(selection: Selection, ids: readonly string[]): boolean {
  if (ids.length === 0 || selection.size < ids.length) return false;
  for (const id of ids) if (!selection.has(id)) return false;
  return true;
}

/** How many of `ids` are selected. */
export function countSelectedIn(selection: Selection, ids: readonly string[]): number {
  let n = 0;
  for (const id of ids) if (selection.has(id)) n += 1;
  return n;
}

/** Selects `ids`, or clears the selection when all of them already are (the 全选 / 全不选 button). */
export function toggleAll(selection: Selection, ids: readonly string[]): Set<string> {
  return allSelected(selection, ids) ? new Set<string>() : new Set(ids);
}

/** The ids of the selection that still exist in `ids` (a library that changed under the screen). */
export function pruneSelection(selection: Selection, ids: readonly string[]): Set<string> {
  const known = new Set(ids);
  const next = new Set<string>();
  for (const id of selection) if (known.has(id)) next.add(id);
  return next;
}

// ---- privacy zones -----------------------------------------------------------------------------

/** Ids of the photos whose position is inside any zone: the ones that can never be made public. */
export function idsInPrivacyZones(
  photos: readonly Pick<TimelinePhoto, 'id' | 'lat' | 'lng'>[],
  zones: readonly PrivacyZone[],
): Set<string> {
  const out = new Set<string>();
  if (zones.length === 0) return out;
  for (const p of photos) {
    if (p.lat != null && p.lng != null && isInAnyPrivacyZone({ lat: p.lat, lng: p.lng }, zones)) {
      out.add(p.id);
    }
  }
  return out;
}

/** How many selected photos are in `zoneIds` ("含 N 张隐私区域照片"). Walks the smaller set. */
export function countSelectedInZones(selection: Selection, zoneIds: ReadonlySet<string>): number {
  const [small, big] = selection.size <= zoneIds.size ? [selection, zoneIds] : [zoneIds, selection];
  let n = 0;
  for (const id of small) if (big.has(id)) n += 1;
  return n;
}

// ---- list layout -------------------------------------------------------------------------------

export type BatchItem<P extends TimelinePhoto> =
  | { type: 'head'; key: string; group: TimelineGroup<P>; ids: string[] }
  | { type: 'row'; key: string; photos: P[] };

/**
 * Flattens day groups (`groupTimeline`) into list items: a head per group, then rows of `columns`
 * photos. A group of thousands of photos is then many small items for the virtualized list. The
 * head carries the group's ids for 全选此组.
 */
export function buildBatchItems<P extends TimelinePhoto>(
  groups: readonly TimelineGroup<P>[],
  columns: number,
): BatchItem<P>[] {
  const out: BatchItem<P>[] = [];
  for (const group of groups) {
    out.push({
      type: 'head',
      key: `head-${group.key}`,
      group,
      ids: group.photos.map((p) => p.id),
    });
    for (let i = 0; i < group.photos.length; i += columns) {
      const photos = group.photos.slice(i, i + columns);
      out.push({ type: 'row', key: `row-${photos[0]!.id}`, photos });
    }
  }
  return out;
}

// ---- result message ----------------------------------------------------------------------------

/** One category of the message "已将 12 张设为 Cloud 私人：上传 6 张，取消公开 2 张". */
export type SummaryPartKind =
  | 'upload'
  | 'uploadAndPublish'
  | 'publish'
  | 'unpublish'
  | 'deleteReplica'
  | 'skippedPrivacyZone'
  | 'unchanged';

export type SummaryPart = { kind: SummaryPartKind; n: number };

const PARTS_BY_TARGET: Record<StorageState, readonly SummaryPartKind[]> = {
  localOnly: ['deleteReplica', 'unchanged'],
  cloudPrivate: ['upload', 'unpublish', 'unchanged'],
  cloudPublic: ['uploadAndPublish', 'publish', 'skippedPrivacyZone', 'unchanged'],
};

/**
 * The categories worth naming after a change to `target`, in reading order, without the empty
 * ones. The counts come from the plan's summary, so each photo is in exactly one category.
 */
export function summaryParts(target: StorageState, summary: TransitionSummary): SummaryPart[] {
  return PARTS_BY_TARGET[target]
    .map((kind) => ({ kind, n: summary[kind] }))
    .filter((part) => part.n > 0);
}
