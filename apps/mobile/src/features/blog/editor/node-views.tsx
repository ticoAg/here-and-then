import { renderRouteSvg } from '@hereandthen/blog-schema';
import { NodeViewContent, NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { moveBlock } from './commands';
import { useImage } from './images';
import type { EditorStrings } from './types';

// The React node views of the blog's own blocks (docs/tech-stack.md 7.4: React node views belong
// to the editor, #28). They draw the blocks like prototype 20: photo thumbnails, the place card
// with its 实地 pill, the route as the static SVG of blog-schema, the quote of a quick note, and
// the folding day sections. Nothing here saves: the editor reports the whole document.

export type ViewContext = {
  strings: EditorStrings;
  kindLabels: Record<string, string>;
};

const Ctx = createContext<ViewContext | null>(null);
export const ViewContextProvider = Ctx.Provider;

function useStrings(): ViewContext {
  const value = useContext(Ctx);
  if (!value) throw new Error('node views need a ViewContextProvider');
  return value;
}

/** `{n}` replaced by the number or text given. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? String(values[key]) : whole,
  );
}

/** One or other form of a counted text. */
export function counted(one: string, other: string, n: number): string {
  return fill(n === 1 ? one : other, { n });
}

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

export function PinIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...stroke} aria-hidden="true">
      <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </svg>
  );
}

export function MicIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" {...stroke} strokeWidth={2} aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}

export function NoteIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...stroke} aria-hidden="true">
      <path d="M5 4h14v16H5z" />
      <path d="M8 9h8M8 13h8M8 17h5" />
    </svg>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      {...stroke}
      strokeWidth={2}
      style={{ transform: `rotate(${open ? 180 : 0}deg)` }}
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

// ---- pictures ----------------------------------------------------------------------------------

function Picture({ photoId, alt }: { photoId: string; alt?: string }) {
  const { strings } = useStrings();
  const image = useImage(photoId);
  if (image?.status === 'ready') return <img src={image.uri} alt={alt ?? ''} draggable={false} />;
  if (image?.status === 'failed') return <span className="noimg">{strings.photoMissing}</span>;
  return <span className="noimg loading" aria-hidden="true" />;
}

export { Picture };

// ---- the actions of a selected block -----------------------------------------------------------

function BlockActions({ props }: { props: ReactNodeViewProps }) {
  const { strings } = useStrings();
  if (!props.selected) return null;
  const move = (direction: -1 | 1) => {
    const pos = props.getPos();
    if (pos === undefined) return;
    const tr = moveBlock(props.editor.state, pos, direction);
    if (tr) props.editor.view.dispatch(tr);
  };
  return (
    <div className="blk-actions" contentEditable={false}>
      <button type="button" aria-label={strings.moveUp} onClick={() => move(-1)}>
        ↑
      </button>
      <button type="button" aria-label={strings.moveDown} onClick={() => move(1)}>
        ↓
      </button>
      <button
        type="button"
        className="danger"
        aria-label={strings.remove}
        onClick={props.deleteNode}
      >
        ×
      </button>
    </div>
  );
}

function Block({ props, children }: { props: ReactNodeViewProps; children: ReactNode }) {
  return (
    <NodeViewWrapper className="blk" data-type={props.node.type.name}>
      {children}
      <BlockActions props={props} />
    </NodeViewWrapper>
  );
}

// ---- photo and grid ----------------------------------------------------------------------------

export function PhotoView(props: ReactNodeViewProps) {
  const { strings } = useStrings();
  const { photoId, caption } = props.node.attrs as { photoId: string; caption: string };
  return (
    <Block props={props}>
      <div className="photo-one">
        <Picture photoId={photoId} alt={caption} />
      </div>
      <input
        className="caption"
        value={caption}
        maxLength={200}
        placeholder={strings.captionPlaceholder}
        onChange={(event) => props.updateAttributes({ caption: event.target.value })}
      />
    </Block>
  );
}

export function PhotoGridView(props: ReactNodeViewProps) {
  const { photoIds } = props.node.attrs as { photoIds: string[] };
  return (
    <Block props={props}>
      <div className="grid">
        {photoIds.map((id) => (
          <span className="cell" key={id}>
            <Picture photoId={id} />
          </span>
        ))}
      </div>
    </Block>
  );
}

// ---- place card --------------------------------------------------------------------------------

export function PoiCardView(props: ReactNodeViewProps) {
  const { strings, kindLabels } = useStrings();
  const { name, kind, onSite } = props.node.attrs as {
    name: string;
    kind: string | null;
    onSite: boolean;
  };
  const sub = kind ? (kindLabels[kind] ?? kind.replace(/_/g, ' ')) : '';
  return (
    <Block props={props}>
      <div className="poi">
        <span className="tile">
          <PinIcon />
        </span>
        <span className="text">
          <span className="name">{name}</span>
          {sub ? <span className="sub">{sub}</span> : null}
        </span>
        {onSite ? (
          <span className="pill">
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              {...stroke}
              strokeWidth={2.5}
              aria-hidden="true"
            >
              <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" />
              <path d="m9.5 9.5 2 2 3.5-3.5" />
            </svg>
            {strings.onSite}
          </span>
        ) : null}
      </div>
    </Block>
  );
}

// ---- route map ---------------------------------------------------------------------------------

type RoutePoint = { lat: number; lng: number };

/** The places of a day (or of the trip) as the card list of the document gives them. */
function routePoints(editor: ReactNodeViewProps['editor'], day: number | null): RoutePoint[] {
  const points: RoutePoint[] = [];
  editor.state.doc.forEach((dayNode) => {
    if (day !== null && dayNode.attrs.day !== day) return;
    dayNode.forEach((block) => {
      if (block.type.name !== 'poiCard') return;
      const last = points[points.length - 1];
      const point = { lat: Number(block.attrs.lat), lng: Number(block.attrs.lng) };
      if (!last || last.lat !== point.lat || last.lng !== point.lng) points.push(point);
    });
  });
  return points;
}

/** How long after the last edit the route is looked at again. */
const ROUTE_DELAY_MS = 300;

export function RouteMapView(props: ReactNodeViewProps) {
  const { strings } = useStrings();
  const { editor } = props;
  const day = (props.node.attrs as { day: number | null }).day;
  // The list of stops as text: the drawing is rebuilt only when it changes, not on every key
  // typed (typing in a paragraph never changes it, and the check itself waits for a pause).
  const [stops, setStops] = useState(() => JSON.stringify(routePoints(editor, day)));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const look = () => setStops(JSON.stringify(routePoints(editor, day)));
    const onUpdate = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(look, ROUTE_DELAY_MS);
    };
    look();
    editor.on('update', onUpdate);
    return () => {
      editor.off('update', onUpdate);
      if (timer !== null) clearTimeout(timer);
    };
  }, [editor, day]);
  const label = day === null ? strings.routeAll : fill(strings.routeDay, { n: day });
  const svg = useMemo(() => {
    const points = JSON.parse(stops) as RoutePoint[];
    return points.length === 0 ? null : renderRouteSvg(points, { label, width: 640, height: 260 });
  }, [stops, label]);
  return (
    <Block props={props}>
      <figure className="route">
        {svg ? (
          <div className="map" dangerouslySetInnerHTML={{ __html: svg }} />
        ) : (
          <div className="day-empty">{strings.routeEmpty}</div>
        )}
        <figcaption>{label}</figcaption>
      </figure>
    </Block>
  );
}

// ---- quick note --------------------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0');

function clock(time: number, offsetMin: number | null): string {
  const d = new Date(time + (offsetMin ?? 0) * 60_000);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function NoteQuoteView(props: ReactNodeViewProps) {
  const { strings } = useStrings();
  const { text, kind, place, time, offsetMin } = props.node.attrs as {
    text: string;
    kind: 'voice' | 'text';
    place: string | null;
    time: number | null;
    offsetMin: number | null;
  };
  const by = [
    kind === 'voice' ? strings.voiceQuote : strings.textQuote,
    place,
    time !== null ? clock(time, offsetMin) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Block props={props}>
      <blockquote className="quote">
        <textarea
          rows={Math.max(1, Math.min(8, Math.ceil(text.length / 18)))}
          value={text}
          maxLength={5000}
          placeholder={strings.quotePlaceholder}
          onChange={(event) => props.updateAttributes({ text: event.target.value })}
        />
        <span className="by">
          {kind === 'voice' ? <MicIcon /> : <NoteIcon />}
          {by}
        </span>
      </blockquote>
    </Block>
  );
}

// ---- day section -------------------------------------------------------------------------------

export function DaySectionView(props: ReactNodeViewProps) {
  const { strings } = useStrings();
  const { title, collapsed } = props.node.attrs as { title: string; collapsed: boolean };
  const stats = useMemo(() => {
    let places = 0;
    let notes = 0;
    const photos = new Set<string>();
    props.node.forEach((block) => {
      const name = block.type.name;
      if (name === 'poiCard') places += 1;
      else if (name === 'noteQuote') notes += 1;
      else if (name === 'photo') photos.add(String(block.attrs.photoId));
      else if (name === 'photoGrid')
        for (const id of block.attrs.photoIds as string[]) photos.add(id);
    });
    return { places, notes, photos: photos.size };
  }, [props.node]);
  const summary = [
    stats.places > 0 ? counted(strings.dayPlacesOne, strings.dayPlaces, stats.places) : null,
    stats.photos > 0 ? counted(strings.dayPhotosOne, strings.dayPhotos, stats.photos) : null,
    stats.notes > 0 ? counted(strings.dayNotesOne, strings.dayNotes, stats.notes) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const toggle = () => props.updateAttributes({ collapsed: !collapsed });
  return (
    <NodeViewWrapper as="section" className="day" data-type="daySection">
      <div className={`day-head${collapsed ? ' folded' : ''}`} contentEditable={false}>
        {collapsed ? (
          <button type="button" className="day-folded-text" aria-expanded={false} onClick={toggle}>
            <b>{title || strings.dayTitlePlaceholder}</b>
            <small>{summary || strings.dayEmpty}</small>
          </button>
        ) : (
          <input
            className="day-title"
            value={title}
            maxLength={120}
            placeholder={strings.dayTitlePlaceholder}
            onChange={(event) => props.updateAttributes({ title: event.target.value })}
          />
        )}
        <button
          type="button"
          className="chevron"
          aria-expanded={!collapsed}
          aria-label={collapsed ? strings.expandDay : strings.collapseDay}
          onClick={toggle}
        >
          <Chevron open={!collapsed} />
        </button>
      </div>
      <NodeViewContent className={`day-body${collapsed ? ' hidden' : ''}`} />
    </NodeViewWrapper>
  );
}
