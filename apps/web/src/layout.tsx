import type { Context } from 'hono';
import { html, raw } from 'hono/html';
import type { PropsWithChildren } from 'hono/jsx';

import { strings, type WebLang } from './lang';
import { PAGE_CSS } from './styles';

export type OpenGraph = {
  /** `article` for a blog, `website` for everything else. */
  type?: 'website' | 'article';
  /** Absolute URL of the share image; omitted when the page has none. */
  image?: string | null;
};

export type LayoutProps = PropsWithChildren<{
  lang: WebLang;
  title: string;
  description: string;
  /** Path (and query) of the page on this site, for the canonical link and `og:url`. */
  path: string;
  /** Origin of the site (`PUBLIC_BASE_URL`); without it the URLs stay relative-free and are left out. */
  baseUrl?: string;
  og?: OpenGraph;
  /** Search engines should not list the page (not-found and placeholder pages). */
  noindex?: boolean;
}>;

/** `https://host` + `/path`, or null when the site has no origin configured yet. */
export function absoluteUrl(baseUrl: string | undefined, path: string): string | null {
  if (!baseUrl) return null;
  return `${baseUrl.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * The page frame: document language, character set, viewport, title, description, canonical and
 * Open Graph / Twitter card tags, the inline styles and the site header. Hono JSX escapes every
 * value it renders, including the attribute values below.
 */
export function Layout(props: LayoutProps) {
  const { lang, title, description, path, baseUrl, og, noindex } = props;
  const s = strings(lang);
  const url = absoluteUrl(baseUrl, path);
  const fullTitle = `${title} · ${s.appName}`;
  return (
    <html lang={lang}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{fullTitle}</title>
        <meta name="description" content={description} />
        {noindex ? <meta name="robots" content="noindex" /> : null}
        {url ? <link rel="canonical" href={url} /> : null}
        <meta property="og:site_name" content={s.appName} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        <meta property="og:type" content={og?.type ?? 'website'} />
        {url ? <meta property="og:url" content={url} /> : null}
        {og?.image ? <meta property="og:image" content={og.image} /> : null}
        <meta name="twitter:card" content={og?.image ? 'summary_large_image' : 'summary'} />
        <meta name="twitter:title" content={title} />
        <meta name="twitter:description" content={description} />
        {og?.image ? <meta name="twitter:image" content={og.image} /> : null}
        <style>{raw(PAGE_CSS)}</style>
      </head>
      <body>
        <div class="page">
          <header class="site-header">
            <a class="brand" href="/">
              {s.appName}
            </a>
          </header>
          <main>{props.children}</main>
        </div>
      </body>
    </html>
  );
}

/** Sends a page as HTML with the doctype (`c.html` does not add one for JSX). */
export function renderPage(
  c: Context,
  page: unknown,
  status: 200 | 404 = 200,
): Response | Promise<Response> {
  return c.html(html`<!DOCTYPE html>${page}`, status);
}
