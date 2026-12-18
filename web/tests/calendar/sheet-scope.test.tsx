// @vitest-environment happy-dom
// SEC-7 (the calendar's «جديد» and «تعديل الموعد» sheets): what is typed in a sheet is the person's it was opened
// for. After a change of person in this tab (a pairing, a confirmed switch: no `held`) nothing of it is POSTed or
// PATCHed under B, the `?new=event` sheet (opened by the address) closes as the others do, and a reply that comes
// back after the switch never tells B's page about A's appointment.
import 'fake-indexeddb/auto';

import { fireEvent, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { EDIT_WORDS, NEW_WORDS } from '../../src/pages/calendar/NewSheet';
import { A_AUTH, calls, holdThen, ID, openCalendar as open, panel, STORED, withServer as serveAppointments, writes } from '../helpers/appointment-scope';
import { json, useCalendarHarness } from '../helpers/calendar-fixtures';
import { becomeB } from '../helpers/scope-fixtures';
import { settle, startAsA } from '../helpers/scope-switch';
import { tokenFor, USER_B } from '../helpers/tokens';

const server = useCalendarHarness();
const withServer = (held?: string): void => serveAppointments(server, held);

beforeEach(startAsA);
afterEach(() => {
  clearAccessToken();
});

/** `?new=event` with a title typed: the sheet and its «حفظ الموعد». */
async function newTyped(): Promise<{ box: HTMLElement; save: HTMLElement }> {
  await open('?view=week&new=event');
  const box = await screen.findByRole('dialog', { name: NEW_WORDS.title });
  fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'موعد أ' } });
  return { box, save: within(box).getByRole('button', { name: 'حفظ الموعد' }) };
}
/** A's appointment open in «تعديل الموعد» with a new title typed: the sheet and its «حفظ التعديل». */
async function editTyped(): Promise<{ box: HTMLElement; save: HTMLElement }> {
  await open('?view=week');
  fireEvent.click(await panel().findByRole('button', { name: /^طبيب/ }));
  const box = await screen.findByRole('dialog', { name: EDIT_WORDS.title });
  fireEvent.input(within(box).getByLabelText('العنوان'), { target: { value: 'طبيب الأسنان' } });
  return { box, save: within(box).getByRole('button', { name: EDIT_WORDS.save }) };
}

describe('«جديد» across a change of person', () => {
  it('the `?new=event` sheet closes on a switch in this tab, and nothing is POSTed', async () => {
    withServer();
    await newTyped();
    becomeB();
    await settle();
    expect(screen.queryByRole('dialog', { name: NEW_WORDS.title })).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('«حفظ الموعد» pressed in the same tick as the switch POSTs nothing under B', async () => {
    withServer();
    const { save } = await newTyped();
    becomeB();
    fireEvent.click(save);
    await settle();
    expect(writes()).toEqual([]);
    expect(screen.queryByText(/أُضيف الموعد: موعد أ/)).toBeNull();
  });

  it('a switch while the POST is out: it went under A, and B\'s page is told nothing of it', async () => {
    withServer('POST');
    const { save } = await newTyped();
    fireEvent.click(save);
    await holdThen(becomeB, json({ ...STORED, id: '0190f0f0-0000-7000-8000-0000000000aa', title: 'موعد أ' }, 201));
    await settle();
    expect(writes()).toEqual([{ method: 'POST', path: '/v1/appointments', auth: A_AUTH }]);
    expect(screen.queryByText(/أُضيف الموعد: موعد أ/)).toBeNull();
  });

  it('control: with A in force the appointment is POSTed under A and said', async () => {
    withServer();
    const { save } = await newTyped();
    fireEvent.click(save);
    expect(await screen.findByText(/أُضيف الموعد: موعد أ/)).toBeTruthy();
    expect(writes()).toEqual([{ method: 'POST', path: '/v1/appointments', auth: A_AUTH }]);
  });
});

describe('«تعديل الموعد» across a change of person', () => {
  it('«حفظ التعديل» pressed in the same tick as the switch PATCHes nothing under B', async () => {
    withServer();
    const { save } = await editTyped();
    becomeB();
    fireEvent.click(save);
    await settle();
    expect(writes()).toEqual([]);
    expect(screen.queryByText(/حُفظ تعديل الموعد/)).toBeNull();
  });

  it('a switch while the PATCH is out: it went under A, and B\'s page is told nothing of it', async () => {
    withServer('PATCH');
    const { save } = await editTyped();
    fireEvent.click(save);
    await holdThen(becomeB, json({ ...STORED, title: 'طبيب الأسنان' }));
    await settle();
    expect(writes()).toEqual([{ method: 'PATCH', path: `/v1/appointments/${ID}`, auth: A_AUTH }]);
    expect(screen.queryByText(/حُفظ تعديل الموعد/)).toBeNull();
  });

  it('a press on an appointment reads it with the person in force at the press, and a switch opens no sheet', async () => {
    withServer();
    await open('?view=week');
    fireEvent.click(await panel().findByRole('button', { name: /^طبيب/ }));
    // the switch comes in the same tick as the press, before the read is sent
    becomeB();
    await settle();
    expect(calls().filter((c) => c.method === 'GET')).toEqual([{ method: 'GET', path: '/v1/appointments', auth: A_AUTH }]);
    expect(screen.queryByRole('dialog', { name: EDIT_WORDS.title })).toBeNull();
  });
  it('a press while the token in memory names B (the person here still A) reads nothing, and says the sheet did not open', async () => {
    withServer();
    await open('?view=week');
    // a refreshed token that names someone else, before the person here has followed it: the read must not go
    // out under that token for A's page
    setAccessToken(tokenFor(USER_B));
    fireEvent.click(await panel().findByRole('button', { name: /^طبيب/ }));
    await settle();

    expect(calls().filter((c) => c.method === 'GET')).toEqual([]);
    expect(screen.queryByRole('dialog', { name: EDIT_WORDS.title })).toBeNull();
    expect(screen.getByText(EDIT_WORDS.openLost)).toBeTruthy();
  });
});
