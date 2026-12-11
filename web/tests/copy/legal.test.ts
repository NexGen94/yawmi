import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { problem, src } from './words';

// The legal drafts are text a person reads, so the copy scan covers them like any page (review round 1
// of W15 found masculine second-person forms in them that the scan of the TypeScript files could not
// see). Sentences are impersonal («تُحذف عند حذف الحساب», «لصاحب الحساب»), never addressed to a reader.

const dir = join(src, 'legal');
const files = readdirSync(dir).filter((name) => name.endsWith('.md'));

/** One line of Markdown as a person reads it: no markup, no placeholder brackets. */
function plain(line: string): string {
  return line
    .replace(/^\s*(?:#{1,6}|>|-|\d+\.)\s*/, '')
    .replace(/\*\*|`/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .trim();
}

// Second-person verb forms and attached pronouns the scan of words.ts has no entry for (it was written
// for the app's nouns): the verbs the drafts used, and the nouns they hung a «ـك» on.
const SECOND_PERSON = new RegExp(
  String.raw`(^|[\s«(])(?:و|ف|ل|ب)?(?:تحذف|تحذفين|حذفت|اخترت|اخترتِ|فعّلت|فعّلتها|فعلتها|شئت|شئتِ|تشاء|تشائين|تريد|تريدين|تطلب|تطلبين|حسابك|بريدك|حقوقك|ملاحظاتك|بياناتك|لك|لكِ|يمكنك|يمكنكِ|أنت|أنتِ|موافقتك|تجد|تجدها|تجده|تجدون|وجدت)(?=[\s»).,:؟؛،]|$)`,
);

describe('the legal drafts under the copy scan', () => {
  it('reads both documents, and a non-trivial number of lines', () => {
    expect(files.sort()).toEqual(['privacy.ar.md', 'terms.ar.md']);
    for (const name of files) {
      const lines = readFileSync(join(dir, name), 'utf8').split('\n').map(plain).filter(Boolean);
      expect(lines.length, name).toBeGreaterThan(15);
    }
  });

  it.each(files)('%s has no imperative, no second person, no gendered third person, no judgement', (name) => {
    const found: string[] = [];
    for (const raw of readFileSync(join(dir, name), 'utf8').split('\n')) {
      const text = plain(raw);
      if (text === '') continue;
      // every clause: the scan matches at the start of a string and after a space, so words inside a line count
      const why = problem(text, `legal/${name}`);
      if (why !== null) found.push(`${why}: ${text.slice(0, 60)}`);
      const hit = SECOND_PERSON.exec(text);
      if (hit !== null) found.push(`second person «${hit[0].trim()}»: ${text.slice(0, 60)}`);
    }
    expect(found).toEqual([]);
  });

  it('the scan catches what it is for', () => {
    for (const planted of ['وتُحذف حين تحذف الحساب', 'لك أن تحذف حسابك متى شئت', 'إن فعّلتها', 'يمكنك تصديرها', 'بياناتك لك', 'حقوق وأين تجدها']) {
      expect(SECOND_PERSON.test(planted) || problem(planted, 'x') !== null, planted).toBe(true);
    }
  });
});

describe('the AI section of the privacy text names the providers as they run (D-134)', () => {
  const text = readFileSync(join(dir, 'privacy.ar.md'), 'utf8');
  const section = text.slice(text.indexOf('## 4.'), text.indexOf('## 5.'));

  it('names Groq for accounts in general, and Anthropic for the product owner account only', () => {
    expect(section).toContain('(Groq)');
    expect(section).toMatch(/حساب مالك المنتج[^.]*Anthropic/);
    expect(section).not.toContain('(Anthropic)، وخوادمه'); // no longer the provider of every account
  });

  it('keeps the legal-review marker', () => {
    expect(section).toContain('`[تُراجع الأساس القانوني للنقل خارج المنطقة]`');
  });
});
