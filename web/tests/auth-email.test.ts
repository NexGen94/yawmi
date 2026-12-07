// W17: the Arabic sign-in emails (deploy/auth/templates), pasted into the Supabase dashboard by the owner.
// Properties, not remembered strings: the one variable they may carry is the confirmation URL (the
// callback of web/src/auth/client.ts accepts the PKCE `?code=` return and refuses a token hash), no
// script, no remote image, no other link, and copy that passes the app's own scan.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { problem } from './copy/words';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const authDir = join(repoRoot, 'deploy', 'auth');
const templatesDir = join(authDir, 'templates');
const CONFIRMATION = '{{ .ConfirmationURL }}';

const files = readdirSync(templatesDir).filter((name) => name.endsWith('.html')).sort();
const config = readFileSync(join(authDir, 'supabase-auth.toml'), 'utf8');

/** The visible sentences of a template: the text of its elements, one per sentence, Arabic only. */
function sentences(html: string): string[] {
  const text = html
    .replace(/<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<title>[\s\S]*?<\/title>/gi, '\n')
    .replace(/<[^>]+>/g, '\n')
    .replace(/\{\{[^}]*\}\}/g, '\n');
  return text
    .split('\n')
    .flatMap((line) => line.split(/(?<=[.؟!])\s+/))
    .map((s) => s.trim())
    .filter((s) => /[؀-ۿ]/.test(s));
}

const BANNED = ['فوراً', 'سارع', 'آخر فرصة', 'عزيزي', 'عزيزتي'];

describe('the email templates of deploy/auth/templates', () => {
  it('exist: the magic link and the new-user confirmation at least', () => {
    expect(files).toEqual(expect.arrayContaining(['magic_link.html', 'confirmation.html']));
  });

  describe.each(files)('%s', (name) => {
    const html = readFileSync(join(templatesDir, name), 'utf8');

    it('is an HTML5 document, Arabic and right to left', () => {
      expect(html).toMatch(/^<!doctype html>/i);
      expect(html).toContain('<html lang="ar" dir="rtl">');
      expect(html).toContain('<meta charset="utf-8">');
    });

    it('carries the confirmation URL and no other variable (no token hash, no code to type)', () => {
      expect(html).toContain(CONFIRMATION);
      const variables = [...html.matchAll(/\{\{[^}]*\}\}/g)].map((m) => m[0]);
      expect(new Set(variables)).toEqual(new Set([CONFIRMATION]));
      expect(html).not.toMatch(/\.Token\b|\.TokenHash\b|token_hash/);
    });

    it('has one button and the same link as plain text, and no other link', () => {
      const hrefs = [...html.matchAll(/\bhref\s*=\s*"([^"]*)"/gi)].map((m) => m[1]);
      expect(hrefs).toEqual([CONFIRMATION, CONFIRMATION]);
      expect(html).not.toMatch(/\bhref\s*=\s*'/i);
      expect(html).toMatch(/>\{\{ \.ConfirmationURL \}\}<\/a>/);
    });

    it('loads nothing: no script, no source attribute, no image, no stylesheet, no http link', () => {
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/\bsrc\s*=/i);
      expect(html).not.toMatch(/<img|<link|<iframe|<form|@import|url\(/i);
      expect(html).not.toMatch(/(?:href|src)\s*=\s*"http:\/\//i);
      expect(html).not.toMatch(/https?:\/\//i);
    });

    it('lays out with tables and inline styles only, with logical alignment', () => {
      expect(html).toMatch(/<table role="presentation"/);
      expect(html).not.toMatch(/<style/i);
      // no physical side anywhere: the layout starts where the language starts
      expect(html).not.toMatch(/\b(left|right)\b/i);
    });

    it('names the product, says what the link does and that it lives one hour, and that it may be ignored', () => {
      const text = sentences(html).join(' ');
      expect(text).toContain('يومي');
      expect(text).toContain('ساعة واحدة');
      expect(text).toContain('مرة واحدة');
      expect(text).toContain('تجاهل');
    });

    it('passes the copy scan of the app, and says nothing gendered, urgent or blaming', () => {
      const found = sentences(html);
      expect(found.length).toBeGreaterThan(4);
      for (const sentence of found) {
        expect(problem(sentence, 'deploy/auth'), sentence).toBeNull();
        for (const word of BANNED) expect(sentence, word).not.toContain(word);
      }
    });

    it('uses Western digits, and has LF line endings', () => {
      expect(html).not.toMatch(/[٠-٩]/);
      expect(html).not.toContain('\r');
    });
  });
});

describe('the reference config and the templates agree', () => {
  const referenced = [...config.matchAll(/^content_path\s*=\s*"\.\/templates\/([^"]+)"/gm)].map((m) => m[1] as string).sort();

  it('references every template file, and every referenced file exists', () => {
    expect(referenced).toEqual(files);
  });

  it('gives each template an Arabic subject that names the product', () => {
    const subjects = [...config.matchAll(/^subject\s*=\s*"([^"]+)"/gm)].map((m) => m[1] as string);
    expect(subjects).toHaveLength(files.length);
    for (const subject of subjects) {
      expect(subject).toMatch(/[؀-ۿ]/);
      expect(subject).toContain('يومي');
    }
  });

  it('has LF line endings', () => {
    expect(config).not.toContain('\r');
  });
});
