import {
  HEADING_SECTORS,
  PLACE_RANGES,
  TIME_SLOTS,
  publicPlaceQueryString,
  webBlogPath,
  webPlacePath,
  type PlaceRange,
  type PublicPhotoDto,
  type PublicPlaceDto,
  type PublicPlaceQuery,
  type TimeSlot,
} from '@hereandthen/core';
import { raw } from 'hono/html';

import { formatDay, formatDistance, formatNumber } from '../format';
import { renderHeadingRose } from '../heading-svg';
import { photoImageUrl } from '../images';
import type { Strings, WebLang } from '../lang';
import { Layout } from '../layout';

// The public page of a place: `/p/:provider/:providerId`. The filters are plain links (the page
// has no script); the API already applies the public rules (hidden fields, approximate photos), so
// the page shows exactly what it is given.

export type PlacePageProps = {
  lang: WebLang;
  s: Strings;
  dto: PublicPlaceDto;
  /** The filter and page the visitor asked for, as forwarded to the API (never a name hint). */
  query: PublicPlaceQuery;
  imageOrigin: string | null;
  baseUrl?: string;
};

/** Link to the same place with another filter (and optionally a page cursor). */
export function placeFilterHref(
  place: { provider: 'osm' | 'custom'; providerId: string },
  query: PublicPlaceQuery,
  change: { range?: PlaceRange; slot?: TimeSlot | null; cursor?: string | null },
): string {
  const next: PublicPlaceQuery = {
    range: change.range ?? query.range,
    slot: change.slot === undefined ? query.slot : change.slot,
  };
  if (query.limit !== undefined) next.limit = query.limit;
  if (change.cursor) next.cursor = change.cursor;
  return `${webPlacePath(place.provider, place.providerId)}?${publicPlaceQueryString(next)}`;
}

function Stat(props: { value: string; label: string }) {
  return (
    <div class="stat">
      <span class="stat-value">{props.value}</span>
      <span class="stat-label">{props.label}</span>
    </div>
  );
}

function PhotoCell(props: { photo: PublicPhotoDto; src: string | null; lang: WebLang }) {
  const { photo, src, lang } = props;
  const date = photo.takenDate ? formatDay(lang, photo.takenDate) : null;
  const device = photo.device
    ? [photo.device.make, photo.device.model].filter(Boolean).join(' ')
    : '';
  return (
    <li>
      <figure>
        {src ? (
          <img src={src} alt={photo.photographer.name} loading="lazy" decoding="async" />
        ) : null}
        {date || device ? (
          <figcaption>
            {date ? <span>{date}</span> : null}
            {device ? <span>{device}</span> : null}
          </figcaption>
        ) : null}
      </figure>
    </li>
  );
}

export function PlacePage(props: PlacePageProps) {
  const { lang, s, dto, query, imageOrigin, baseUrl } = props;
  const { counts } = dto;
  // A cached place can have no usable name; the page never invents one.
  const place = { ...dto.place, name: dto.place.name || s.unnamedPlace };
  const ref = { provider: place.provider, providerId: place.providerId };
  const headings = dto.headings;
  const dominant = headings.dominant
    ? s.directions[HEADING_SECTORS.indexOf(headings.dominant)]
    : undefined;
  const firstPhoto = dto.photos.find((photo) => photoImageUrl(imageOrigin, photo.id, 'display'));
  const filtered = counts.photos !== counts.allPhotos;
  const kindLine = [place.kind, dto.place.subtitle].filter((part) => part).join(' · ');
  const photoCount = formatNumber(lang, counts.photos);
  return (
    <Layout
      lang={lang}
      title={place.name}
      description={s.placeDescription(place.name, counts.photos, counts.photographers)}
      path={webPlacePath(place.provider, place.providerId)}
      baseUrl={baseUrl}
      og={{ image: firstPhoto ? photoImageUrl(imageOrigin, firstPhoto.id, 'display') : null }}
      noindex={query.cursor !== undefined}
    >
      <section class="card place-head">
        <h1>{place.name}</h1>
        {kindLine ? <p class="place-kind">{kindLine}</p> : null}
        <div class="stats">
          <Stat value={photoCount} label={s.statOnSitePhotos} />
          <Stat value={formatNumber(lang, counts.photographers)} label={s.statPhotographers} />
          <Stat value={formatNumber(lang, dto.favoriteCount)} label={s.statFavorites} />
        </div>
        <figure class="rose">
          {headings.known > 0 ? (
            <>
              {raw(
                renderHeadingRose(headings.buckets, {
                  label: s.headingTitle,
                  cardinals: s.cardinals,
                }),
              )}
              <figcaption>{dominant ? s.headingMost(dominant) : s.headingTitle}</figcaption>
            </>
          ) : (
            <figcaption>{s.headingNone}</figcaption>
          )}
        </figure>
      </section>

      <nav class="filters">
        <ul class="seg" aria-label={s.rangeLabel}>
          {PLACE_RANGES.map((range) => (
            <li>
              <a
                href={placeFilterHref(ref, query, { range })}
                aria-current={query.range === range ? 'true' : undefined}
              >
                {s.ranges[range]}
              </a>
            </li>
          ))}
        </ul>
        <ul class="seg" aria-label={s.slotLabel}>
          {[null, ...TIME_SLOTS].map((slot) => (
            <li>
              <a
                href={placeFilterHref(ref, query, { slot })}
                aria-current={query.slot === slot ? 'true' : undefined}
              >
                {s.slots[slot ?? 'any']}
              </a>
            </li>
          ))}
        </ul>
        {filtered ? (
          <span class="muted">{s.filteredCount(counts.photos, counts.allPhotos)}</span>
        ) : null}
      </nav>

      <h2 class="section">{s.photosHeading}</h2>
      {dto.photos.length > 0 ? (
        <ul class="photo-grid">
          {dto.photos.map((photo) => (
            <PhotoCell
              photo={photo}
              src={photoImageUrl(imageOrigin, photo.id, 'thumb')}
              lang={lang}
            />
          ))}
        </ul>
      ) : (
        <p class="muted">{s.noPhotos}</p>
      )}
      {dto.nextCursor ? (
        <a class="more" rel="next" href={placeFilterHref(ref, query, { cursor: dto.nextCursor })}>
          {s.morePhotos}
        </a>
      ) : null}

      {dto.routes.length > 0 ? (
        <>
          <h2 class="section">{s.routesHeading}</h2>
          <ul class="list">
            {dto.routes.map((route) => (
              <li>
                <a href={webBlogPath(route.blogId)}>
                  <span class="grow">
                    <span class="title">{route.title}</span>
                    <span class="sub">{s.routeMeta(route.author.name, route.stopCount)}</span>
                  </span>
                  {route.distanceM !== null ? (
                    <span class="end">{formatDistance(lang, route.distanceM)}</span>
                  ) : null}
                </a>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {dto.nearby.length > 0 ? (
        <>
          <h2 class="section">{s.nearbyHeading}</h2>
          <ul class="list">
            {dto.nearby.map((near) => (
              <li>
                <a
                  href={near.provider === 'osm' ? webPlacePath('osm', near.providerId) : undefined}
                >
                  <span class="grow">
                    <span class="title">{near.name}</span>
                    <span class="sub">{s.nearbyPhotos(near.photoCount)}</span>
                  </span>
                  <span class="end">{formatDistance(lang, near.distanceM)}</span>
                </a>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <p class="app-hint">
        {s.openInAppHint}{' '}
        <a href={`hereandthen://place/${place.provider}/${encodeURIComponent(place.providerId)}`}>
          {s.openInApp}
        </a>
      </p>
    </Layout>
  );
}
