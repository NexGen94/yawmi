// @vitest-environment happy-dom
// The cards of the home board whose code comes as a chunk (V2-P2): a chunk that arrives stays (no flash on a second
// drawing), one that cannot be fetched says so on its card with a retry and raises no unhandled rejection, and the
// placeholder keeps the card's heading.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { chunkOf, useChunk } from '../../src/pages/home/LazyCards';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.doUnmock('../../src/pages/home/DaySummary');
  vi.resetModules();
});

function Probe({ chunk }: { chunk: ReturnType<typeof chunkOf<{ word: string }>> }) {
  const { state, retry } = useChunk(chunk);
  if (state.status === 'ready') return <p>{state.module.word}</p>;
  if (state.status === 'failed') return <button onClick={retry}>again</button>;
  return <p>loading</p>;
}

describe('home chunks', () => {
  it('a chunk that arrived is there at once the next time it is drawn', async () => {
    const chunk = chunkOf(() => Promise.resolve({ word: 'here' }));
    const first = render(<Probe chunk={chunk} />);
    expect(await screen.findByText('here')).toBeTruthy();
    first.unmount();
    render(<Probe chunk={chunk} />);
    expect(screen.queryByText('loading')).toBeNull();
    expect(screen.getByText('here')).toBeTruthy();
  });

  it('a chunk that cannot be fetched shows the failure, and the retry asks again (a failure is not remembered)', async () => {
    const load = vi.fn<() => Promise<{ word: string }>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ word: 'back' });
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    render(<Probe chunk={chunkOf(load)} />);
    fireEvent.click(await screen.findByRole('button', { name: 'again' }));
    expect(await screen.findByText('back')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('the summary card keeps its heading while its code is on the way, and says so with a retry when it never comes', async () => {
    vi.resetModules();
    vi.doMock('../../src/pages/home/DaySummary', () => {
      throw new Error('chunk load failed');
    });
    const { LazyDaySummary: Fresh } = await import('../../src/pages/home/LazyCards');
    render(<Fresh morning={undefined} evening={undefined} insight={null} numbers={{ done: 0, due: 0 }} />);
    expect(screen.getByRole('region', { name: 'ملخص اليوم' })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('تعذّر تحميل هذه البطاقة'));
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'ملخص اليوم' })).toBeTruthy();
  });
});

