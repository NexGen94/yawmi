// The few Markdown forms the legal drafts use, read into plain data the page draws with JSX (never
// as HTML): headings (#, ##), paragraphs, bullet lists (-), a quote (>), and inside a line **bold**,
// `code` and [text](link). Nothing else is interpreted, and a link is kept only when it stays on this
// site (one leading slash) or goes to https: anything else (javascript:, //host) is shown as its text.

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; text: string; href: string };

export type Block =
  | { type: 'h1' | 'h2' | 'p' | 'quote'; inlines: Inline[] }
  | { type: 'ul'; items: Inline[][] };

const INLINE = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;

function safeHref(href: string): string | null {
  if (/^\/(?![/\\])/.test(href)) return href;
  if (/^https:\/\/[^\s/]+/.test(href)) return href;
  return null;
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const at = match.index ?? 0;
    if (at > last) out.push({ type: 'text', text: text.slice(last, at) });
    const [, strong, code, label, href] = match;
    if (strong !== undefined) out.push({ type: 'strong', text: strong });
    else if (code !== undefined) out.push({ type: 'code', text: code });
    else if (label !== undefined && href !== undefined) {
      const safe = safeHref(href);
      out.push(safe === null ? { type: 'text', text: label } : { type: 'link', text: label, href: safe });
    }
    last = at + match[0].length;
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
  return out;
}

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: Inline[][] | null = null;
  const flush = (): void => {
    if (paragraph.length > 0) blocks.push({ type: 'p', inlines: parseInline(paragraph.join(' ')) });
    paragraph = [];
    if (list !== null) blocks.push({ type: 'ul', items: list });
    list = null;
  };
  for (const raw of source.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    if (line === '') {
      flush();
    } else if (line.startsWith('## ')) {
      flush();
      blocks.push({ type: 'h2', inlines: parseInline(line.slice(3)) });
    } else if (line.startsWith('# ')) {
      flush();
      blocks.push({ type: 'h1', inlines: parseInline(line.slice(2)) });
    } else if (line.startsWith('> ')) {
      flush();
      blocks.push({ type: 'quote', inlines: parseInline(line.slice(2)) });
    } else if (line.startsWith('- ')) {
      if (paragraph.length > 0) flush();
      (list ??= []).push(parseInline(line.slice(2)));
    } else {
      if (list !== null) flush();
      paragraph.push(line);
    }
  }
  flush();
  return blocks;
}
