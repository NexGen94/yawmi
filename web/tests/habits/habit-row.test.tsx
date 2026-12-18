// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { HabitRow } from '../../src/habits/HabitRow';
import type { HabitTodayItem } from '../../src/habits/useHabitsToday';
import type { PeriodProgress } from '../../src/domain/types';
import { habit } from '../helpers/today-fixtures';

const progress = (over: Partial<PeriodProgress> = {}): PeriodProgress => ({
  done: 1,
  target: 1,
  completion: 1,
  reached: true,
  expected: 1,
  onTrack: true,
  needPerDay: 0,
  ...over,
});

function abstainItem(status: HabitTodayItem['statusToday'], over: Partial<PeriodProgress> = {}): HabitTodayItem {
  return {
    habit: habit('no_sugar', 'ترك السكر', { polarity: 'abstain' }),
    progress: progress(over),
    statusToday: status,
    valueToday: null,
    group: 'free',
    state: 'active',
    dueToday: true,
  };
}

function renderRow(item: HabitTodayItem) {
  const handlers = { onTick: vi.fn(), onAdd: vi.fn(), onUntick: vi.fn(), onSkip: vi.fn() };
  render(
    <ul>
      <HabitRow item={item} {...handlers} />
    </ul>,
  );
  return handlers;
}

describe('HabitRow: an abstain habit', () => {
  it('has no check mark and no pressed state: its marker is not a done button', () => {
    renderRow(abstainItem(null));
    expect(document.querySelector('.check-mark')).toBeNull();
    expect(document.querySelector('[aria-pressed]')).toBeNull();
    expect(document.querySelector('.habit-abstain-mark')?.tagName).toBe('SPAN');
  });

  // V3-13 review of PR 220: the home card clamps the title to two lines; an abstain row draws its own label (no
  // CheckRow), so its whole title is on that label too
  it('keeps its whole title on its label, as a check row does', () => {
    renderRow(abstainItem(null));
    expect(document.querySelector('.habit-abstain-body .check-label')?.getAttribute('title')).toBe('ترك السكر');
  });

  it('says «نظيف اليوم» when nothing is logged and the day is kept', () => {
    renderRow(abstainItem(null));
    expect(screen.getByText('نظيف اليوم')).toBeTruthy();
  });

  it('one tap on «تسجيل انزلاق» calls onTick once', () => {
    const { onTick } = renderRow(abstainItem(null));
    fireEvent.click(screen.getByRole('button', { name: /^تسجيل انزلاق/ }));
    expect(onTick).toHaveBeenCalledTimes(1);
  });

  it('says «انزلاق مسجَّل اليوم» for a slip, and offers no second slip', () => {
    renderRow(abstainItem('done', { done: 0, reached: false }));
    expect(screen.getByText('انزلاق مسجَّل اليوم')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^تسجيل انزلاق/ })).toBeNull();
  });

  it('a skipped day is not «نظيف اليوم» and not a slip either', () => {
    renderRow(abstainItem('skip', { done: 0, reached: false }));
    expect(screen.queryByText('نظيف اليوم')).toBeNull();
    expect(screen.queryByText('انزلاق مسجَّل اليوم')).toBeNull();
    expect(screen.getByText('متخطّاة اليوم')).toBeTruthy();
  });

  it('a vacation day is neither', () => {
    renderRow(abstainItem('vacation', { done: 0, reached: false }));
    expect(screen.queryByText('نظيف اليوم')).toBeNull();
    expect(screen.queryByText('انزلاق مسجَّل اليوم')).toBeNull();
    expect(screen.getByText('يوم راحة اليوم')).toBeTruthy();
    expect(screen.queryByText(/إجازة/)).toBeNull();
  });

  it('an unscheduled day with nothing logged is not «نظيف اليوم» (reached is false)', () => {
    renderRow(abstainItem(null, { done: 0, reached: false }));
    expect(screen.queryByText('نظيف اليوم')).toBeNull();
    expect(screen.queryByText('انزلاق مسجَّل اليوم')).toBeNull();
  });

  it('never shows a need per day', () => {
    renderRow(abstainItem(null, { done: 0, reached: false, needPerDay: 0.5 }));
    expect(screen.queryByText(/المطلوب يومياً/)).toBeNull();
  });
});

describe('HabitRow: a build habit', () => {
  const build = (over: Partial<HabitTodayItem> = {}): HabitTodayItem => ({
    habit: habit('read', 'القراءة', { kind: 'duration', unit: 'min', target_per_period: 20 }),
    progress: progress({ done: 5, target: 20, reached: false, completion: 0.25, needPerDay: 15 }),
    statusToday: 'done',
    valueToday: 5,
    group: 'free',
    state: 'active',
    dueToday: true,
    ...over,
  });

  it('«+5» calls onAdd with the step, never with a total computed from the render', () => {
    const { onAdd } = renderRow(build());
    fireEvent.click(screen.getByRole('button', { name: /^\+5/ }));
    expect(onAdd).toHaveBeenCalledWith(5);
  });

  it('a tap on a row that is already done calls onUntick, not onTick', () => {
    const done = build({ progress: progress({ done: 20, target: 20 }), valueToday: 20 });
    const { onTick, onUntick } = renderRow(done);
    fireEvent.click(screen.getByRole('button', { pressed: true }));
    expect(onUntick).toHaveBeenCalledTimes(1);
    expect(onTick).not.toHaveBeenCalled();
  });

  it('describes a done row as unsent or sent, so the tap says what it will do', () => {
    const done = build({ progress: progress({ done: 20, target: 20 }), valueToday: 20, unsent: true });
    renderRow(done);
    const button = screen.getByRole('button', { pressed: true });
    const text = (button.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    expect(text).toContain('لم يُرسل بعد');
  });

  it('a yes/no habit has no «+» button', () => {
    renderRow({ ...build(), habit: habit('walk', 'المشي'), progress: progress({ done: 0, reached: false }) });
    expect(screen.queryByRole('button', { name: /^\+/ })).toBeNull();
  });
});

describe('HabitRow: the identity sentence', () => {
  const withIdentity = (over: Partial<HabitTodayItem['habit']> = {}): HabitTodayItem => ({
    habit: habit('read', 'القراءة', { identity_text: 'أنا شخص يقرأ كل يوم', ...over }),
    progress: progress({ done: 0, reached: false, completion: 0 }),
    statusToday: null,
    valueToday: null,
    group: 'free',
    state: 'active',
    dueToday: true,
  });

  it('shows under the title of a build habit when it exists', () => {
    renderRow(withIdentity());
    expect(screen.getByText('أنا شخص يقرأ كل يوم')).toBeTruthy();
    const button = screen.getByRole('button', { pressed: false });
    expect(button.textContent).toContain('أنا شخص يقرأ كل يوم');
  });

  it('shows under the title of an abstain habit too', () => {
    renderRow(withIdentity({ polarity: 'abstain' }));
    expect(screen.getByText('أنا شخص يقرأ كل يوم')).toBeTruthy();
  });

  it('draws nothing when there is none', () => {
    renderRow(withIdentity({ identity_text: null }));
    expect(document.querySelector('.habit-identity')).toBeNull();
  });
});

describe('HabitRow: a habit that is not live today', () => {
  const staticItem = (state: HabitTodayItem['state'], over: Partial<HabitTodayItem['habit']> = {}, dueToday = false): HabitTodayItem => ({
    habit: habit('challenge', 'تحدٍّ', over),
    progress: progress({ done: 0, reached: false, completion: 0 }),
    statusToday: null,
    valueToday: null,
    group: 'free',
    state,
    dueToday,
  });

  it('an ended habit says «انتهت مدتها» and offers no tick, no skip', () => {
    renderRow(staticItem('ended', { end_day: '2026-10-30' }));
    expect(screen.getByText('انتهت مدتها')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('an upcoming habit says when it starts', () => {
    renderRow(staticItem('upcoming', { start_day: '2026-11-15' }));
    // a badge (design 9.1), with the date through fmt.day (the digits setting applies)
    expect(document.querySelector('.badge')?.textContent).toBe('تبدأ في الأحد، 15 نوفمبر 2026');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('an archived habit says «مؤرشفة»', () => {
    renderRow(staticItem('archived', { active: false }));
    expect(screen.getByText('مؤرشفة')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('a live habit that is not scheduled today says so and logs nothing', () => {
    renderRow(staticItem('active', { schedule_kind: 'weekdays', weekday_mask: 64 }));
    expect(screen.getByText('غير مجدولة اليوم')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('never shows the raw outcome code (V3-08: the goal is named by its title, through `why`)', () => {
    renderRow(staticItem('ended', { outcome: 'G-00000004' }));
    expect(screen.queryByText('G-00000004')).toBeNull();
    expect(document.body.textContent).not.toMatch(/G-[0-9a-f]{8}/);
  });
});

describe('HabitRow: the state words of the habits page (showState)', () => {
  const live = (state: HabitTodayItem['state']): HabitTodayItem => ({
    habit: habit('read', 'القراءة'),
    progress: progress({ done: 1, reached: state === 'done' }),
    statusToday: state === 'done' ? 'done' : null,
    valueToday: null,
    group: 'free',
    state,
    dueToday: true,
  });
  const renderShown = (item: HabitTodayItem) =>
    render(
      <ul>
        <HabitRow item={item} showState onTick={vi.fn()} onAdd={vi.fn()} onUntick={vi.fn()} onSkip={vi.fn()} />
      </ul>,
    );

  it('a habit that reached its period says «تحقق هدف الفترة»', () => {
    renderShown(live('done'));
    expect(screen.getByText(/تحقق هدف الفترة/)).toBeTruthy();
  });

  it('a late daily habit carries the badge «قيد الاستحقاق»', () => {
    renderShown(live('late'));
    expect(screen.getByText('قيد الاستحقاق')).toBeTruthy();
    expect(screen.queryByText('متأخرة')).toBeNull();
  });

  it('a weekly or monthly habit behind its pace says «خلف الوتيرة», never «متأخرة»', () => {
    const weekly = { ...live('late'), habit: habit('w', 'أسبوعية', { period: 'week', target_per_period: 3 }) };
    const { unmount } = renderShown(weekly);
    expect(screen.getByText('خلف الوتيرة')).toBeTruthy();
    expect(screen.queryByText('متأخرة')).toBeNull();
    unmount();
    renderShown({ ...weekly, habit: habit('m', 'شهرية', { period: 'month', target_per_period: 3 }) });
    expect(screen.getByText('خلف الوتيرة')).toBeTruthy();
  });

  it('the home list says neither (no showState)', () => {
    renderRow(live('done'));
    expect(screen.queryByText(/تحقق هدف الفترة/)).toBeNull();
    renderRow(live('late'));
    expect(screen.queryByText('متأخرة')).toBeNull();
  });
});

describe('the notice leaves room at the end of the page', () => {
  it('a page with a toast pads its block end so the last card is never covered', () => {
    const layout = readFileSync(resolve(import.meta.dirname, '../../src/styles/layout.css'), 'utf8');
    expect(layout).toMatch(/\.page:has\(\.toast\)\s*\{[^}]*padding-block-end:/);
  });
});

// R-handover B-1: a free habit could not be reached from «/» or «/habits» once its page was left.
describe('HabitRow: a link to the page of the habit', () => {
  const kinds: [string, HabitTodayItem][] = [
    ['a build habit', { ...abstainItem(null), habit: habit('u_read', 'القراءة', { kind: 'duration', unit: 'min', target_per_period: 20 }) }],
    ['an abstain habit', abstainItem(null)],
    [
      'a habit that is not live today',
      { ...abstainItem(null), habit: habit('u_old', 'قديمة', { active: false }), state: 'archived', dueToday: false },
    ],
  ];

  it.each(kinds)('%s has a link «التفاصيل» named with its title, to /habits/:code', (_, item) => {
    renderRow(item);
    const link = screen.getByRole('link', { name: `التفاصيل: ${item.habit.title_ar}` });
    expect(link.getAttribute('href')).toBe(`/habits/${encodeURIComponent(item.habit.code)}`);
    expect(link.textContent).toBe('التفاصيل');
    // WCAG 2.5.3 (label in name, axe label-content-name-mismatch): the name starts with the words on screen
    expect(link.getAttribute('aria-label')?.startsWith(link.textContent ?? '')).toBe(true);
    expect(link.classList.contains('habit-act')).toBe(true);
  });

  it('leaves the check mark, its name and its pressed state as they were', () => {
    const item: HabitTodayItem = { ...abstainItem(null), habit: habit('read', 'القراءة'), progress: progress({ done: 0, reached: false }) };
    const handlers = renderRow(item);
    const check = screen.getByRole('button', { pressed: false });
    expect(check.textContent).toContain('القراءة');
    fireEvent.click(check);
    expect(handlers.onTick).toHaveBeenCalledTimes(1);
    expect(check.closest('a')).toBeNull();
    expect(screen.getByRole('link').contains(check)).toBe(false);
  });

  it('a code with signs in it is escaped in the link', () => {
    renderRow({ ...abstainItem(null), habit: habit('u_a/b', 'رمز') });
    expect(screen.getByRole('link', { name: 'التفاصيل: رمز' }).getAttribute('href')).toBe('/habits/u_a%2Fb');
  });

  it('the link is a 44px target: .habit-act has the hit size on both axes', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../../src/habits/habit-row.css'), 'utf8');
    const rule = /\.habit-act\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/min-block-size:\s*var\(--hit\)/);
    expect(rule).toMatch(/min-inline-size:\s*var\(--hit\)/);
    expect(css).toMatch(/a\.habit-act\s*\{[^}]*display:\s*inline-flex/);
  });
});

// W10 (م1، م5، م7): the board turns on a strength line and a why-line through opt-in props; home does not.
describe('HabitRow: the strength line, the why-line and the rest day', () => {
  const base = (over: Partial<HabitTodayItem> = {}, habitOver: Partial<HabitTodayItem['habit']> = {}): HabitTodayItem => ({
    habit: habit('read', 'القراءة', habitOver),
    progress: progress({ done: 0, reached: false, completion: 0 }),
    statusToday: null,
    valueToday: null,
    group: 'free',
    state: 'active',
    dueToday: true,
    ...over,
  });
  const show = (item: HabitTodayItem, extra: { strength?: number | null; why?: string | null } = {}) =>
    render(
      <ul>
        <HabitRow item={item} showState onTick={vi.fn()} onAdd={vi.fn()} onUntick={vi.fn()} onSkip={vi.fn()} {...extra} />
      </ul>,
    );
  const line = (): string => document.querySelector('.habit-strength')?.textContent ?? '';

  it('draws no strength and no why-line when the props are absent (home)', () => {
    show(base());
    expect(document.querySelector('.habit-strength')).toBeNull();
    expect(document.querySelector('.habit-why')).toBeNull();
  });

  it('draws the strength in calm words when it is given', () => {
    show(base(), { strength: 0.72 });
    expect(line()).toBe('قوية بنسبة 72%');
  });

  it.each(['archived', 'upcoming', 'ended'] as const)('draws no strength line for a %s habit', (state) => {
    show(base({ state, dueToday: false }, state === 'upcoming' ? { start_day: '2026-11-15' } : {}), { strength: 0.72 });
    expect(document.querySelector('.habit-strength')).toBeNull();
  });

  it('draws a strength line for a live habit that is not scheduled today', () => {
    show(base({ dueToday: false }), { strength: 0.9 });
    expect(line()).toBe('ثابتة بنسبة 90%');
  });

  it('draws the why-line «لأجل …» with the goal title isolated, under the title and outside the button name', () => {
    show(base(), { why: 'إتقان الإنجليزية' });
    const why = document.querySelector('.habit-why');
    expect(why?.textContent).toBe('لأجل إتقان الإنجليزية');
    expect(why?.querySelector('bdi')?.textContent).toBe('إتقان الإنجليزية');
    expect(screen.getByRole('button', { pressed: false }).textContent).not.toContain('لأجل');
  });

  it('no why-line for null, empty or absent', () => {
    show(base(), { why: null });
    expect(document.querySelector('.habit-why')).toBeNull();
  });

  it('strength and why-line share one quiet line', () => {
    show(base(), { strength: 0.5, why: 'الهدف' });
    expect(line()).toBe('تتقوّى بنسبة 50% · لأجل الهدف');
  });

  it('a build habit on a rest day says «يوم راحة اليوم» and never «إجازة»', () => {
    show(base({ statusToday: 'vacation', progress: progress({ done: 0, reached: false }) }, { period: 'week', target_per_period: 3 }));
    expect(screen.getByText(/يوم راحة اليوم/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('إجازة');
  });

  it('loggableToday is the one test of «in force and scheduled today»', async () => {
    const { loggableToday } = await import('../../src/habits/HabitRow');
    expect(loggableToday(base())).toBe(true);
    expect(loggableToday(base({ dueToday: false }))).toBe(false);
    expect(loggableToday(base({ state: 'ended' }))).toBe(false);
  });
});

// V2-P5 (ملاحظة 6): the row is one or two lines, not four. The ring and the title share the first line with
// «تخطي/التفاصيل», and the strength line sits under the title in the same column, beside the actions, never
// on a row of its own. jsdom draws no layout, so the test reads the row's own grid in its stylesheet.
describe('HabitRow: a compact row (V2-P5)', () => {
  const css = readFileSync(resolve(import.meta.dirname, '../../src/habits/habit-row.css'), 'utf8');
  const rule = (selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&').replace(/\s+/g, '\\s*');
    // every rule of the selector, joined (a selector may also sit in a grouped rule)
    return [...css.matchAll(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join('\n');
  };

  it('lays the row out in named areas: the main line and the meta line beside the actions', () => {
    const row = rule('.habit-row');
    expect(row).toMatch(/grid-template-areas:\s*'main acts'\s*'meta acts'\s*'foot foot'/);
    expect(rule('.habit-row > .habit-actions')).toMatch(/grid-area:\s*acts/);
    expect(rule('.habit-row > .habit-strength')).toMatch(/grid-area:\s*meta/);
    expect(rule('.habit-row > .habit-footer')).toMatch(/grid-area:\s*foot/);
  });

  it('keeps the meta line under the title text, not under the ring', () => {
    expect(rule('.habit-row > .habit-strength')).toMatch(/padding-inline-start:\s*calc\(var\(--sp-3\) \+ var\(--hit\) \+ var\(--sp-3\)\)/);
  });

  it('tightens the block padding of the main line to --sp-1 while the ring stays a 44px target', () => {
    expect(rule('.habit-row > .check-row')).toMatch(/padding-block:\s*var\(--sp-1\)/);
    expect(rule('.habit-row > .habit-abstain-body')).toMatch(/padding-block:\s*var\(--sp-1\)/);
    expect(rule('.habit-act')).toMatch(/min-block-size:\s*var\(--hit\)/);
  });

  it('keeps the actions on the title line in the two columns of the home card too (board.css stacks them there)', () => {
    const block = /@container \(min-width: 640px\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(block).toMatch(/\.home-habits \.habit-list > \.habit-row\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto/);
    expect(block).toMatch(/\.home-habits \.habit-list > \.habit-row > \.habit-actions\s*\{[^}]*padding-inline-start:\s*0/);
  });

  // D-189 (V3-13): the title wraps to two lines instead of being cut on one; the note keeps its one line, cut.
  // Review of PR 220: the title rule follows the window (640px and up: a tablet and a desk), not the card's two columns.
  // At 768 the card is one column under 640px, and its title fell back to the paragraph's line height: 72.5px with
  // no note, 111.5px with an identity line (caps 72 and 106).
  it('wraps a long title to two lines in the home card, and keeps its note to one line cut with an ellipsis', () => {
    const block = /@media \(width >= 640px\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    const cut = /\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap/;
    expect(block).toMatch(new RegExp(`\\.home-habits \\.habit-row \\.check-note\\s*${cut.source}`));
    const title = /\.home-habits \.habit-row \.check-label\s*\{([^}]*)\}/.exec(block)?.[1] ?? '';
    expect(title).toMatch(/-webkit-line-clamp:\s*2;/);
    expect(title).toMatch(/white-space:\s*normal;/);
    expect(title).not.toMatch(/nowrap/);
    // two lines set a little closer than a paragraph, so a row of a two-line title still keeps within 72px
    expect(title).toMatch(/line-height:\s*1\.3;/);
  });

  // V3-13 (review of PR 220): a title of one long word (168 letters, no space) broke the page out sideways at 390 and
  // 768; it breaks anywhere in its line, in every habit row (an abstain row's own label too)
  it('breaks a title with no space anywhere in its line, so it never runs out of the row', () => {
    expect(css).toMatch(/\.habit-row \.check-label\s*\{[^}]*overflow-wrap:\s*anywhere/);
  });

  // D-191 (V3-13): on a phone (a card under 640px) the title wraps whole: the clamp is in the 640px container rule only
  it('clamps no title under a window of 640px, so a phone shows the whole title', () => {
    const block = /@media \(width >= 640px\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    const outside = css.replace(block, '');
    expect(block).toMatch(/-webkit-line-clamp:\s*2/);
    expect(outside).not.toMatch(/line-clamp/);
    expect(outside).not.toMatch(/\.check-label[^{]*\{[^}]*white-space:\s*nowrap/);
  });

  it('stacks the areas in the one column of a habits card on a wide page, so no second column is made', () => {
    // pages/habits/habits.css gives `.habits-card .habit-row` one column at 1024px and up; the two-column
    // areas of the row would add an implicit column there and squeeze the title (395px to 138px).
    const block = /@media \(width >= 1024px\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(block).toMatch(/\.habits-card \.habit-row\s*\{[^}]*grid-template-areas:\s*'main'\s*'meta'\s*'acts'\s*'foot'/);
  });

  it('puts the strength line in the row itself, after the actions, so the grid can place it beside them', () => {
    render(
      <ul>
        <HabitRow
          item={{ habit: habit('read', 'القراءة'), progress: progress({ done: 0, reached: false }), statusToday: null, valueToday: null, group: 'free', state: 'active', dueToday: true }}
          strength={0.6}
          onTick={vi.fn()}
          onAdd={vi.fn()}
          onUntick={vi.fn()}
          onSkip={vi.fn()}
        />
      </ul>,
    );
    const row = document.querySelector('.habit-row');
    const kids = [...(row?.children ?? [])].map((el) => el.className);
    expect(kids).toEqual(['check-row', 'habit-actions', 'habit-strength']);
  });
});
