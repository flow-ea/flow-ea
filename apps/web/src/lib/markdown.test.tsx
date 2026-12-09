import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown';

const html = (s: string) => renderToStaticMarkup(<>{renderMarkdown(s)}</>);

describe('16.5: Markdown', () => {
  it('styles headings, emphasis, code, lists and quotes', () => {
    expect(html('# Title')).toBe('<h3>Title</h3>');
    expect(html('some **bold** and *soft* and `code`')).toBe('<p>some <strong>bold</strong> and <em>soft</em> and <code>code</code></p>');
    expect(html('- one\n- two')).toBe('<ul><li>one</li><li>two</li></ul>');
    expect(html('1. first\n2. second')).toBe('<ol><li>first</li><li>second</li></ol>');
    expect(html('> said')).toBe('<blockquote>said</blockquote>');
    expect(html('```\nx = 1\n```')).toBe('<pre><code>x = 1</code></pre>');
  });
  it('links only to safe places, opening them away from the app', () => {
    expect(html('[site](https://example.com)')).toContain('href="https://example.com"');
    expect(html('[site](https://example.com)')).toContain('rel="noreferrer noopener"');
    expect(html('[bad](javascript:alert(1))')).not.toContain('href');
  });
  it('never treats what someone typed as HTML', () => {
    const out = html('<img src=x onerror=alert(1)> and <script>bad()</script>');
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<script');
    expect(out).toContain('&lt;script&gt;');
  });
  it('copes with text that is nearly Markdown', () => {
    expect(html('2 * 3 * 4 and a_b_c')).toContain('2');
    expect(html('')).toBe('');
    expect(html('#not a heading')).toBe('<p>#not a heading</p>');
  });
});
