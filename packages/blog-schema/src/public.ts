import {
  approximateLocation,
  isInAnyPrivacyZone,
  type LatLng,
  type PrivacyZone,
  type PublicOptions,
} from '@hereandthen/core';
import type { BlogBlock, BlogDoc, DaySectionNode, NoteQuoteNode, PhotoNode } from './doc';
import {
  blockText,
  isUntouchedGenerated,
  namesIn,
  publicStopNames,
  scrubGeneratedTitle,
  zonePlaceNames,
} from './zone-names';

// The public version of a blog (docs/tech-stack.md 7.4, decisions 5 and 6). The Worker builds it
// when it serves the blog, from the stored document, the photos that are public right now, and
// the author's current privacy zones, so withdrawing a photo or adding a zone takes effect at
// once. The rules:
// - Photos that are not public now are dropped (a grid keeps the others, a grid with one left
//   becomes a photo, a grid with none disappears).
// - A POI card inside a privacy zone is dropped. Zones are tested with the exact position.
// - OSM places keep their position (the place's own, not the author's). Custom places are always
//   snapped to the ~500 m grid. Points (event centres without a POI) follow the blog's location
//   precision.
// - Notes lose their id, their exact position and, with date precision, their time. The place
//   label of a note made inside a privacy zone, or one that is the name of a place inside a zone,
//   is removed.
// - The generator also wrote the names of places into day titles and the day's summary paragraph.
//   When such generated text (`genKey` set, not `edited`) names a place whose card was dropped for
//   a zone, the title is rebuilt from the day's remaining public stops and the paragraph is
//   dropped. Text the user wrote or edited is never rewritten (the publish page warns about it).
// - The generator's bookkeeping (`genKey`, which can contain local ids, and `edited`) is cleared.

export type PublicDocOptions = {
  /** Photos that are public now (visible to the world), by id. */
  visiblePhotoIds: Iterable<string>;
  /** The author's privacy zones. */
  zones: readonly PrivacyZone[];
  /** The blog's choices on the publish page; only these two matter for the document. */
  options: Pick<PublicOptions, 'location' | 'time'>;
};

const PUBLIC_META = { genKey: null, edited: false } as const;

function publicBlock(
  block: BlogBlock,
  visible: ReadonlySet<string>,
  zones: readonly PrivacyZone[],
  options: PublicDocOptions['options'],
  zoneNames: readonly string[],
): BlogBlock | null {
  switch (block.type) {
    case 'paragraph':
      // Generated text that names a zone place is the generator's, not the author's: drop it.
      if (isUntouchedGenerated(block.attrs) && namesIn(blockText(block), zoneNames).length > 0) {
        return null;
      }
      return { ...block, attrs: { ...block.attrs, ...PUBLIC_META } };
    case 'heading':
      if (isUntouchedGenerated(block.attrs) && namesIn(blockText(block), zoneNames).length > 0) {
        return null;
      }
      return { ...block, attrs: { ...block.attrs, ...PUBLIC_META } };
    case 'routeMap':
      return { ...block, attrs: { ...block.attrs, ...PUBLIC_META } };
    case 'photo': {
      if (!visible.has(block.attrs.photoId)) return null;
      const out: PhotoNode = { ...block, attrs: { ...block.attrs, ...PUBLIC_META } };
      return out;
    }
    case 'photoGrid': {
      const photoIds = block.attrs.photoIds.filter((id) => visible.has(id));
      if (photoIds.length === 0) return null;
      if (photoIds.length === 1) {
        return {
          type: 'photo',
          attrs: { ...PUBLIC_META, photoId: photoIds[0] as string, caption: '' },
        };
      }
      return { ...block, attrs: { ...block.attrs, ...PUBLIC_META, photoIds } };
    }
    case 'poiCard': {
      const exact: LatLng = { lat: block.attrs.lat, lng: block.attrs.lng };
      if (isInAnyPrivacyZone(exact, zones)) return null;
      const snap =
        block.attrs.provider === 'custom' ||
        (block.attrs.provider === 'point' && options.location === 'approx500m');
      const at = snap ? approximateLocation(exact) : exact;
      return { ...block, attrs: { ...block.attrs, ...PUBLIC_META, lat: at.lat, lng: at.lng } };
    }
    case 'noteQuote': {
      const a = block.attrs;
      const inZone =
        a.lat !== null && a.lng !== null && isInAnyPrivacyZone({ lat: a.lat, lng: a.lng }, zones);
      const keepTime = options.time === 'minute' && a.time !== null;
      const out: NoteQuoteNode = {
        type: 'noteQuote',
        attrs: {
          ...PUBLIC_META,
          noteId: null,
          text: a.text,
          kind: a.kind,
          time: keepTime ? Math.floor((a.time as number) / 60_000) * 60_000 : null,
          offsetMin: keepTime ? a.offsetMin : null,
          place:
            inZone ||
            (a.place !== null &&
              zoneNames.some((n) => n.toLowerCase() === a.place?.trim().toLowerCase()))
              ? null
              : a.place,
          lat: null,
          lng: null,
        },
      };
      return out;
    }
  }
}

/**
 * The document as the public may see it. Pure; does not modify `doc`. The result is a valid
 * `BlogDoc` (days stay, even when everything in them was dropped, so the days keep their titles
 * and the day numbers of `routeMap` blocks still mean something).
 */
export function toPublicDoc(doc: BlogDoc, ctx: PublicDocOptions): BlogDoc {
  const visible = new Set(ctx.visiblePhotoIds);
  const zoneNames = zonePlaceNames(doc, ctx.zones);
  const content = doc.content.map((day): DaySectionNode => {
    const blocks: BlogBlock[] = [];
    for (const block of day.content) {
      const out = publicBlock(block, visible, ctx.zones, ctx.options, zoneNames);
      if (out) blocks.push(out);
    }
    const title = isUntouchedGenerated(day.attrs)
      ? scrubGeneratedTitle(
          day.attrs.title,
          zoneNames,
          day.content.flatMap((b) => (b.type === 'poiCard' ? [b.attrs.name.trim()] : [])),
          publicStopNames(day, ctx.zones),
        )
      : day.attrs.title;
    return {
      type: 'daySection',
      attrs: { ...day.attrs, ...PUBLIC_META, title, collapsed: false },
      content: blocks,
    };
  });
  return { type: 'doc', content };
}
