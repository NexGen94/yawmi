// @vitest-environment happy-dom
// V2-P7: the thread is its own chunk. A chunk that cannot be fetched says so with «إعادة المحاولة», and the
// retry fetches it again (a failed fetch is not kept).
import { fireEvent, render, screen } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';

const chunk = vi.hoisted(() => ({ fail: true, fetched: 0 }));
vi.mock('../../src/notes-thread/NotesThread', () => {
  chunk.fetched += 1;
  if (chunk.fail) throw new Error('Failed to fetch dynamically imported module');
  return { NotesThread: () => <p>الخيط نفسه</p> };
});

import { NotesThreadMount } from '../../src/notes-thread';

describe('the mount of the notes thread', () => {
  it('a chunk that cannot be fetched says so; «إعادة المحاولة» fetches it again and draws the thread', async () => {
    render(<NotesThreadMount kind="habit" item="h_read" />);
    expect(await screen.findByText('تعذّر تحميل الملاحظات.')).toBeTruthy();
    chunk.fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(await screen.findByText('الخيط نفسه')).toBeTruthy();
    expect(chunk.fetched).toBe(2);
  });
});
