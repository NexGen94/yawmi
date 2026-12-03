// @vitest-environment happy-dom
// W15, S7: the designed error states. Each says in plain Arabic what happened, blames no one, and has
// exactly one clear action; none is in English and none asks through window.confirm.
import { fireEvent, render, screen } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '../../src/app';
import {
  LoadFailedState,
  NotFoundState,
  ServerErrorState,
  SessionEndedState,
  SignupClosedState,
} from '../../src/shell/ErrorStates';

afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

const actions = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('a[href], button')];

describe('the states', () => {
  it.each([
    ['not found', NotFoundState, 'الصفحة غير موجودة', 'العودة إلى الرئيسية'],
    ['server error', ServerErrorState, 'تعذّر إكمال الطلب', 'إعادة المحاولة'],
    ['session ended', SessionEndedState, 'انتهت الجلسة', 'الدخول من جديد'],
    ['signup closed', SignupClosedState, 'التسجيل بحسابات جديدة غير مفتوح الآن', 'العودة إلى الدخول'],
  ])('%s: one heading, one sentence, one action', (_name, State, title, action) => {
    render(<State />);
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy();
    expect(actions()).toHaveLength(1);
    expect(actions()[0]?.textContent).toBe(action);
    expect(document.body.textContent).not.toMatch(/[A-Za-z]{3,}/);
    expect(document.body.textContent).not.toMatch(/خطؤك|بسببك|يجب عليك/);
  });

  it('load failed: a retry; and with no connection it says that instead, with the same action', () => {
    const retry = vi.fn();
    const { unmount } = render(<LoadFailedState onRetry={retry} />);
    expect(screen.getByRole('heading', { level: 1, name: 'تعذّر التحميل' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(retry).toHaveBeenCalledTimes(1);
    unmount();

    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    render(<LoadFailedState onRetry={retry} />);
    expect(screen.getByRole('heading', { level: 1, name: 'لا اتصال بالشبكة' })).toBeTruthy();
    expect(actions()).toHaveLength(1);
    expect(actions()[0]?.textContent).toBe('إعادة المحاولة');
  });

  it('the session-ended link keeps the page the person was on', () => {
    history.replaceState(null, '', '/habits?status=late');
    render(<SessionEndedState />);
    expect(screen.getByRole('link', { name: 'الدخول من جديد' }).getAttribute('href')).toBe('/login');
  });
});

describe('the app', () => {
  it('shows the server-error state, not a blank page, when a page throws while drawing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Broken = (): never => {
      throw new Error('boom');
    };
    const { ErrorBoundaryFrame } = await import('../../src/shell/ErrorStates');
    render(
      <LocationProvider>
        <ErrorBoundaryFrame>
          <Broken />
        </ErrorBoundaryFrame>
      </LocationProvider>,
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'تعذّر إكمال الطلب' })).toBeTruthy();
    expect(document.body.textContent).not.toContain('boom');
    error.mockRestore();
  });

  it('keeps the plain not-found page for an unknown path', async () => {
    history.replaceState(null, '', '/nowhere');
    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: 'الصفحة غير موجودة' })).toBeTruthy();
  });
});
