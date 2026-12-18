import { describe, expect, it } from 'vitest';

import * as patterns from '../src/breath/patterns';
import * as styles from '../src/breath/styles';
import * as cycle from '../src/goals/cycle';
import { fmt } from '../src/lib/format';
import * as horizons from '../src/goals/horizons';
import * as enable from '../src/push/enable';
import * as push from '../src/push/subscribe';
import * as session from '../src/data/session';
import * as sessionCore from '../src/data/session-core';
import * as synced from '../src/settings/synced';
import * as target from '../src/goals/target';
import * as guard from '../src/ai/guard';
import * as motion from '../src/settings/motion';
import * as theme from '../src/settings/theme';
import * as progressState from '../src/progress/state';
import * as habitAmount from '../src/habits/amount';
import * as goalsData from '../src/goals/data';
import * as auth from '../src/api/auth';
import * as layout from '../src/home/layout';
import * as focusToday from '../src/focus/today';
import * as timer from '../src/focus/timer';
import * as shellSession from '../src/shell/session';
import * as dueWord from '../src/tasks/due-word';
import * as words from '../src/tasks/words';

// The first load imports a small module where a page imports the whole one (tests/chunks.test.ts). The
// whole one re-exports the small one, so the home page and the page say a thing with the same code.
describe('the small modules of the first load', () => {
  it('are what the whole modules export, not copies', () => {
    expect(horizons.cycleWords).toBe(cycle.cycleWords);
    expect(horizons.cyclePosition).toBe(cycle.cyclePosition);
    expect(horizons.cycleDayText).toBe(cycle.cycleDayText);
    expect(words.dueWord).toBe(dueWord.dueWord);
    expect(words.fullDay).toBe(dueWord.fullDay);
    expect(words.shortDay).toBe(dueWord.shortDay);
    expect(patterns.PATTERNS).toBe(styles.PATTERNS);
    expect(patterns.isNamedStyle).toBe(styles.isNamedStyle);
    expect(patterns.isPatternCode).toBe(styles.isPatternCode);
    // one wipe in progress, one lock state and one set of error classes, whichever module a caller names
    expect(session.installUnauthorizedWipe).toBe(sessionCore.installUnauthorizedWipe);
    expect(session.wipeSettled).toBe(sessionCore.wipeSettled);
    expect(session.resolveSession).toBe(sessionCore.resolveSession);
    expect(session.clearLocalSessionData).toBe(sessionCore.clearLocalSessionData);
    expect(session.SessionUnresolved).toBe(sessionCore.SessionUnresolved);
    expect(session.SwitchNotCompleted).toBe(sessionCore.SwitchNotCompleted);
    expect(session.SESSION_UNRESOLVED).toBe(sessionCore.SESSION_UNRESOLVED);
  });

  it('carry no export that only a lazy page uses (it would ride in the first load)', () => {
    // the store the settings page's nudges build on: settings/synced-store.ts
    expect(Object.keys(synced)).not.toContain('syncedStore');
    // what the goal page lists, logs and links: goals/target-page.ts
    expect(Object.keys(target).filter((name) => ['habitHref', 'milestonesOf', 'titlesOf'].includes(name))).toEqual([]);
    // the lines a screen shows in place of a reply, and the go-deeper check: ai/lines.ts
    const pageLines = ['acceptDeeper', 'NO_DATA_LINE', 'OPTION_MAX', 'OPTIONS_MAX', 'OUT_OF_SCOPE_LINE', 'REFUSAL_LINES', 'UNAVAILABLE_TEXT'];
    expect(Object.keys(guard).filter((name) => pageLines.includes(name))).toEqual([]);
    // the first load applies the saved theme and motion (main.tsx); the controls that change them: *-choice.ts
    expect(Object.keys(theme).sort()).toEqual(['THEME_KEY', 'applyTheme', 'readTheme']);
    expect(Object.keys(motion).sort()).toEqual(['MOTION_KEY', 'applyMotion', 'readMotion']);
    // the habits page's filter counts (progress/filter.ts), a habit's periods and challenge in words
    // (habits/periods-text.ts), and the browser's online state the pages read (lib/use-online.ts)
    const helpers = ['challengeText', 'countByFilter', 'matchesFilter', 'periodsText', 'useOnline'];
    expect([progressState, habitAmount, goalsData].flatMap((m) => Object.keys(m)).filter((name) => helpers.includes(name))).toEqual([]);
    // the pairing request by code, which only the pairing page starts: api/pairing.ts (the token stays in api/auth.ts)
    expect(Object.keys(auth).filter((name) => ['PairError', 'pair', 'requestPairing'].includes(name))).toEqual([]);
    // the customize sheet's edits of the home layout (home/layout-edit.ts), and the focus score in words, which the
    // lazy cards and the focus page say (focus/score-text.ts)
    const lazyCards = ['NO_TARGET', 'hideCard', 'moveCard', 'placeCard', 'scoreDetail', 'scoreLine', 'withCompact'];
    expect([layout, focusToday].flatMap((m) => Object.keys(m)).filter((name) => lazyCards.includes(name))).toEqual([]);
    // the focus page's readings of the clock: focus/clock.ts (the session bar reads the start and the stored session)
    expect(Object.keys(timer).filter((name) => ['elapsedMinutes', 'elapsedSeconds', 'phase', 'recordedMinutes'].includes(name))).toEqual([]);
    // what a start page says while another session runs: shell/other-running.ts
    expect(Object.keys(shellSession).filter((name) => ['OTHER_RUNNING', 'useOtherRunning'].includes(name))).toEqual([]);
  });

  it('keep the push subscription flow apart from what the home page and the session use', () => {
    expect(Object.keys(push).sort()).toEqual(['dropPushHere', 'pushTimeouts', 'setBadge']);
    expect(typeof enable.enablePush).toBe('function');
  });

  it('say the due day and the cycle as before', () => {
    expect(dueWord.dueWord('2026-11-11', '2026-11-10').text).toBe('غداً');
    expect(dueWord.dueWord(null, '2026-11-10')).toEqual({ text: 'بلا موعد', full: null });
    expect(cycle.cycleWords(2, null, '2026-11-10', undefined)).toBe(`الدورة ${fmt.num(2)}`);
    expect(cycle.cycleWords(2, 9, '2026-11-10', undefined)).toBe(`الدورة ${fmt.num(2)} · اليوم ${fmt.num(9)}`);
    expect(styles.isNamedStyle('calm')).toBe(true);
    expect(styles.isNamedStyle('hold_test')).toBe(false);
  });
});
