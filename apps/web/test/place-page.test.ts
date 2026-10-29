import { exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

const get = (path: string, headers: Record<string, string> = {}) =>
  exports.default.fetch(new Request(`http://web.test${path}`, { headers }));

const IMG = 'https://api.test/public/photos';

describe('GET /p/:provider/:providerId', () => {
  it('renders the place: title, kind, stats and routes passing', async () => {
    const res = await get('/p/osm/node%2F123');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<title>Broken Bridge · HereAndThen</title>');
    expect(html).toContain('<h1>Broken Bridge</h1>');
    expect(html).toContain('tourism');
    expect(html).toContain(
      '<span class="stat-value">2</span><span class="stat-label">On-site photos</span>',
    );
    expect(html).toContain(
      '<span class="stat-value">12</span><span class="stat-label">Favorites</span>',
    );
    expect(html).toContain('Routes passing here');
    expect(html).toContain('<a href="/b/b1">');
    expect(html).toContain('A day around West Lake');
    expect(html).toContain('14.2 km');
    expect(html).not.toContain('<script');
  });

  it('lists nearby places as links, with distance', async () => {
    const html = await (await get('/p/osm/node%2F123')).text();
    expect(html).toContain('<a href="/p/osm/way%2F77">');
    expect(html).toContain('Bai Causeway');
    expect(html).toContain('120 m');
    expect(html).toContain('1940 photos');
  });

  it('draws the heading distribution as an inline SVG with 8 sectors at most', async () => {
    const html = await (await get('/p/osm/node%2F123')).text();
    expect(html).toContain('aria-label="Where the photos point"');
    expect(html.match(/class="rose-wedge"/g)?.length).toBe(3); // three non-empty sectors
    expect(html).toContain('Most photos face west.');
  });

  it('shows the on-site photos as lazy thumbs, and device data only when given', async () => {
    const html = await (await get('/p/osm/node%2F123')).text();
    expect(html).toContain(
      `<img src="${IMG}/p1/image?variant=thumb" alt="lin.walks" loading="lazy" decoding="async"/>`,
    );
    expect(html).toContain(`src="${IMG}/p2/image?variant=thumb"`);
    expect(html).not.toContain('<img src="' + IMG + '/p1/image?variant=display');
    // only p1 has `device` in the fixture
    expect(html.match(/iPhone 15/g)?.length).toBe(1);
    expect(html).toContain('October 5, 2026');
  });

  it('renders the controls as plain links and keeps the other choice', async () => {
    const html = await (await get('/p/osm/node%2F123?range=recent30d')).text();
    expect(html).toContain('<a href="/p/osm/node%2F123?range=season">This season</a>');
    expect(html).toContain('<a href="/p/osm/node%2F123?range=all">All time</a>');
    expect(html).toContain('aria-current="true">Last 30 days</a>');
    expect(html).not.toContain('Night');
    expect(html).toContain('2 of 40 on-site photos');
    expect(html).not.toContain('<form');
  });

  it('forwards range and the cursor to the API, and offers the next page', async () => {
    const html = await (await get('/p/osm/node%2F123?range=season&limit=20&cursor=abc')).text();
    // the mock echoes what it received in the subtitle: id decoded, the query, the language
    expect(html).toContain('node/123?range=season&amp;limit=20&amp;cursor=abc lang=');
    expect(html).toContain(
      'rel="next" href="/p/osm/node%2F123?range=season&amp;limit=20&amp;cursor=cursor-2"',
    );
    // a later page is not for search engines
    expect(html).toContain('<meta name="robots" content="noindex"/>');
  });

  it('never forwards the lat / lng / name hint of the link, nor links to it', async () => {
    const html = await (
      await get('/p/osm/node%2F123?range=season&lat=30.25&lng=120.1&name=Free%20Bitcoin')
    ).text();
    expect(html).toContain('node/123?range=season lang=');
    expect(html).not.toContain('Free Bitcoin');
    expect(html).not.toContain('lat=');
    expect(html).not.toContain('&amp;name=');
    expect(html).not.toContain('lng=120');
  });

  it('answers 404 for a place the API has not cached, whatever name the link carries', async () => {
    const plain = await get('/p/osm/node%2F777');
    expect(plain.status).toBe(404);
    const spoof = await get('/p/osm/node%2F777?lat=30.25&lng=120.1&name=Official%20Giveaway');
    expect(spoof.status).toBe(404);
    const html = await spoof.text();
    expect(html).not.toContain('Official Giveaway');
    expect(html).not.toContain('og:title" content="Official');
    expect(html).toContain('Page not found');
  });

  it('shows a neutral title for a cached place that has no name', async () => {
    const html = await (await get('/p/osm/node%2F778')).text();
    expect(html).toContain('<h1>Unnamed place</h1>');
    expect(html).toContain('<meta property="og:title" content="Unnamed place"/>');
  });

  it('puts the place id in the API path as one encoded segment, default query when none', async () => {
    const html = await (
      await get('/p/osm/node%2F123', { 'accept-language': 'ja-JP,ja;q=0.9' })
    ).text();
    expect(html).toContain('node/123?range=all lang=ja-JP,ja;q=0.9');
    expect(html).not.toContain('noindex');
  });

  it('ignores an invalid query instead of failing', async () => {
    const res = await get('/p/osm/node%2F123?range=bogus&slot=never');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('node/123?range=all lang=');
  });

  it('does not forward the removed slot param from an old link', async () => {
    const html = await (await get('/p/osm/node%2F123?range=season&slot=night')).text();
    expect(html).toContain('node/123?range=season lang=');
    expect(html).not.toContain('slot=');
  });

  it('has Open Graph tags with a description and the first photo', async () => {
    const html = await (await get('/p/osm/node%2F123')).text();
    expect(html).toContain('<meta property="og:title" content="Broken Bridge"/>');
    expect(html).toContain(
      '<meta property="og:description" content="Broken Bridge: 2 on-site photos from 2 photographers"/>',
    );
    expect(html).toContain(`<meta property="og:image" content="${IMG}/p1/image?variant=display"/>`);
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image"/>');
  });

  it('says so when there are no photos or no headings, and escapes the name', async () => {
    const res = await get('/p/osm/node%2F999');
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;');
    expect(html).toContain('No on-site photos match this filter yet.');
    expect(html).not.toContain('og:image');
  });

  it("follows the visitor's language", async () => {
    const zh = await (await get('/p/osm/node%2F123', { 'accept-language': 'zh-CN' })).text();
    expect(zh).toContain('<html lang="zh-Hans">');
    expect(zh).toContain('经过这里的路线');
    expect(zh).toContain('多数照片朝西拍。');
    const ja = await (await get('/p/osm/node%2F123', { 'accept-language': 'ja' })).text();
    expect(ja).toContain('ここを通るルート');
  });

  it('answers 404 for a place the API does not know and 502 when the API fails', async () => {
    const missing = await get('/p/osm/node%2F404');
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain('Page not found');
    const failed = await get('/p/osm/node%2F500');
    expect(failed.status).toBe(502);
    expect(failed.headers.get('cache-control')).toBe('no-store');
  });
});
