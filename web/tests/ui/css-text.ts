// A small reader of the shipped stylesheet for the tests of V3-03. happy-dom does not run @media or
// @supports and does not resolve calc() or the cascade, so what a rule says at a width is read from the
// text of components.css: the rule is found by its exact selector, inside the at-rule it belongs to.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface CssNode {
  /** The selector, or the at-rule header (`@media (width < 640px)`). */
  head: string;
  body: string;
  /** The rules inside an at-rule. */
  children: CssNode[];
}

const styles = resolve(import.meta.dirname, '..', '..', 'src', 'styles');

export function sheetText(name = 'components.css'): string {
  return readFileSync(join(styles, name), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');
}

function parse(text: string): CssNode[] {
  const nodes: CssNode[] = [];
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf('{', at);
    if (open === -1) break;
    const head = text.slice(at, open).trim();
    let depth = 1;
    let end = open + 1;
    while (end < text.length && depth > 0) {
      if (text[end] === '{') depth += 1;
      else if (text[end] === '}') depth -= 1;
      end += 1;
    }
    const body = text.slice(open + 1, end - 1);
    nodes.push({ head: head.replace(/\s+/g, ' '), body, children: head.startsWith('@') && !head.startsWith('@keyframes') ? parse(body) : [] });
    at = end;
  }
  return nodes;
}

export function parseSheet(name = 'components.css'): CssNode[] {
  return parse(sheetText(name));
}

/** The rules of every at-rule whose header is `header` (e.g. `@media (width < 640px)`), in order: a stylesheet may
 *  open the same query in more than one place. */
export function within(nodes: CssNode[], header: string): CssNode[] {
  const found = nodes.filter((node) => node.head === header);
  if (found.length === 0) throw new Error(`no «${header}» in the stylesheet`);
  return found.flatMap((node) => node.children);
}

/** The declarations of every rule in `nodes` whose selector list is exactly `selector`, merged in order. */
export function decls(nodes: CssNode[], selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  let any = false;
  for (const node of nodes) {
    if (node.head.replace(/\s*,\s*/g, ', ') !== selector.replace(/\s*,\s*/g, ', ')) continue;
    any = true;
    for (const part of node.body.split(';')) {
      const colon = part.indexOf(':');
      if (colon === -1) continue;
      out[part.slice(0, colon).trim()] = part.slice(colon + 1).trim().replace(/\s+/g, ' ');
    }
  }
  if (!any) throw new Error(`no rule «${selector}»`);
  return out;
}
