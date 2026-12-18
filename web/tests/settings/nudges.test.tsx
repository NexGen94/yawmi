// @vitest-environment happy-dom
// V2-P8: «تنبيهات ذكية» in the settings, under «الإشعارات والتذكيرات». The tone, the most a day (0 to 5) and
// the quiet hours are the person's, kept on this device and sent to their other devices like the quick rail
// (settings/synced.ts, key `nudges`). Three examples show the tone, none of them blames. Nothing is sent as a
// nudge. Real IndexedDB, real scope, the real outbox; no network.
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scopeTicket } from '../../src/data/cache';
import SettingsPage from '../../src/pages/settings/index';
import { NudgesSection } from '../../src/pages/settings/sections/nudges';
import { LAST_ON_KEY, NUDGE_DEFAULTS, nudgeExamples } from '../../src/pages/settings/sections/nudges-store';
import { sectionAnchor, sectionFromQuery } from '../../src/pages/settings/sections';
import { applySynced } from '../../src/settings/synced-merge';
import { closeDb, listPending } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { readNamed, seedNamed } from '../helpers/idb-named';
import { withIndicators } from '../helpers/indicator-fixtures';
import { freshDevice } from '../helpers/scope-fixtures';
import { USER_A, USER_B } from '../helpers/tokens';

const A_DB = `yawmi-user-${USER_A}`;

const queued = async () =>
  (await listPending()).filter((e) => e.type === 'prefs_saved' && (e.payload as { key: string }).key === 'nudges');
/** The examples as read aloud: the bell before each is decoration, hidden from screen readers. */
const examples = (): string[] =>
  within(screen.getByRole('list', { name: 'أمثلة' }))
    .getAllByRole('listitem')
    .map((li) => {
      const copy = li.cloneNode(true) as HTMLElement;
      for (const mark of copy.querySelectorAll('[aria-hidden="true"]')) mark.remove();
      return copy.textContent ?? '';
    });

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_B);
  setCurrentUser(USER_A);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
  await act(async () => {
    cleanup();
  });
  closeDb();
  localStorage.clear();
  loadScope();
});

describe('the smart nudges section', () => {
  it('opens by its link and starts calm, two a day, quiet from 22:00 to 07:00', async () => {
    expect(sectionFromQuery('?section=nudges')).toBe('nudges');
    render(<NudgesSection />);
    const card = document.getElementById(sectionAnchor('nudges')) as HTMLElement;
    expect(card).not.toBeNull();
    expect(within(card).getByRole('heading', { level: 3 }).textContent).toBe('تنبيهات ذكية');
    expect(NUDGE_DEFAULTS).toEqual({ tone: 'calm', daily_limit: 2, quiet_from: '22:00', quiet_to: '07:00' });
    expect(screen.getByRole('radio', { name: 'هادئة' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: '2' }).getAttribute('aria-checked')).toBe('true');
    expect((screen.getByLabelText('بداية ساعات الهدوء') as HTMLInputElement).value).toBe('22:00');
    expect((screen.getByLabelText('نهاية ساعات الهدوء') as HTMLInputElement).value).toBe('07:00');
    expect(examples()).toEqual(nudgeExamples('calm'));
    // a preview only: the page says that nothing is sent yet
    expect(card.textContent).toContain('لا يُرسل');
  });

  it('three examples for each tone, different, and none of them blames', () => {
    const calm = nudgeExamples('calm');
    const direct = nudgeExamples('direct');
    expect(calm).toHaveLength(3);
    expect(direct).toHaveLength(3);
    expect(calm.filter((line) => direct.includes(line))).toEqual([]);
    for (const line of [...calm, ...direct]) {
      expect(line).not.toMatch(/تأخر|فات|أهمل|تقصير|لماذا|للأسف|يجب/);
      // no address by gender: no second-person pronoun suffix, no imperative to a man or a woman
      expect(line).not.toMatch(/(^|\s)(أنت|أنتِ|لك|عليك)(\s|$|[.،!؟])/);
    }
  });

  it('a new tone shows its examples at once and is kept and queued for the other devices', async () => {
    render(<NudgesSection />);
    fireEvent.click(screen.getByRole('radio', { name: 'مباشرة' }));
    await waitFor(() => expect(examples()).toEqual(nudgeExamples('direct')));
    await waitFor(async () => expect(await queued()).toHaveLength(1));
    const [event] = await queued();
    expect(event?.payload).toEqual({ key: 'nudges', value: { ...NUDGE_DEFAULTS, tone: 'direct' } });
    expect(await readNamed(A_DB, 'kv', 'nudges')).toEqual({ ...NUDGE_DEFAULTS, tone: 'direct' });
    expect(await readNamed(A_DB, 'kv', 'nudges.at')).toBe(event?.occurred_at);
  });

  // V3-09: turning the nudges off is a switch of its own, and the limit is 1 to 3 while they are on. «Off» is kept
  // as the same synced value it was (daily_limit 0), so the other devices read it as before.
  it('the switch turns them off (none a day, and says so) and on again at the limit they had', async () => {
    render(<NudgesSection />);
    const toggle = screen.getByRole('switch', { name: 'تشغيل التنبيهات الذكية' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(within(screen.getByRole('radiogroup', { name: 'الحد اليومي' })).getAllByRole('radio').map((r) => r.textContent)).toEqual(['1', '2', '3']);
    fireEvent.click(screen.getByRole('radio', { name: '3' }));
    fireEvent.click(toggle);
    await waitFor(async () => expect(await queued()).toHaveLength(2));
    expect(((await queued())[1]?.payload as { value: { daily_limit: number } }).value.daily_limit).toBe(0);
    expect(screen.getByText('لا تنبيهات في اليوم.')).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'الحد اليومي' })).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'تشغيل التنبيهات الذكية' }));
    await waitFor(async () => expect(await queued()).toHaveLength(3));
    expect(((await queued())[2]?.payload as { value: { daily_limit: number } }).value.daily_limit).toBe(3);
  });

  it('a quiet hour is kept once it is a whole time, and not before', async () => {
    render(<NudgesSection />);
    const from = screen.getByLabelText('بداية ساعات الهدوء');
    fireEvent.input(from, { target: { value: '' } });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(await queued()).toHaveLength(0);
    fireEvent.input(from, { target: { value: '23:30' } });
    await waitFor(async () => expect(await queued()).toHaveLength(1));
    const [event] = await queued();
    expect((event?.payload as { value: { quiet_from: string } }).value.quiet_from).toBe('23:30');
  });

  it('a quiet hour emptied and left goes back to the time it had, and nothing is kept', async () => {
    render(<NudgesSection />);
    const from = screen.getByLabelText('بداية ساعات الهدوء') as HTMLInputElement;
    const before = from.value;
    expect(before).not.toBe('');
    fireEvent.input(from, { target: { value: '' } });
    expect(from.value).toBe('');
    fireEvent.focusOut(from);
    await waitFor(() => expect(from.value).toBe(before));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(await queued()).toHaveLength(0);
  });

  it('the list of examples is named by its heading', () => {
    render(<NudgesSection />);
    const heading = screen.getByRole('heading', { level: 4, name: 'أمثلة' });
    const list = screen.getByRole('list', { name: 'أمثلة' });
    expect(heading.id).not.toBe('');
    expect(list.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(list.hasAttribute('aria-label')).toBe(false);
  });

  it('the limit they had comes back after the page is opened again (it is kept on this device, per person)', async () => {
    render(<NudgesSection />);
    fireEvent.click(screen.getByRole('radio', { name: '3' }));
    fireEvent.click(screen.getByRole('switch', { name: 'تشغيل التنبيهات الذكية' }));
    await waitFor(async () => expect(await queued()).toHaveLength(2));
    // the page is left and opened again (a reload): the section is drawn anew, off
    await act(async () => {
      cleanup();
    });
    render(<NudgesSection />);
    const toggle = screen.getByRole('switch', { name: 'تشغيل التنبيهات الذكية' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    fireEvent.click(toggle);
    await waitFor(async () => expect(await queued()).toHaveLength(3));
    expect(((await queued())[2]?.payload as { value: { daily_limit: number } }).value.daily_limit).toBe(3);
    // another person on this device does not get it
    setCurrentUser(USER_B);
    await act(async () => {
      cleanup();
    });
    render(<NudgesSection />);
    fireEvent.click(screen.getByRole('switch', { name: 'تشغيل التنبيهات الذكية' }));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await act(async () => {
      cleanup();
    });
    render(<NudgesSection />);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    fireEvent.click(screen.getByRole('switch', { name: 'تشغيل التنبيهات الذكية' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: '2' }).getAttribute('aria-checked')).toBe('true'));
  });

  it('turned off on another device, the limit they had here still comes back after a reload', async () => {
    render(<NudgesSection />);
    fireEvent.click(screen.getByRole('radio', { name: '3' }));
    await waitFor(async () => expect(await queued()).toHaveLength(1));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    // the other device turns them off; this one hears it
    const value = { tone: 'calm', daily_limit: 0, quiet_from: '22:00', quiet_to: '07:00' };
    const data = { quick_rail: null, favorites: null, home_layout: null, nudges: { value, updated_at: '2099-01-01T00:00:00.000Z' } };
    applySynced(data as unknown as Parameters<typeof applySynced>[0], scopeTicket());
    await waitFor(() => expect(screen.getByRole('switch', { name: 'تشغيل التنبيهات الذكية' }).getAttribute('aria-checked')).toBe('false'));
    await act(async () => {
      cleanup();
    });
    render(<NudgesSection />);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    fireEvent.click(screen.getByRole('switch', { name: 'تشغيل التنبيهات الذكية' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: '3' }).getAttribute('aria-checked')).toBe('true'));
  });

  it('a newer value from another device is shown, and forgotten on a change of person', async () => {
    render(<NudgesSection />);
    const value = { tone: 'direct', daily_limit: 4, quiet_from: '21:00', quiet_to: '06:30' };
    const data = { quick_rail: null, favorites: null, home_layout: null, nudges: { value, updated_at: '2026-12-10T08:00:00.000Z' } };
    applySynced(data as unknown as Parameters<typeof applySynced>[0], scopeTicket());
    await waitFor(() => expect(screen.getByRole('radio', { name: '4' }).getAttribute('aria-checked')).toBe('true'));
    expect(examples()).toEqual(nudgeExamples('direct'));
    await waitFor(() => expect((screen.getByLabelText('نهاية ساعات الهدوء') as HTMLInputElement).value).toBe('06:30'));
    expect(await queued()).toHaveLength(0);

    setCurrentUser(USER_B);
    await waitFor(() => expect(screen.getByRole('radio', { name: '2' }).getAttribute('aria-checked')).toBe('true'));
    expect(examples()).toEqual(nudgeExamples('calm'));
  });
});

// A reload, cold: every module is loaded anew, so the store of the nudges starts from its default (two a day, on)
// before this device's copy is read. Nothing may be kept or brought back from that default.
describe('the limit they had, on a cold load', () => {
  const B_DB = `yawmi-user-${USER_B}`;
  const OFF = { tone: 'calm', daily_limit: 0, quiet_from: '22:00', quiet_to: '07:00' };
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 60)));
  const toggle = (): HTMLElement => screen.getByRole('switch', { name: 'تشغيل التنبيهات الذكية' });
  async function coldPage() {
    vi.resetModules();
    const scope = await import('../../src/sync/scope');
    scope.loadScope();
    const { NudgesSection: Section } = await import('../../src/pages/settings/sections/nudges');
    return { scope, Section };
  }

  it('off with 4 kept: the 4 is not written over, and the switch brings it back', async () => {
    await seedNamed(A_DB, 'kv', 'nudges', OFF);
    await seedNamed(A_DB, 'kv', LAST_ON_KEY, 4);
    const { Section } = await coldPage();
    render(<Section />);
    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('false'));
    await settle();
    expect(await readNamed(A_DB, 'kv', LAST_ON_KEY)).toBe(4);
    fireEvent.click(toggle());
    await waitFor(() => expect(screen.getByRole('radio', { name: '4' }).getAttribute('aria-checked')).toBe('true'));
  });

  it('a change of person with the section open: the kept 5 of the next person is not written over, and comes back', async () => {
    await seedNamed(A_DB, 'kv', 'nudges', { ...OFF, daily_limit: 3 });
    await seedNamed(B_DB, 'kv', 'nudges', OFF);
    await seedNamed(B_DB, 'kv', LAST_ON_KEY, 5);
    const { scope, Section } = await coldPage();
    render(<Section />);
    await waitFor(() => expect(screen.getByRole('radio', { name: '3' }).getAttribute('aria-checked')).toBe('true'));
    await settle();
    await act(async () => {
      scope.setCurrentUser(USER_B);
    });
    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('false'));
    await settle();
    expect(await readNamed(B_DB, 'kv', LAST_ON_KEY)).toBe(5);
    fireEvent.click(toggle());
    await waitFor(() => expect(screen.getByRole('radio', { name: '5' }).getAttribute('aria-checked')).toBe('true'));
  });
});

describe('/settings?section=nudges', () => {
  it('is a part of the notifications card, and the link focuses its heading', async () => {
    vi.stubGlobal('fetch', vi.fn());
    withIndicators(fetch as ReturnType<typeof vi.fn>, {});
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    history.replaceState(null, '', '/settings?section=nudges');
    render(<SettingsPage />);
    await screen.findByRole('region', { name: 'رسالتي ورؤيتي' });
    const part = document.getElementById(sectionAnchor('nudges')) as HTMLElement;
    expect(part.closest(`#${sectionAnchor('notifications')}`)).not.toBeNull();
    await waitFor(() => expect(scrolled).toContain(part));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('تنبيهات ذكية'));
  });
});
