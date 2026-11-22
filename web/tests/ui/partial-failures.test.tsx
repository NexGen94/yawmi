// @vitest-environment happy-dom
// R-handover m-8: dead ends on partial failures, and a hero that said «no habit due» on a day with
// only abstain habits.
import { fireEvent, render, screen } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';

import { LateSection } from '../../src/pages/home/LateSection';
import { MissionCard } from '../../src/pages/home/MissionCard';
import { TodayHero } from '../../src/pages/home/TodayHero';
import { StateFrame } from '../../src/ui/StateFrame';

describe('StateFrame offline with no saved copy', () => {
  it('offers «إعادة المحاولة», which calls onRetry', () => {
    const onRetry = vi.fn();
    render(
      <StateFrame state="offline" emptyText="" onRetry={onRetry}>
        <p>المحتوى</p>
      </StateFrame>,
    );
    expect(screen.getByText('لا نسخة محفوظة بعد')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('the home page parts that read on their own', () => {
  it('MissionCard: settings that could not be read offer a retry', () => {
    const onRetry = vi.fn();
    render(<MissionCard mission="" vision="" unavailable="error" onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('LateSection: a plan that could not be read offers a retry', () => {
    const onRetry = vi.fn();
    render(<LateSection items={[]} plan="unavailable" onTick={() => undefined} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('TodayHero', () => {
  it('with only abstain habits due it does not say «لا عادات مستحقة اليوم»', () => {
    render(<TodayHero done={0} due={0} others={2} />);
    expect(screen.queryByText('لا عادات مستحقة اليوم')).toBeNull();
    expect(screen.getByText('عادات اليوم كلها امتناع، ولا تُعدّ في الحلقة.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'عادة جديدة' })).toBeNull();
  });

  it('with nothing due at all it still says so and offers a new habit', () => {
    render(<TodayHero done={0} due={0} others={0} />);
    expect(screen.getByText('لا عادات مستحقة اليوم')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'عادة جديدة' })).toBeTruthy();
  });
});
