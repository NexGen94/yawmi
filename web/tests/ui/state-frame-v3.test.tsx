// @vitest-environment happy-dom
// V3-03: the four states of StateFrame as the approved prototype draws them (D-172): loading (skeleton),
// empty (icon, title, one line, one action), error with a saved copy (the copy stays, under a dated
// banner: finding A1-34), and error with none (an error state with a retry). A first use with no data is
// the empty state with its call to action.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Button } from '../../src/ui/Button';
import { tasks } from '../../src/ui/icons';
import { StateFrame } from '../../src/ui/StateFrame';

const noop = (): void => undefined;
const styles = resolve(import.meta.dirname, '..', '..', 'src', 'styles');

afterEach(() => {
  cleanup();
  document.head.querySelectorAll('style').forEach((style) => style.remove());
});

describe('StateFrame, error with a saved copy (A1-34)', () => {
  it('keeps the saved content and says, under a dated banner, that the refresh failed', () => {
    render(
      <StateFrame state="error" stale cachedAt="2026-12-15T11:05:00Z" emptyText="لا مهام." onRetry={noop}>
        <p>مهمة محفوظة</p>
      </StateFrame>,
    );
    expect(screen.getByText('مهمة محفوظة')).toBeTruthy();
    const banner = screen.getByRole('alert');
    // 11:05 UTC is 14:05 in the person's zone (Asia/Riyadh by default), 24 hours.
    expect(banner.textContent).toContain('تعذّر التحديث · آخر نسخة 14:05');
    // a refresh that failed is announced (the tasks page said it as an alert before the banner replaced its note)
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('the banner holds «إعادة المحاولة», which calls onRetry once', () => {
    const onRetry = vi.fn();
    render(
      <StateFrame state="error" stale cachedAt="2026-12-15T11:05:00Z" emptyText="أ" onRetry={onRetry}>
        <p>مهمة محفوظة</p>
      </StateFrame>,
    );
    const banner = screen.getByRole('alert');
    fireEvent.click(within(banner).getByRole('button', { name: 'إعادة المحاولة' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('wraps the time in <bdi> so the digits keep their order inside the Arabic sentence', () => {
    render(
      <StateFrame state="error" stale cachedAt="2026-12-15T11:05:00Z" emptyText="أ" onRetry={noop}>
        <p>مهمة محفوظة</p>
      </StateFrame>,
    );
    const time = screen.getByRole('alert').querySelector('bdi time');
    expect(time?.textContent).toBe('14:05');
    expect(time?.getAttribute('datetime')).toBe('2026-12-15T11:05:00.000Z');
  });

  it('with no time known the banner still says the copy is the last saved one', () => {
    render(
      <StateFrame state="error" stale emptyText="أ" onRetry={noop}>
        <p>مهمة محفوظة</p>
      </StateFrame>,
    );
    expect(screen.getByRole('alert').textContent).toContain('تعذّر التحديث · آخر نسخة محفوظة');
  });

  it('a saved copy that is empty shows the empty state under the banner, not a blank frame', () => {
    render(
      <StateFrame state="error" stale empty cachedAt="2026-12-15T11:05:00Z" emptyText="لا مهام." onRetry={noop}>
        <p>مهمة محفوظة</p>
      </StateFrame>,
    );
    expect(screen.getByText('لا مهام.')).toBeTruthy();
    expect(screen.queryByText('مهمة محفوظة')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('تعذّر التحديث');
  });
});

describe('StateFrame, error with no saved copy', () => {
  it('is an error state with «إعادة المحاولة» and none of the content', () => {
    const onRetry = vi.fn();
    const { container } = render(
      <StateFrame state="error" emptyText="أ" onRetry={onRetry}>
        <p>مهمة محفوظة</p>
      </StateFrame>,
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('تعذّر التحميل');
    expect(alert.querySelector('svg')).toBeTruthy();
    expect(screen.queryByText('مهمة محفوظة')).toBeNull();
    expect(container.querySelector('.state-banner')).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'إعادة المحاولة' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('the icon is decoration: the alert reads as its words alone', () => {
    render(
      <StateFrame state="error" emptyText="أ" onRetry={noop}>
        <p>x</p>
      </StateFrame>,
    );
    for (const svg of screen.getByRole('alert').querySelectorAll('svg')) expect(svg.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('StateFrame, empty and first use', () => {
  it('an icon, a title, one line of explanation and one action', () => {
    const onAction = vi.fn();
    const { container } = render(
      <StateFrame
        state="ready"
        empty
        icon={tasks}
        emptyTitle="أنجزت كل مهام اليوم"
        emptyText="يمكن مراجعة ما أُنجز."
        emptyAction={
          <Button variant="primary" onClick={onAction}>
            مهمة جديدة
          </Button>
        }
        onRetry={noop}
      >
        <p>المحتوى</p>
      </StateFrame>,
    );
    const block = container.querySelector('.state-empty') as HTMLElement;
    expect(block.querySelector('.state-icon svg')).toBeTruthy();
    expect(block.querySelector('.state-icon')?.getAttribute('aria-hidden')).toBe('true');
    expect(within(block).getByText('أنجزت كل مهام اليوم')).toBeTruthy();
    expect(within(block).getByText('يمكن مراجعة ما أُنجز.')).toBeTruthy();
    fireEvent.click(within(block).getByRole('button', { name: 'مهمة جديدة' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('المحتوى')).toBeNull();
  });

  it('without a title the sentence a page gives stays the line that says what is missing', () => {
    render(
      <StateFrame state="ready" empty emptyText="لا عادات بعد." emptyAction={<Button variant="primary">عادة جديدة</Button>} onRetry={noop}>
        <p>المحتوى</p>
      </StateFrame>,
    );
    expect(screen.getAllByText('لا عادات بعد.')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'عادة جديدة' })).toBeTruthy();
  });

  it('keeps a long action (a form) as wide as it asks, under the text', () => {
    const { container } = render(
      <StateFrame
        state="ready"
        empty
        emptyText="لا مهام."
        emptyAction={
          <form class="probe-form">
            <input aria-label="مهمة" />
          </form>
        }
        onRetry={noop}
      >
        <p>x</p>
      </StateFrame>,
    );
    expect(container.querySelector('.state-empty .state-action .probe-form')).toBeTruthy();
  });

  it('an empty frame with an empty sentence draws no empty paragraph', () => {
    const { container } = render(
      <StateFrame state="ready" empty emptyText="" onRetry={noop}>
        <p>x</p>
      </StateFrame>,
    );
    expect(container.querySelectorAll('.state-empty p')).toHaveLength(0);
  });
});

describe('StateFrame, loading', () => {
  it('a hidden status, busy, and the skeleton; the shimmer sits under the reduced-motion rule', () => {
    const { container } = render(
      <StateFrame state="loading" emptyText="أ" onRetry={noop}>
        <p>x</p>
      </StateFrame>,
    );
    expect(container.firstElementChild?.getAttribute('aria-busy')).toBe('true');
    expect(container.querySelector('.skeleton')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('جارٍ التحميل');
    const sheet = readFileSync(join(styles, 'components.css'), 'utf8');
    const reduced = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/.exec(sheet)?.[1] ?? '';
    expect(reduced).toContain('.skeleton');
  });
});

describe('StateFrame, the saved copy while offline keeps its badge', () => {
  it('offline with a copy: the badge, as before', () => {
    render(
      <StateFrame state="offline" stale emptyText="أ" onRetry={noop}>
        <p>مهمة محفوظة</p>
      </StateFrame>,
    );
    expect(screen.getByText('نسخة محفوظة · بلا اتصال')).toBeTruthy();
    expect(screen.getByText('مهمة محفوظة')).toBeTruthy();
  });
});
