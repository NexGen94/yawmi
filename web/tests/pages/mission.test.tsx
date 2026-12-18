// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { scopeTicket, writeCache } from '../../src/data/cache';
import MissionPage, { activeOutcomes } from '../../src/pages/mission';
import { settingsQueryKey } from '../../src/settings/data';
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

/** The links to the goals in «ما يخدم الرؤية» (its head also links to all the goals). */
const goalLinks = (section: HTMLElement): HTMLAnchorElement[] => [...section.querySelectorAll<HTMLAnchorElement>('a.mpage-goal')];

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
    expect(link.getAttribute('href')).toBe('/settings?section=profile&field=mission');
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
    await waitFor(() => expect(goalLinks(section).length).toBeGreaterThan(0));
    const links = goalLinks(section);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/goals/G-00000001', '/goals/G-00000003']);
    expect(links.map((a) => a.textContent)).toEqual(['الصحة الجسدية', 'تنظيم الوقت']);
  });

  it('empty mission and vision show the one empty state, with a primary way to write them (V3-07)', async () => {
    serve();
    await open();
    expect(await screen.findByText('لم تُكتب الرسالة أو الرؤية بعد — جملتان واضحتان تكفيان')).toBeTruthy();
    const write = screen.getByRole('link', { name: 'كتابة الرسالة والرؤية' });
    expect(write.getAttribute('href')).toBe('/settings?section=profile&field=mission');
    expect(write.classList.contains('btn-primary')).toBe(true);
    expect(screen.getByText('نص شخصي يُكتب كما هو، ولا يعدّله الذكاء ولا يقترحه.')).toBeTruthy();
    expect(screen.queryByText('لم تُكتب بعد')).toBeNull();
    expect(screen.getByRole('link', { name: 'تحرير في الإعدادات' }).getAttribute('href')).toBe('/settings?section=profile&field=mission');
  });

  it('one of the two left empty says so in its own place only', async () => {
    serve({ mission: 'م' });
    await open();
    expect(await screen.findByText('لم تُكتب بعد')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'كتابة الرسالة والرؤية' })).toBeNull();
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
    expect(goalLinks(section)).toHaveLength(0);
  });
});

describe('the mission page, v3 layout (V3-07)', () => {
  it('the head says the words are kept as written, with the edit link beside the title', async () => {
    serve({ mission: 'م', vision: 'ر' });
    await open();
    const head = document.querySelector('.mission-head');
    expect(head).not.toBeNull();
    expect(within(head as HTMLElement).getByText('بكلماتي كما كُتبت، بلا تعديل ولا اقتراح')).toBeTruthy();
    expect(within(head as HTMLElement).getByRole('link', { name: 'تحرير في الإعدادات' })).toBeTruthy();
  });

  it('the mission line is set apart from the vision: its own class, and both follow the direction of their text', async () => {
    serve({ mission: 'م', vision: 'ر' });
    await open();
    await waitFor(() => expect(document.querySelectorAll('.mpage-text')).toHaveLength(2));
    const [mission, vision] = [...document.querySelectorAll('.mpage-text')];
    expect(mission?.classList.contains('mpage-mission')).toBe(true);
    expect(vision?.classList.contains('mpage-mission')).toBe(false);
    expect(mission?.getAttribute('dir')).toBe('auto');
    expect(vision?.getAttribute('dir')).toBe('auto');
    // a hairline between the two
    expect(document.querySelector('.mpage-card hr.mpage-hair')).not.toBeNull();
  });

  it('serves-the-vision is a grid of columns, one per category of the goals, each goal once', async () => {
    const body = goals({
      outcomes: [
        outcome('G-00000001', { track: 'الصحة' }),
        outcome('G-00000002', { track: 'العمل' }),
        outcome('G-00000003', { track: 'الصحة' }),
        outcome('G-00000004', { track: '' }),
      ],
    });
    serve({ mission: 'م', vision: 'ر', goalsBody: body });
    await open();
    const section = await screen.findByRole('region', { name: 'ما يخدم الرؤية' });
    await waitFor(() => expect(section.querySelectorAll('.mpage-domain')).toHaveLength(3));
    const columns = [...section.querySelectorAll('.mpage-domain')];
    expect(section.querySelector('.mpage-domains')).not.toBeNull();
    expect(columns.map((c) => c.querySelector('h3')?.textContent)).toEqual(['الصحة', 'العمل', 'بلا فئة']);
    expect([...(columns[0]?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'))).toEqual(['/goals/G-00000001', '/goals/G-00000003']);
    expect(within(section).getByRole('link', { name: 'كل الأهداف' }).getAttribute('href')).toBe('/goals');
  });

  it('groups by the domain a big goal was given (a goal made here keeps the track «مخصص»), else by its track', async () => {
    const body = goals({
      outcomes: [
        outcome('G-0a0a0a0a', { track: 'مخصص', domain: 'health' }),
        outcome('G-00000002', { track: 'العمل', domain: null }),
        outcome('G-0b0b0b0b', { track: 'مخصص', domain: null }),
        outcome('G-00000003', { track: 'الصحة' }),
      ],
    });
    serve({ mission: 'م', vision: 'ر', goalsBody: body });
    await open();
    const section = await screen.findByRole('region', { name: 'ما يخدم الرؤية' });
    await waitFor(() => expect(section.querySelectorAll('.mpage-domain').length).toBeGreaterThan(0));
    const columns = [...section.querySelectorAll('.mpage-domain')];
    // «الصحة» from the domain and «الصحة» from a track are one column; «مخصص» alone is no category
    expect(columns.map((c) => c.querySelector('h3')?.textContent)).toEqual(['الصحة', 'العمل', 'بلا فئة']);
    expect(goalLinks(columns[0] as HTMLElement).map((a) => a.getAttribute('href'))).toEqual(['/goals/G-0a0a0a0a', '/goals/G-00000003']);
  });

  it('each goal shows its progress, the habits that support it and one open task of it', async () => {
    const body = goals({
      outcomes: [
        outcome('G-00000001', {
          track: 'الصحة',
          completion: 0.5,
          aggregate: { children: [], children_counted: 0, children_total: 0, completion: 0.4, measured: 0, unmeasured: 0, weighted: false },
          habits: [{ code: 'walk', title_ar: 'المشي', adherence: 0.8, total_done: 3 }],
        }),
      ],
    });
    serve({
      mission: 'م',
      vision: 'ر',
      goalsBody: body,
      over: {
        'GET /v1/tasks': () =>
          json({
            items: [
              { id: '00000000-0000-7000-8000-000000000001', goal_ref: 'G-00000001', title: 'حجز الفحص', due_day: null, done_at: null, position: 1, archived: false, note: null },
            ],
          }),
      },
    });
    await open();
    const section = await screen.findByRole('region', { name: 'ما يخدم الرؤية' });
    const row = await waitFor(() => {
      const found = section.querySelector<HTMLElement>('.mpage-goal-row');
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(within(row).getByRole('img', { name: /40/ })).toBeTruthy();
    expect(row.textContent).toContain('40%');
    expect(row.textContent).toContain('المشي');
    await waitFor(() => expect(row.textContent).toContain('حجز الفحص'));
  });

  it('with no categories at all the goals are a grid of cards, not one narrow column', async () => {
    const body = goals({ outcomes: [outcome('G-00000001', { track: '' }), outcome('G-00000003', { track: ' ' })] });
    serve({ mission: 'م', vision: 'ر', goalsBody: body });
    await open();
    const section = await screen.findByRole('region', { name: 'ما يخدم الرؤية' });
    await waitFor(() => expect(section.querySelector('.mpage-goal-grid')).not.toBeNull());
    expect(section.querySelectorAll('.mpage-domain')).toHaveLength(0);
    expect(goalLinks(section).map((a) => a.getAttribute('href'))).toEqual(['/goals/G-00000001', '/goals/G-00000003']);
  });

  it('while loading: two lines for the mission, a paragraph for the vision and four columns', async () => {
    stubServer({
      'GET /v1/settings': () => new Promise<Response>(() => undefined),
      'GET /v1/goals': () => new Promise<Response>(() => undefined),
    });
    await open();
    expect(document.querySelectorAll('.mpage-card .skeleton').length).toBeGreaterThanOrEqual(3);
    expect(document.querySelectorAll('.mpage-domains-skeleton > *')).toHaveLength(4);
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
    await waitFor(() => expect(goalLinks(section).length).toBeGreaterThan(0));
    expect(goalLinks(section).map((a) => a.getAttribute('href'))).toEqual(['/goals/G-00000001', '/goals/G-00000003']);
  });

  it('a saved copy with both texts empty, read offline, still says it is the last saved copy', async () => {
    await writeCache(settingsQueryKey, settings({ mission: '', vision: '' }), scopeTicket());
    serve({ over: { 'GET /v1/settings': () => { throw new TypeError('Failed to fetch'); } } });
    await open();
    expect(await screen.findByText(/لم تُكتب الرسالة أو الرؤية بعد/)).toBeTruthy();
    expect(screen.getAllByText('تعذّر التحديث الآن؛ هذه آخر نسخة محفوظة.').length).toBeGreaterThan(0);
  });

  it('offline with no saved copy of the settings says so, with a retry and the way to the settings', async () => {
    serve({ over: { 'GET /v1/settings': () => { throw new TypeError('Failed to fetch'); } } });
    await open();
    expect(await screen.findByText('لا نسخة محفوظة بعد')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'تحرير في الإعدادات' })).toBeTruthy();
  });
});
