// @vitest-environment happy-dom
// W15, S4: the privacy policy and the terms, rendered from the Arabic Markdown drafts. They are public
// pages (no session), each with a visible «مسودة» status line, and cover the eight topics of the plan.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';

import { isSignedOutPath } from '../../src/auth/paths';
import { parseMarkdown } from '../../src/legal/markdown';
import PrivacyPage from '../../src/pages/legal/privacy';
import TermsPage from '../../src/pages/legal/terms';
import { setCurrentUser } from '../../src/sync/scope';
import { USER_A } from '../helpers/tokens';

const doc = (name: string): string => readFileSync(resolve(__dirname, `../../src/legal/${name}.ar.md`), 'utf8');

afterEach(() => setCurrentUser(null));

describe('the pages', () => {
  it('the privacy policy shows its title, a visible draft line and the eight topics', () => {
    render(<PrivacyPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'سياسة الخصوصية' })).toBeTruthy();
    const status = screen.getByRole('note');
    expect(status.textContent).toContain('مسودة');
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent ?? '');
    for (const topic of ['من يتحكم', 'ما الذي يُجمع', 'الحد الأدنى للعمر', 'الذكاء الاصطناعي', 'حقوق صاحب الحساب', 'التواصل', 'تسرّب', 'ما لا يُفعل']) {
      expect(headings.some((h) => h.includes(topic)), topic).toBe(true);
    }
  });

  it('the terms show their title and a visible draft line', () => {
    render(<TermsPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'شروط الاستخدام' })).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain('مسودة');
  });

  it('each links to the other and back to sign-in, as plain links', () => {
    render(<PrivacyPage />);
    expect(screen.getByRole('link', { name: 'شروط الاستخدام' }).getAttribute('href')).toBe('/terms');
    expect(screen.getByRole('link', { name: 'الدخول' }).getAttribute('href')).toBe('/login');
  });

  it('a person known on this browser is taken back to the settings, not to the sign-in', () => {
    setCurrentUser(USER_A);
    render(<PrivacyPage />);
    expect(screen.getByRole('link', { name: 'العودة إلى الإعدادات' }).getAttribute('href')).toBe('/settings');
    expect(screen.queryByRole('link', { name: 'الدخول' })).toBeNull();
  });

  it('are reachable without a session', () => {
    expect(isSignedOutPath('/privacy')).toBe(true);
    expect(isSignedOutPath('/terms')).toBe(true);
    expect(isSignedOutPath('/account-deleted')).toBe(true);
    expect(isSignedOutPath('/settings')).toBe(false);
  });
});

describe('the drafts themselves', () => {
  it.each(['privacy', 'terms'])('%s is headed as an unreviewed draft and lists its placeholders', (name) => {
    const text = doc(name);
    expect(text).toContain('مسودة لم تُراجع قانونياً');
    expect(text).toContain('[يحدده المالك]');
    expect(text).toContain('مواضع تنتظر التعبئة');
  });

  it.each(['privacy', 'terms'])('%s names no person: the owner is «المالك», never a first name (D-133)', (name) => {
    // the name is built from code points so that this file does not hold it
    const person = new RegExp(`${String.fromCharCode(0x639, 0x628, 0x62f, 0x627, 0x644, 0x644, 0x647)}|ab${'dul'}l?ah`, 'i');
    expect(doc(name)).not.toMatch(person);
    expect(doc(name)).toContain('المالك');
  });

  it('the privacy draft states the eight topics', () => {
    const text = doc('privacy');
    expect(text).toContain('الجهة المسؤولة عن بيانات الحسابات'); // 1 the controller (a placeholder: no invented name)
    expect(text).toContain('مدة الاحتفاظ'); // 2 collected data and retention
    expect(text).toMatch(/14 يوماً/);
    expect(text).toMatch(/8 أسابيع/);
    expect(text).toContain('[18'); // 3 minimum age, flagged for review
    expect(text).toContain('Anthropic'); // 4 AI transfer outside the region, after consent
    expect(text).toContain('خارج المنطقة');
    expect(text).toContain('تصدير البيانات'); // 5 rights, with where each is in the app
    expect(text).toContain('حذف الحساب');
    expect(text).toContain('سحب الموافقة');
    expect(text).toContain('[قناة التواصل'); // 6 contact (a placeholder)
    expect(text).toContain('الكشف'); // 7 breach: detect, contain, notify
    expect(text).toContain('الاحتواء');
    expect(text).toContain('إبلاغ');
    expect(text).toContain('لا تُباع بيانات الحسابات'); // ... and no ads tracking, no sharing with advertisers
    expect(text).toContain('تتبّع إعلاني'); // 8 no sale, no ad tracking
  });

  it('no draft addresses a person by gender', () => {
    for (const name of ['privacy', 'terms']) {
      expect(doc(name), name).not.toMatch(/\b(مسؤولاً|أنتَ|أنتِ)\b/);
    }
  });

  it('the copies the web serves are the files of docs/legal, byte for byte', () => {
    for (const name of ['privacy', 'terms']) {
      const source = readFileSync(resolve(__dirname, `../../../docs/legal/${name}.ar.md`), 'utf8');
      expect(doc(name), `${name}.ar.md in web/src/legal differs from docs/legal`).toBe(source);
    }
  });
});

describe('the Markdown subset', () => {
  it('reads headings, paragraphs, lists, quotes, bold, code and links', () => {
    const blocks = parseMarkdown('# عنوان\n\n> ملاحظة **مهمة**\n\nنص مع `رمز` و[رابط](/terms)\n\n- أول\n- ثان\n\n## فرعي');
    expect(blocks.map((b) => b.type)).toEqual(['h1', 'quote', 'p', 'ul', 'h2']);
    expect(blocks[1]).toMatchObject({ type: 'quote' });
    expect(JSON.stringify(blocks[1])).toContain('strong');
    expect(JSON.stringify(blocks[2])).toContain('/terms');
    expect(blocks[3]).toMatchObject({ type: 'ul' });
    expect((blocks[3] as { items: unknown[] }).items).toHaveLength(2);
  });

  it('keeps a link only when it stays on this site or goes to https', () => {
    const [block] = parseMarkdown('[x](javascript:alert(1)) و[y](https://example.org) و[z](//evil.example)');
    const text = JSON.stringify(block);
    expect(text).not.toContain('javascript:');
    expect(text).not.toContain('//evil.example');
    expect(text).toContain('https://example.org');
  });
});
