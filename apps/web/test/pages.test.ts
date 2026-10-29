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

describe('routing and not-found pages', () => {
  it('answers 404 for ids that are not valid, and for unknown routes', async () => {
    expect((await get('/b/has.dots')).status).toBe(404);
    expect((await get('/p/osm/node-123')).status).toBe(404);
    expect((await get('/p/osm/node/123')).status).toBe(404); // an unencoded slash is another route
    expect((await get('/p/google/x')).status).toBe(404);
    const missing = await get('/nope');
    expect(missing.status).toBe(404);
    expect(missing.headers.get('content-type')).toContain('text/html');
    expect(await missing.text()).toContain('Page not found');
  });

  it('has a small home page', async () => {
    const res = await get('/');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<h1>HereAndThen</h1>');
  });

  it("follows the visitor's language on the not-found page", async () => {
    const zh = await (await get('/nope', { 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.5' })).text();
    expect(zh).toContain('<html lang="zh-Hans">');
    expect(zh).toContain('找不到这个页面');
    const ja = await (await get('/nope', { 'accept-language': 'ja' })).text();
    expect(ja).toContain('<html lang="ja">');
    expect(ja).toContain('ページが見つかりません');
  });
});

describe('Open Graph and canonical tags', () => {
  it('are added when the site has an origin, and the path is escaped', async () => {
    const res = await app.request(
      '/p/osm/node%2F123?range=season',
      {},
      { ...env, PUBLIC_BASE_URL: 'https://hat.example/' },
    );
    const html = await res.text();
    expect(html).toContain('<link rel="canonical" href="https://hat.example/p/osm/node%2F123"/>');
    expect(html).toContain(
      '<meta property="og:url" content="https://hat.example/p/osm/node%2F123"/>',
    );
    expect(html).toContain('<meta property="og:type" content="website"/>');
    expect(html).toContain('<meta property="og:site_name" content="HereAndThen"/>');
  });

  it('are left out without an origin, and a blog is an article', async () => {
    const html = await (await get('/b/b1')).text();
    expect(html).not.toContain('rel="canonical"');
    expect(html).not.toContain('og:url');
    expect(html).toContain('<meta property="og:type" content="article"/>');
  });
});
