// @vitest-environment happy-dom
// V3-03 review: the live account-deletion dialog (PrivacySection) holds its typed word in the page, not in the
// dialog, and clears it in its own close(). However the dialog is dismissed (the cancel button, the close button,
// Escape, a click on the backdrop), opening it again must show an empty field and a confirm button that is off:
// a word typed for one dialog must never make the next one a single click from deleting the account.
// Not red-first: the page's close() already did this; the test pins it for all four ways out.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PrivacySection } from '../../src/pages/settings/PrivacySection';
import { closeDb } from '../../src/sync/outbox';
import { loadScope } from '../../src/sync/scope';

vi.mock('@supabase/auth-js', () => ({ GoTrueClient: class {} }));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    throw new TypeError(`unexpected ${String(input)}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
});

const open = async (): Promise<HTMLElement> => {
  fireEvent.click(screen.getByRole('button', { name: 'حذف الحساب' }));
  return screen.findByRole('dialog');
};

const ways: Array<[string, (dialog: HTMLElement) => void]> = [
  ['the cancel button', (dialog) => fireEvent.click(within(dialog).getByRole('button', { name: 'إلغاء' }))],
  ['the close button of the head', (dialog) => fireEvent.click(within(dialog).getByRole('button', { name: 'إغلاق' }))],
  ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
  ['a click on the backdrop', () => fireEvent.click(document.querySelector('[data-layer-backdrop]') as HTMLElement)],
];

describe('the account-deletion dialog forgets the typed word', () => {
  it.each(ways)('after %s: reopened, the field is empty and «حذف الحساب نهائياً» is off', async (_name, dismiss) => {
    render(<PrivacySection online />);
    let dialog = await open();
    fireEvent.input(within(dialog).getByLabelText(/كتابة كلمة/), { target: { value: 'حذف' } });
    expect((within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }) as HTMLButtonElement).disabled).toBe(false);
    dismiss(dialog);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    dialog = await open();
    expect((within(dialog).getByLabelText(/كتابة كلمة/) as HTMLInputElement).value).toBe('');
    expect((within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }) as HTMLButtonElement).disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
