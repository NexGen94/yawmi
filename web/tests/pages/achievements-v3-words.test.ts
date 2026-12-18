// V3-08: the words and lists of «إنجازاتي» that the v3 page adds. Every grace sentence follows the grace
// days the server gives (`grace_per_month`), the milestones not reached yet are counted in the habit's own
// unit, and two «عودة» of one habit stay two entries (the key is habit + kind + day).
import { describe, expect, it } from 'vitest';

import type { components } from '../../src/api/schema';
import {
  earnedKey,
  earnedList,
  emptyText,
  graceLabel,
  graceNoticeOf,
  graceWord,
  notYetList,
} from '../../src/pages/habits/achievements/data';

type AchievementsOut = components['schemas']['AchievementsOut'];
type HabitAchievements = components['schemas']['HabitAchievementsOut'];

const habit = (over: Partial<HabitAchievements> = {}): HabitAchievements => ({
  code: 'read',
  title_ar: 'القراءة',
  unit: 'day',
  active: true,
  streak: 12,
  best: 12,
  grace_used: [],
  grace_left: 2,
  earned: [{ kind: 'week', earned_on: '2026-11-04' }],
  upcoming: { kind: 'month', have: 12, need: 30 },
  ...over,
});

const out = (over: Partial<AchievementsOut> = {}): AchievementsOut => ({
  today: '2026-11-10',
  grace_per_month: 2,
  rest_weekday: 5,
  habits: [habit()],
  celebrate: null,
  ...over,
});

describe('two returns of one habit', () => {
  it('stay two entries with two keys, newest first', () => {
    const twice = habit({
      earned: [
        { kind: 'return', earned_on: '2026-10-02' },
        { kind: 'return', earned_on: '2026-11-08' },
      ],
    });
    const list = earnedList(out({ habits: [twice] }));
    expect(list.map((e) => e.milestone.earned_on)).toEqual(['2026-11-08', '2026-10-02']);
    const keys = list.map((e) => earnedKey(e.habit, e.milestone));
    expect(new Set(keys).size).toBe(2);
    expect(keys[0]).toBe('read:return:2026-11-08');
  });
});

describe('the grace words follow the grace days the server gives', () => {
  it('names the allowance for 0, 1 and 2 days a month', () => {
    expect(graceLabel(2)).toBe('يومان كل شهر');
    expect(graceLabel(1)).toBe('يوم واحد كل شهر');
    expect(graceLabel(0)).toBe('بلا أيام سماح');
  });

  it('says one grace day in the singular, and nothing at all when there are none', () => {
    expect(graceWord(habit({ grace_left: 1 }), 1)).toBe('يوم السماح هذا الشهر: لم يُستعمل');
    expect(graceWord(habit({ grace_used: ['2026-11-03'], grace_left: 0 }), 1)).toBe('استُعمل يوم السماح هذا الشهر (3 نوفمبر)، ولم يبق شيء');
    expect(graceWord(habit({ grace_left: 0 }), 0)).toBeNull();
    // two a month keeps the words it had
    expect(graceWord(habit(), 2)).toBe('يوما السماح هذا الشهر: لم يُستعمل أي منهما');
  });
});

describe('the empty text follows the units of the habits', () => {
  it('a daily habit aims at 7 days, a weekly one at 4 weeks, both say both', () => {
    expect(emptyText(out({ habits: [habit({ earned: [] })] }))).toBe('لا معالم بعد. أول معلم عند 7 أيام متصلة في أي عادة.');
    expect(emptyText(out({ habits: [habit({ unit: 'week', earned: [] })] }))).toBe('لا معالم بعد. أول معلم عند 4 أسابيع متصلة في أي عادة.');
    expect(emptyText(out({ habits: [habit({ earned: [] }), habit({ code: 'gym', unit: 'week', earned: [] })] }))).toBe(
      'لا معالم بعد. أول معلم عند 7 أيام متصلة لعادة يومية، أو 4 أسابيع متصلة لعادة أسبوعية.',
    );
  });
});

describe('«لم يحن بعد»', () => {
  it('lists the streak milestones not reached by a habit in force, with what is left in its unit, nearest first', () => {
    // each habit's next milestone («upcoming») is said once, in «القادم», so it is not here (V3-08 review)
    const list = notYetList(out({ habits: [habit(), habit({ code: 'gym', title_ar: 'الرياضة', unit: 'week', streak: 3, earned: [], upcoming: { kind: 'week', have: 3, need: 4 } })] }));
    expect(list.map((x) => `${x.habit.code}:${x.kind}:${x.left}`)).toEqual(['gym:month:9', 'gym:hundred:23', 'read:hundred:88']);
    expect(list.find((x) => x.habit.code === 'read' && x.kind === 'hundred')?.leftWord).toBe('بقي 88 يوماً');
  });

  it('says one unit left as «بقي أسبوع واحد»', () => {
    const list = notYetList(out({ habits: [habit({ code: 'gym', unit: 'week', streak: 3, earned: [], upcoming: null })] }));
    expect(list[0]?.leftWord).toBe('بقي أسبوع واحد');
  });

  it('leaves out archived habits and the kinds already reached', () => {
    const list = notYetList(out({ habits: [habit({ active: false }), habit({ code: 'x', earned: [{ kind: 'week', earned_on: '2026-11-01' }, { kind: 'month', earned_on: '2026-11-02' }] })] }));
    expect(list.map((x) => `${x.habit.code}:${x.kind}`)).toEqual(['x:hundred']);
  });
});

describe('the grace use notice', () => {
  it('names the newest grace day of the last two days not yet announced, and none once seen', () => {
    const o = out({ habits: [habit({ grace_used: ['2026-11-01', '2026-11-09'], grace_left: 0 })] });
    expect(graceNoticeOf(o, [])).toEqual({ key: 'read:2026-11-09', message: 'استُعمل يوم سماح لـ«القراءة»، والسلسلة محفوظة' });
    expect(graceNoticeOf(o, ['read:2026-11-09'])).toBeNull();
    // an old use is not news
    expect(graceNoticeOf(out({ habits: [habit({ grace_used: ['2026-11-01'] })] }), [])).toBeNull();
  });
});
