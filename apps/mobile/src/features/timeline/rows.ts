import type { TimelineGroup } from '@hereandthen/core';

import type { PhotoRow } from '../gallery/usePhotos';

export const TIMELINE_COLUMNS = 4;

type RailInfo = {
  /** The rail continues below this item (to the next group). */
  continues: boolean;
};

/**
 * What the timeline list renders, one FlashList item each. A group is a head (date, place), one
 * or more rows of tiles and an optional foot (partly without location, collapse). Flattening it
 * lets a very long day scroll like any other list instead of being one huge item.
 */
export type TimelineItem =
  | { type: 'month'; key: string; title: string }
  | ({ type: 'head'; key: string; group: TimelineGroup<PhotoRow>; dashed: boolean } & RailInfo)
  | ({
      type: 'tiles';
      key: string;
      groupKey: string;
      photos: PhotoRow[];
      /** "+N" over the last tile of a collapsed group; pressing it expands the group. */
      more: number;
      /** No foot follows, so the item closes the group. */
      closesGroup: boolean;
    } & RailInfo)
  | ({
      type: 'foot';
      key: string;
      group: TimelineGroup<PhotoRow>;
      expanded: boolean;
      /** Some, but not all, photos have no location. */
      partlyUnlocated: boolean;
      canCollapse: boolean;
    } & RailInfo);

/** Photos shown while a group is collapsed. */
export const COLLAPSED_PHOTOS = TIMELINE_COLUMNS;

export function buildTimelineItems(
  groups: readonly TimelineGroup<PhotoRow>[],
  opts: {
    expanded: ReadonlySet<string>;
    monthTitle: (g: TimelineGroup<PhotoRow>) => string | null;
  },
): TimelineItem[] {
  const out: TimelineItem[] = [];
  let lastMonth: string | null = null;

  groups.forEach((group, gi) => {
    const lastGroup = gi === groups.length - 1;
    const continues = !lastGroup;

    if (group.monthKey !== lastMonth) {
      lastMonth = group.monthKey;
      const title = opts.monthTitle(group);
      // The unknown-time group has no month heading of its own: its head says it.
      if (title) out.push({ type: 'month', key: `month-${group.monthKey}`, title });
    }

    const expanded = opts.expanded.has(group.key);
    const total = group.photos.length;
    const collapsible = total > COLLAPSED_PHOTOS;
    const shown = expanded || !collapsible ? group.photos : group.photos.slice(0, COLLAPSED_PHOTOS);
    const partlyUnlocated =
      group.unlocatedIds.length > 0 && group.unlocatedIds.length < group.photos.length;
    const hasFoot = partlyUnlocated || (expanded && collapsible);

    out.push({
      type: 'head',
      key: `head-${group.key}`,
      group,
      dashed: group.unlocatedIds.length === total,
      continues,
    });

    for (let i = 0; i < shown.length; i += TIMELINE_COLUMNS) {
      const photos = shown.slice(i, i + TIMELINE_COLUMNS);
      const isLastRow = i + TIMELINE_COLUMNS >= shown.length;
      out.push({
        type: 'tiles',
        key: `tiles-${group.key}-${photos[0]!.id}`,
        groupKey: group.key,
        photos,
        more: isLastRow && !expanded && collapsible ? total - (COLLAPSED_PHOTOS - 1) : 0,
        closesGroup: isLastRow && !hasFoot,
        continues,
      });
    }

    if (hasFoot) {
      out.push({
        type: 'foot',
        key: `foot-${group.key}`,
        group,
        expanded,
        partlyUnlocated,
        canCollapse: expanded && collapsible,
        continues,
      });
    }
  });

  return out;
}
