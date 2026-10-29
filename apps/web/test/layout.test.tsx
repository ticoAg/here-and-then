import { describe, expect, it } from 'vitest';

import { absoluteUrl, Layout } from '../src/layout';

const render = (props: Partial<Parameters<typeof Layout>[0]> = {}) =>
  String(
    <Layout lang="en" title="T" description="D" path="/x" {...props}>
      <p>body</p>
    </Layout>,
  );

describe('Layout', () => {
  it('escapes the title, description and image in the head', () => {
    const html = render({
      title: '"><script>alert(1)</script>',
      description: `x" onload="y`,
      baseUrl: 'https://hat.example',
      og: { image: 'https://img.example/a.jpg?x="1"&y=2' },
    });
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('onload="y"');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain(
      '<meta property="og:image" content="https://img.example/a.jpg?x=&quot;1&quot;&amp;y=2"/>',
    );
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image"/>');
  });

  it('puts the content in the page frame, with the inline styles', () => {
    const html = render();
    expect(html).toContain('<main><p>body</p></main>');
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1"/>');
    expect(html).toContain('--accent: #ea580c');
    expect(html).not.toContain('<script');
  });
});

describe('absoluteUrl', () => {
  it('joins the origin and the path, or gives null', () => {
    expect(absoluteUrl('https://a.example', '/b/1')).toBe('https://a.example/b/1');
    expect(absoluteUrl('https://a.example///', 'b/1')).toBe('https://a.example/b/1');
    expect(absoluteUrl(undefined, '/b/1')).toBeNull();
    expect(absoluteUrl('', '/b/1')).toBeNull();
  });
});
