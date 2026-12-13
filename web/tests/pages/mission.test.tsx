// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import MissionPage, { activeOutcomes } from '../../src/pages/mission';
import { closeDb } from '../../src/sync/outbox';
import { type Handler, json, settings, stubServer } from '../helpers/ai-fixtures';
import { goals, outcome } from '../helpers/goals-fixtures';

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  closeDb();
});

function serve(options: { mission?: string; vision?: string; goalsBody?: ReturnType<typeof goals>; over?: Record<string, Handler> } = {}) {
  return stubServer({
    'GET /v1/settings': () => json(settings({ mission: options.mission ?? '', vision: options.vision ?? '' })),
    'GET /v1/goals': () => json(options.goalsBody ?? goals()),
    ...options.over,
  });
}

async function open(): Promise<void> {
  render(<MissionPage />);
  await screen.findByRole('heading', { level: 1, name: 'رسالتي ورؤيتي' });
}

describe('the mission page', () => {
  it('renders mission and vision as written', async () => {
    const mission = 'أبني حياة متزنة\n\nوأحفظ وقتي  للأهم';
    const vision = 'بيت هادئ، وعمل له أثر.';
    serve({ mission, vision });
    await open();
    await waitFor(() => expect(document.querySelectorAll('.mpage-text')).toHaveLength(2));
    const texts = [...document.querySelectorAll('.mpage-text')].map((el) => el.textContent);
    expect(texts).toEqual([mission, vision]);
    expect(screen.getByRole('heading', { level: 2, name: 'رسالتي' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'رؤيتي' })).toBeTruthy();
  });

  it('only the vision text carries the reading-width cap', async () => {
    serve({ mission: 'م', vision: 'ر' });
    await open();
    await waitFor(() => expect(document.querySelectorAll('.mpage-text')).toHaveLength(2));
    const [mission, vision] = [...document.querySelectorAll('.mpage-text')];
    expect(mission?.classList.contains('mpage-reading')).toBe(false);
    expect(vision?.classList.contains('mpage-reading')).toBe(true);
  });

  it('a long vision is kept whole, with no cut', async () => {
    const vision = 'ر'.repeat(600);
    serve({ mission: 'م', vision });
    await open();
    await waitFor(() => expect(screen.getByText(vision)).toBeTruthy());
  });

  it('edit button links to /settings?section=profile', async () => {
    serve({ mission: 'م', vision: 'ر' });
    await open();
    const link = screen.getByRole('link', { name: 'تحرير في الإعدادات' });
    expect(link.getAttribute('href')).toBe('/settings?section=profile');
  });

  it('serves-the-vision lists each active top goal once', async () => {
    const body = goals({
      outcomes: [
        outcome('G-00000001'),
        outcome('G-00000002', { status: 'مكتمل' }),
        outcome('G-00000003'),
      ],
    });
    serve({ mission: 'م', vision: 'ر', goalsBody: body });
    await open();
    const section = await screen.findByRole('region', { name: 'ما يخدم الرؤية' });
    await waitFor(() => expect(within(section).queryAllByRole('link').length).toBeGreaterThan(0));
    const links = within(section).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/goals/G-00000001', '/goals/G-00000003']);
    expect(links.map((a) => a.textContent)).toEqual(['الصحة الجسدية', 'تنظيم الوقت']);
  });

  it('empty mission and vision show the empty state with the edit button', async () => {
    serve();
    await open();
    await waitFor(() => expect(screen.getAllByText('لم تُكتب بعد')).toHaveLength(2));
    expect(screen.getByRole('link', { name: 'تحرير في الإعدادات' }).getAttribute('href')).toBe('/settings?section=profile');
  });

  it('settings that cannot be read say so, with a retry, and no blank page', async () => {
    serve({ over: { 'GET /v1/settings': () => json({ detail: 'x' }, 500) } });
    await open();
    expect(await screen.findByText('تعذّرت القراءة الآن.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'تحرير في الإعدادات' })).toBeTruthy();
  });

  it('with no goals the section says so instead of an empty list', async () => {
    serve({ mission: 'م', vision: 'ر', goalsBody: goals({ outcomes: [] }) });
    await open();
    const section = await screen.findByRole('region', { name: 'ما يخدم الرؤية' });
    expect(await within(section).findByText('لا أهداف كبرى جارية بعد.')).toBeTruthy();
    expect(within(section).queryAllByRole('link')).toHaveLength(0);
  });
});

describe('which top goals are still on', () => {
  const on = (status: string): boolean => activeOutcomes([outcome('G-00000001', { status })]).length === 1;

  it('a status that says the goal ended hides it, as a whole word', () => {
    for (const status of ['مكتمل', 'مكتملة', 'منجز', 'منتهي', 'مغلق', 'ملغي', 'متوقف', 'مؤرشف', 'الحالة: مكتمل', 'مكتمل ✓']) {
      expect(on(status), status).toBe(false);
    }
  });

  it('a negated status is not ended: «غير مكتمل» and «لم ينتهِ» still serve the vision', () => {
    for (const status of ['غير مكتمل', 'غير منجز', 'ليس مكتملاً', 'لم يكتمل بعد', 'جارٍ', 'قيد التنفيذ', '']) {
      expect(on(status), status).toBe(true);
    }
  });

  it('«مؤجل» is not ended: a postponed goal still serves the vision', () => {
    expect(on('مؤجل')).toBe(true);
  });

  it('a word that only contains an ending word is not an ending', () => {
    expect(on('إتمام المكتملات القادمة')).toBe(true);
  });

  it('a code that appears twice in the plan is listed once', async () => {
    const body = goals({ outcomes: [outcome('G-00000001'), outcome('G-00000001'), outcome('G-00000003')] });
    serve({ mission: 'م', vision: 'ر', goalsBody: body });
    await open();
    const section = await screen.findByRole('region', { name: 'ما يخدم الرؤية' });
    await waitFor(() => expect(within(section).queryAllByRole('link').length).toBeGreaterThan(0));
    expect(within(section).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/goals/G-00000001', '/goals/G-00000003']);
  });

  it('offline with no saved copy of the settings says so, with a retry and the way to the settings', async () => {
    serve({ over: { 'GET /v1/settings': () => { throw new TypeError('Failed to fetch'); } } });
    await open();
    expect(await screen.findByText('لا نسخة محفوظة بعد')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'تحرير في الإعدادات' })).toBeTruthy();
  });
});
