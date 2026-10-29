import {
  renderHtml,
  renderRouteSvg,
  type BlogDoc,
  type RenderContext,
} from '@hereandthen/blog-schema';
import {
  webBlogPath,
  webPlacePath,
  type PublicBlogDto,
  type PublicStopDto,
} from '@hereandthen/core';
import { raw } from 'hono/html';

import { formatDayRange, formatInstant, formatLocalTime, formatNumber } from '../format';
import { photoImageUrl } from '../images';
import type { Strings, WebLang } from '../lang';
import { Layout } from '../layout';

// The public page of a blog: `/b/:id`. The body is the HTML of blog-schema's `renderHtml`, which
// escapes everything it prints; the route drawings are generated SVG built from numbers only.
// Everything else is Hono JSX, which escapes every value.

export type BlogPageProps = {
  lang: WebLang;
  s: Strings;
  dto: PublicBlogDto;
  /** The validated document (`validateDoc` of `dto.doc`). */
  doc: BlogDoc;
  /** Origin the photos are served from; null renders the page without photos. */
  imageOrigin: string | null;
  baseUrl?: string;
};

/** The `RenderContext` of a blog: photo URLs, place links, route drawings, local times and labels. */
export function blogRenderContext({
  s,
  dto,
  imageOrigin,
}: Pick<BlogPageProps, 's' | 'dto' | 'imageOrigin'>): RenderContext {
  // The document is already the public version, but only photos the API lists with it are shown.
  const known = new Set(dto.photos.map((photo) => photo.id));
  return {
    photoUrl: (photoId, variant) =>
      known.has(photoId) ? photoImageUrl(imageOrigin, photoId, variant) : null,
    placeHref: (place) => (place.provider === 'osm' ? webPlacePath('osm', place.providerId) : null),
    routeMap: ({ day }) => {
      const stops =
        day === null ? dto.blog.stops : dto.blog.stops.filter((stop) => stop.day === day);
      return stops.length === 0 ? null : { svg: renderRouteSvg(stops, { label: s.routeLabel }) };
    },
    formatTime: formatLocalTime,
    labels: {
      day: s.dayLabel,
      onSite: s.onSite,
      voiceNote: s.voiceNote,
      textNote: s.textNote,
      route: s.routeLabel,
    },
  };
}

/** The share image: the cover, else the first photo of the document; null without an image origin. */
export function blogShareImage(dto: PublicBlogDto, imageOrigin: string | null): string | null {
  const id = dto.blog.coverPhotoId ?? dto.photos[0]?.id ?? null;
  return id ? photoImageUrl(imageOrigin, id, 'display') : null;
}

function Stat(props: { value: string; label: string }) {
  return (
    <div class="stat">
      <span class="stat-value">{props.value}</span>
      <span class="stat-label">{props.label}</span>
    </div>
  );
}

function StopList(props: { stops: readonly PublicStopDto[]; s: Strings }) {
  return (
    <ol class="stops">
      {props.stops.map((stop, i) => (
        <li>
          <span class="stop-n">{i + 1}</span>
          {stop.provider === 'osm' && stop.hasPlacePage ? (
            <a href={webPlacePath('osm', stop.providerId)}>{stop.name}</a>
          ) : (
            <span>{stop.name}</span>
          )}
          {stop.onSite ? <span class="stop-meta">{props.s.onSite}</span> : null}
        </li>
      ))}
    </ol>
  );
}

export function BlogPage(props: BlogPageProps) {
  const { lang, s, dto, doc, imageOrigin, baseUrl } = props;
  const blog = dto.blog;
  const cover = blog.coverPhotoId ? photoImageUrl(imageOrigin, blog.coverPhotoId, 'display') : null;
  const body = renderHtml(doc, blogRenderContext(props));
  const dates =
    formatDayRange(lang, blog.startDate, blog.endDate) ?? formatInstant(lang, blog.publishedAt);
  const area = [blog.originName, blog.destinationName]
    .filter((name): name is string => !!name && name !== '')
    .filter((name, i, all) => all.indexOf(name) === i)
    .join(' → ');
  const byline = [dates, area].filter((part) => part).join(' · ');
  const initial = [...blog.author.name][0] ?? '?';
  const description =
    blog.excerpt.trim() !== '' ? blog.excerpt : s.blogDescription(blog.author.name);
  return (
    <Layout
      lang={lang}
      title={blog.title}
      description={description}
      path={webBlogPath(blog.id)}
      baseUrl={baseUrl}
      og={{ type: 'article', image: blogShareImage(dto, imageOrigin) }}
    >
      {cover ? (
        <figure class="cover">
          <img src={cover} alt="" decoding="async" fetchpriority="high" />
        </figure>
      ) : null}
      <h1>{blog.title}</h1>
      <div class="byline">
        <span class="avatar" aria-hidden="true">
          {initial}
        </span>
        <span class="byline-text">
          <span class="byline-name">{blog.author.name}</span>
          {byline ? <span class="byline-meta">{byline}</span> : null}
        </span>
      </div>
      <div class="stats">
        <Stat value={formatNumber(lang, blog.dayCount)} label={s.statDays} />
        {blog.distanceM !== null ? (
          <Stat value={formatNumber(lang, blog.distanceM / 1000, 1)} label={s.statDistance} />
        ) : null}
        <Stat value={formatNumber(lang, blog.stops.length)} label={s.statStops} />
        <Stat value={formatNumber(lang, blog.photoCount)} label={s.statPhotos} />
      </div>
      {blog.stops.length > 0 ? (
        <section class="route-card" aria-label={s.routeLabel}>
          {raw(renderRouteSvg(blog.stops, { label: s.routeLabel }))}
          <StopList stops={blog.stops} s={s} />
        </section>
      ) : null}
      {raw(body)}
      <p class="app-hint">
        {s.openInAppHint}{' '}
        <a href={`hereandthen://public/blog/${encodeURIComponent(blog.id)}`}>{s.openInApp}</a>
      </p>
    </Layout>
  );
}
