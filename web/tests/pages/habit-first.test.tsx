// @vitest-environment happy-dom
// V3-08 «العادة الأولى» on /habits/first: three steps (the area, a small step, an optional reminder), «تخطّي» in each,
// and the habit is saved by the editor's own save (POST /v1/habits), then its page opens.
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider, Route, Router } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { setDigits } from '../../src/lib/format';
import FirstHabitPage from '../../src/pages/habits/first';
import { closeDb } from '../../src/sync/outbox';
import { habit, NOON_RIYADH } from '../helpers/today-fixtures';

type Answer = () => Response | Promise<Response>;
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let answers: Record<string, Answer> = {};
let posted: Record<string, unknown>[] = [];

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  posted = [];
  answers = {
    'POST /v1/habits': async () => json(habit('u_new', 'x', { created_by: 'user' }), 201),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const request = input as Request;
      const url = new URL(request.url);
      if (request.method === 'POST' && url.pathname === '/v1/habits') posted.push((await request.clone().json()) as Record<string, unknown>);
      const answer = answers[`${request.method} ${url.pathname}`];
      return answer ? answer() : json({ detail: 'not found' }, 404);
    }),
  );
});

afterEach(() => {
  cleanup();
  setDigits('latn');
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

function mount(): void {
  history.replaceState(null, '', '/habits/first');
  render(
    <LocationProvider>
      <Router>
        <Route path="/habits/first" component={FirstHabitPage} />
        <Route path="/habits/:code" component={({ params }: { params?: { code?: string } }) => <h1>{`صفحة ${params?.code ?? ''}`}</h1>} />
      </Router>
    </LocationProvider>,
  );
}

const next = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
};

describe('«العادة الأولى»: three steps', () => {
  it('area, then a small step from its templates, then a reminder, and the habit is saved and opened', async () => {
    mount();
    expect(await screen.findByRole('heading', { level: 1, name: 'العادة الأولى' })).toBeTruthy();
    expect(screen.getByText('الخطوة 1 من 3')).toBeTruthy();
    const areas = screen.getByRole('radiogroup', { name: 'المجال' });
    fireEvent.click(within(areas).getByRole('radio', { name: 'النوم والراحة' }));
    next();
    expect(await screen.findByText('الخطوة 2 من 3')).toBeTruthy();
    const steps = screen.getByRole('radiogroup', { name: 'خطوة صغيرة' });
    // only the area's templates, plus the free wording
    expect(within(steps).queryByRole('radio', { name: /شرب الماء/ })).toBeNull();
    fireEvent.click(within(steps).getByRole('radio', { name: /إطفاء الشاشات قبل النوم/ }));
    next();
    expect(await screen.findByText('الخطوة 3 من 3')).toBeTruthy();
    fireEvent.input(screen.getByLabelText('وقت التذكير'), { target: { value: '22:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء العادة' }));
    await screen.findByRole('heading', { name: 'صفحة u_new' });
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({
      title_ar: 'إطفاء الشاشات قبل النوم',
      anchor: 'before_sleep',
      reminders: [{ time: '22:30', days_mask: 127 }],
    });
  });

  it('a free wording makes a yes/no daily habit, and «تخطّي» leaves the reminder out', async () => {
    mount();
    await screen.findByRole('heading', { level: 1, name: 'العادة الأولى' });
    fireEvent.click(screen.getByRole('button', { name: 'تخطّي' }));
    expect(await screen.findByText('الخطوة 2 من 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'صياغة حرة' }));
    fireEvent.input(screen.getByLabelText('اسم العادة'), { target: { value: 'سقي النبتة' } });
    next();
    expect(await screen.findByText('الخطوة 3 من 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'تخطّي' }));
    await screen.findByRole('heading', { name: 'صفحة u_new' });
    expect(posted[0]).toMatchObject({ title_ar: 'سقي النبتة', kind: 'boolean', period: 'day', target_per_period: 1, reminders: [] });
  });

  it('«تخطّي» at the small step takes the smallest template', async () => {
    mount();
    await screen.findByRole('heading', { level: 1, name: 'العادة الأولى' });
    next();
    await screen.findByText('الخطوة 2 من 3');
    fireEvent.click(screen.getByRole('button', { name: 'تخطّي' }));
    await screen.findByText('الخطوة 3 من 3');
    fireEvent.click(screen.getByRole('button', { name: 'تخطّي' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ title_ar: 'إطفاء الشاشات قبل النوم' });
  });

  it('a free wording with no name says so and saves nothing', async () => {
    mount();
    await screen.findByRole('heading', { level: 1, name: 'العادة الأولى' });
    next();
    await screen.findByText('الخطوة 2 من 3');
    fireEvent.click(screen.getByRole('radio', { name: 'صياغة حرة' }));
    next();
    expect((await screen.findByRole('alert')).textContent).toContain('اسم العادة مطلوب');
    expect(screen.getByText('الخطوة 2 من 3')).toBeTruthy();
    expect(posted).toHaveLength(0);
  });

  it('«السابق» goes back a step and keeps the choice', async () => {
    mount();
    await screen.findByRole('heading', { level: 1, name: 'العادة الأولى' });
    fireEvent.click(screen.getByRole('radio', { name: 'التعلّم' }));
    next();
    await screen.findByText('الخطوة 2 من 3');
    fireEvent.click(screen.getByRole('button', { name: 'السابق' }));
    await screen.findByText('الخطوة 1 من 3');
    expect((screen.getByRole('radio', { name: 'التعلّم' }) as HTMLInputElement).checked).toBe(true);
  });

  it('offline it says the habit was not saved and stays on the last step', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    mount();
    await screen.findByRole('heading', { level: 1, name: 'العادة الأولى' });
    next();
    await screen.findByText('الخطوة 2 من 3');
    next();
    await screen.findByText('الخطوة 3 من 3');
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء العادة' }));
    expect((await screen.findByRole('alert')).textContent).toContain('اتصال');
    expect(posted).toHaveLength(0);
    online.mockRestore();
  });

  it('nothing is saved before the last step', async () => {
    mount();
    await screen.findByRole('heading', { level: 1, name: 'العادة الأولى' });
    next();
    await screen.findByText('الخطوة 2 من 3');
    next();
    await screen.findByText('الخطوة 3 من 3');
    expect(posted).toHaveLength(0);
  });

  it('never asks for notification permission, even with a reminder time: the browser asks once, from the settings', async () => {
    const requestPermission = vi.fn(async () => 'granted' as NotificationPermission);
    vi.stubGlobal('Notification', Object.assign(function Notification() {}, { permission: 'default', requestPermission }));
    const subscribe = vi.fn();
    vi.stubGlobal('PushManager', function PushManager() {});
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { subscribe, getSubscription: async () => null } }) },
    });
    try {
      mount();
      await screen.findByRole('heading', { level: 1, name: 'العادة الأولى' });
      fireEvent.click(within(screen.getByRole('radiogroup', { name: 'المجال' })).getByRole('radio', { name: 'النوم والراحة' }));
      next();
      fireEvent.click(within(await screen.findByRole('radiogroup', { name: 'خطوة صغيرة' })).getByRole('radio', { name: /إطفاء الشاشات قبل النوم/ }));
      next();
      fireEvent.input(await screen.findByLabelText('وقت التذكير'), { target: { value: '22:30' } });
      fireEvent.click(screen.getByRole('button', { name: 'إنشاء العادة' }));
      await screen.findByRole('heading', { name: 'صفحة u_new' });
      expect(requestPermission).not.toHaveBeenCalled();
      expect(subscribe).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(navigator, 'serviceWorker');
    }
  });
});

// V3-08 round 4 (e2e pages.spec «targets»): «المحرر الكامل» is a 44px target, not a 19px line of text
describe('«العادة الأولى»: the way to the full editor', () => {
  it('is a link with its own class, and that class is at least the hit size', async () => {
    mount();
    const link = await screen.findByRole('link', { name: 'المحرر الكامل' });
    expect(link.getAttribute('href')).toBe('/habits/new');
    expect(link.classList.contains('first-editor-link')).toBe(true);
    // the page's own stylesheet (first.tsx imports first.css; habits.css is not loaded on this route)
    const css = readFileSync(resolve(import.meta.dirname, '../../src/pages/habits/first.css'), 'utf8');
    expect(css).toMatch(/\.first-editor-link\s*\{[^}]*min-block-size:\s*var\(--hit\)/);
  });
});
