import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import app from '../src/index';

const get = (path: string, headers: Record<string, string> = {}) =>
  exports.default.fetch(new Request(`http://web.test${path}`, { headers }));

describe('GET /health', () => {
  it('returns ok and the environment name', async () => {
    const res = await get('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', environment: 'dev' });
  });
});

describe('placeholder pages', () => {
  it('serves a blog page as HTML with a language and a title', async () => {
    const res = await get('/b/0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const html = await res.text();
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<title>Coming soon · HereAndThen</title>');
    expect(html).toContain('<meta name="robots" content="noindex"/>');
  });

  it('serves a place page, with the provider id as one encoded segment', async () => {
    const res = await get('/p/osm/node%2F123');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Photos of this place');
  });

  it('answers 404 for ids that are not valid, and for unknown routes', async () => {
    expect((await get('/b/has.dots')).status).toBe(404);
    expect((await get('/p/osm/node-123')).status).toBe(404);
    expect((await get('/p/osm/node/123')).status).toBe(404); // an unencoded slash is another route
    expect((await get('/p/google/x')).status).toBe(404);
    const missing = await get('/nope');
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain('Page not found');
  });

  it("follows the visitor's language", async () => {
    const zh = await (await get('/b/b1', { 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.5' })).text();
    expect(zh).toContain('<html lang="zh-Hans">');
    expect(zh).toContain('即将上线');
    const ja = await (await get('/p/osm/node%2F1', { 'accept-language': 'ja' })).text();
    expect(ja).toContain('<html lang="ja">');
    expect(ja).toContain('近日公開');
  });
});

describe('Open Graph and canonical tags', () => {
  it('are added when the site has an origin, and the path is escaped', async () => {
    const res = await app.request(
      '/p/osm/node%2F42',
      {},
      { ...env, PUBLIC_BASE_URL: 'https://hat.example/' },
    );
    const html = await res.text();
    expect(html).toContain('<link rel="canonical" href="https://hat.example/p/osm/node%2F42"/>');
    expect(html).toContain(
      '<meta property="og:url" content="https://hat.example/p/osm/node%2F42"/>',
    );
    expect(html).toContain('<meta property="og:type" content="website"/>');
    expect(html).toContain('<meta name="twitter:card" content="summary"/>');
    expect(html).toContain('<meta property="og:site_name" content="HereAndThen"/>');
  });

  it('are left out without an origin, and a blog is an article', async () => {
    const html = await (await get('/b/b1')).text();
    expect(html).not.toContain('rel="canonical"');
    expect(html).not.toContain('og:url');
    expect(html).toContain('<meta property="og:type" content="article"/>');
  });
});
