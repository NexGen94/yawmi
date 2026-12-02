// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DaySummary, type SummaryInsight } from '../src/pages/home/DaySummary';

// Two lines hidden one after the other, then taken back out of order: each note's «تراجع» changes
// that line alone and never brings the other one back.

const A = 'السطر الأول.';
const B = 'السطر الثاني.';
const insight: SummaryInsight = { kicker: 'رؤية الصباح', lines: [A, B], question: null, sourceCount: 2, cards: [], days: [] };

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const hideOf = (line: string): HTMLElement =>
  within(screen.getByText(line).closest('.ai-line') as HTMLElement).getByRole('button', { name: /إخفاء/ });

describe('DaySummary: hiding two lines and undoing the first', () => {
  it('«تراجع» of the older note restores its line and keeps the later one hidden', async () => {
    const notes: { undo(): void }[] = [];
    render(
      <DaySummary
        morning={undefined}
        evening={undefined}
        insight={insight}
        day="2026-11-10"
        onNote={(note) => {
          if (note) notes.push(note);
        }}
      />,
    );
    fireEvent.click(hideOf(A));
    fireEvent.click(hideOf(B));
    expect(screen.queryByText(A)).toBeNull();
    expect(screen.queryByText(B)).toBeNull();
    // the older note first: the page keeps only the latest, but a stale closure would still be callable
    await act(() => notes[0]?.undo());
    expect(screen.queryByText(A)).not.toBeNull();
    expect(screen.queryByText(B)).toBeNull();
    // and what is stored on the device agrees with what is on the screen
    const stored = localStorage.getItem('yawmi.ai-hidden') ?? '';
    expect(stored).toContain('رؤية الصباح');
    expect(JSON.parse(stored)).toHaveLength(1);
  });
});
