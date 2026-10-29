import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import app from '../src/index';

const get = (path: string, headers: Record<string, string> = {}) =>
  exports.default.fetch(new Request(`http://web.test${path}`, { headers }));

const IMG = 'https://api.test/public/photos';

describe('GET /b/:id', () => {
  it('renders the blog: title, author, dates, stats, route, body', async () => {
    const res = await get('/b/b1');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const html = await res.text();
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<title>A day around West Lake · HereAndThen</title>');
    expect(html).toContain('<h1>A day around West Lake</h1>');
    expect(html).toContain('lin.walks');
    expect(html).toContain('October 5, 2026 – October 6, 2026');
    expect(html).toContain('Hangzhou → West Lake');
    // stats: days, km, stops, photos
    expect(html).toContain(
      '<span class="stat-value">14.2</span><span class="stat-label">km</span>',
    );
    expect(html).toContain('<span class="stat-label">Stops</span>');
    // the body from renderHtml
    expect(html).toContain('<article class="hat-blog">');
    expect(html).toContain('Day 1</span> Morning');
    expect(html).toContain('<span class="hat-day-no">Day 2</span>');
    // a voice note with the local time of its place: 10:16 UTC at +08:00
    expect(html).toContain('Voice note · 18:16');
    // no client script
    expect(html).not.toContain('<script');
  });

  it('draws the route from the public stops and links osm stops to their place page', async () => {
    const html = await (await get('/b/b1')).text();
    // the overall route, and the day-1 route map block of the document
    const drawings = html.match(
      /<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 640 360"/g,
    );
    expect(drawings?.length).toBe(2);
    expect(html).toContain('aria-label="Route"');
    expect(html).toContain('<a href="/p/osm/node%2F123">Broken Bridge</a>');
    // custom and point stops have no link, in the list or in the body
    expect(html).toContain('<span>My secret bench</span>');
    expect(html).toContain('<span>Somewhere</span>');
    expect(html).not.toContain('/p/custom');
    expect(html).toContain('<span class="hat-poi-name">My secret bench</span>');
  });

  it('shows photos through the absolute public image URLs, display variant, lazy', async () => {
    const html = await (await get('/b/b1')).text();
    expect(html).toContain(
      `<img src="${IMG}/p1/image?variant=display" alt="The &quot;bridge&quot;" loading="lazy" decoding="async">`,
    );
    expect(html).toContain(`src="${IMG}/p2/image?variant=display"`);
    // the cover
    expect(html).toContain(`<figure class="cover"><img src="${IMG}/p1/image?variant=display"`);
    // a photo the API does not list with the document is left out
    expect(html).not.toContain('/photos/gone/');
    expect(html).not.toContain('Withdrawn');
  });

  it('has Open Graph and Twitter tags with the excerpt and the cover', async () => {
    const res = await app.request('/b/b1', {}, { ...env, PUBLIC_BASE_URL: 'https://hat.example' });
    const html = await res.text();
    expect(html).toContain('<meta property="og:title" content="A day around West Lake"/>');
    expect(html).toContain(
      '<meta property="og:description" content="We walked from the bridge to the causeway."/>',
    );
    expect(html).toContain(
      '<meta name="description" content="We walked from the bridge to the causeway."/>',
    );
    expect(html).toContain(`<meta property="og:image" content="${IMG}/p1/image?variant=display"/>`);
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image"/>');
    expect(html).toContain('<meta property="og:type" content="article"/>');
    expect(html).toContain('<link rel="canonical" href="https://hat.example/b/b1"/>');
    expect(html).not.toContain('noindex');
  });

  it('renders without photos when the API has no public origin', async () => {
    const res = await app.request('/b/b1', {}, { ...env, API_PUBLIC_URL: '' });
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('og:image');
    expect(res.headers.get('content-security-policy')).toContain("img-src 'self';");
    expect(html).toContain('<meta name="twitter:card" content="summary"/>');
  });

  it('works for a blog without cover and route', async () => {
    const html = await (await get('/b/nocover')).text();
    expect(html).not.toContain('class="cover"');
    expect(html).not.toContain('class="route-card"');
    expect(html).toContain('<article class="hat-blog">');
  });

  it("follows the visitor's language", async () => {
    const zh = await (await get('/b/b1', { 'accept-language': 'zh-CN,zh;q=0.9' })).text();
    expect(zh).toContain('<html lang="zh-Hans">');
    expect(zh).toContain('第 1 天');
    expect(zh).toContain('语音笔记');
    expect(zh).toContain('2026年10月5日');
    const ja = await (await get('/b/b1', { 'accept-language': 'ja' })).text();
    expect(ja).toContain('<html lang="ja">');
    expect(ja).toContain('1日目');
    expect(ja).toContain('アプリで開く');
  });

  it('escapes hostile text in the title, author, body and captions', async () => {
    const html = await (await get('/b/xss')).text();
    expect(html).not.toContain('<script>alert(1)');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('onerror=alert(1)>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    // the body text of the fixture is hostile as well, and so is the `<b>`
    const body = await (await get('/b/b1')).text();
    expect(body).not.toContain('<script>');
    expect(body).not.toContain('<b>bold</b>');
    expect(body).toContain(
      'Hello &lt;script&gt;alert(1)&lt;/script&gt; &amp; &lt;b&gt;bold&lt;/b&gt;',
    );
  });
});

describe('failures of the API', () => {
  it('answers 404 with a not-found page when the API says 404', async () => {
    const res = await get('/b/missing');
    expect(res.status).toBe(404);
    const html = await res.text();
    expect(html).toContain('Page not found');
    expect(html).toContain('<meta name="robots" content="noindex"/>');
    expect(res.headers.get('cache-control')).toBe('public, max-age=30');
  });

  it('answers 502 when the API fails, answers garbage or sends a document that is not valid', async () => {
    for (const id of ['boom', 'notjson', 'baddoc']) {
      const res = await get(`/b/${id}`);
      expect(res.status, id).toBe(502);
      expect(await res.text()).toContain('Something went wrong');
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('answers 502 when the service binding itself throws', async () => {
    const broken = {
      ...env,
      API: { fetch: () => Promise.reject(new Error('down')) } as unknown as Fetcher,
    };
    const res = await app.request('/b/b1', {}, broken);
    expect(res.status).toBe(502);
    expect(await res.text()).toContain('Something went wrong');
  });
});
