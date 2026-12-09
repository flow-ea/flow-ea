import { createElement, Fragment, type ReactNode } from 'react';

const SAFE_LINK = /^(https?:|mailto:)/i;

/** Inline styling only, built as React elements, so nothing a user types can ever run as HTML. */
function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(_[^_]+_)|(\[[^\]]+\]\([^)\s]+\))/g;
  let at = 0;
  let n = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const token = m[0];
    const key = `${keyBase}-${n++}`;
    if (token.startsWith('`')) out.push(<code key={key}>{token.slice(1, -1)}</code>);
    else if (token.startsWith('**')) out.push(<strong key={key}>{inline(token.slice(2, -2), key)}</strong>);
    else if (token.startsWith('[')) {
      const split = token.indexOf('](');
      const label = token.slice(1, split);
      const href = token.slice(split + 2, -1);
      out.push(SAFE_LINK.test(href) ? <a key={key} href={href} target="_blank" rel="noreferrer noopener">{label}</a> : label);
    } else out.push(<em key={key}>{inline(token.slice(1, -1), key)}</em>);
    at = m.index + token.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/** Renders the Markdown people use in descriptions: headings, emphasis, code, links, lists and quotes. */
export function renderMarkdown(source: string): ReactNode {
  const lines = source.replaceAll('\r\n', '\n').split('\n');
  const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!;
    const key = `b${i}`;
    if (line.trim() === '') { i++; continue; }
    if (line.startsWith('```')) {
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i]!.startsWith('```'); i++) body.push(lines[i]!);
      i++;
      blocks.push(<pre key={key}><code>{body.join('\n')}</code></pre>);
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(createElement(`h${heading[1]!.length + 2}`, { key }, inline(heading[2]!, key)));
      i++;
      continue;
    }
    if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
      const ordered = /^\d+\./.test(line);
      const items: ReactNode[] = [];
      const itemPattern = ordered ? /^\d+\.\s+(.*)$/ : /^[-*]\s+(.*)$/;
      for (; i < lines.length; i++) {
        const m = itemPattern.exec(lines[i]!);
        if (!m) break;
        items.push(<li key={i}>{inline(m[1]!, `i${i}`)}</li>);
      }
      blocks.push(createElement(ordered ? 'ol' : 'ul', { key }, items));
      continue;
    }
    if (line.startsWith('> ')) {
      const quoted: string[] = [];
      for (; i < lines.length && lines[i]!.startsWith('> '); i++) quoted.push(lines[i]!.slice(2));
      blocks.push(<blockquote key={key}>{inline(quoted.join(' '), key)}</blockquote>);
      continue;
    }
    const paragraph: string[] = [];
    for (; i < lines.length && lines[i]!.trim() !== '' && !/^(#{1,4}\s|[-*]\s|\d+\.\s|> |```)/.test(lines[i]!); i++) paragraph.push(lines[i]!);
    if (paragraph.length === 0) { paragraph.push(line); i++; }
    blocks.push(<p key={key}>{inline(paragraph.join(' '), key)}</p>);
  }
  return <Fragment>{blocks}</Fragment>;
}
