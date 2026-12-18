// @vitest-environment happy-dom
// SEC-5 round 6 (code review of 9e4ca9f, SHOULD): the consent dialog that a missing consent opens puts the
// consent (and the personal-text choice) on an account. A dialog left open on a page that outlived its
// person (held: the session ended here or another tab moved the person; or B signed in over it in this tab)
// must put nothing on the next person's account: no PUT, no refresh, and the question that waited ends with
// the consent still missing.
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { api } from '../../src/api/client';
import { type AiResult, unwrapAi, useAi } from '../../src/ai/useAi';
import { closeDb } from '../../src/sync/outbox';
import { endScope, loadScope, setCurrentUser } from '../../src/sync/scope';
import { consent, consentRequired, grounded, json, stubServer, type Handler } from '../helpers/ai-fixtures';
import { freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

const ask = () => api.POST('/v1/ask', { body: { question: 'ما حالتي؟', range: '7d' } }).then(unwrapAi);

function Harness(props: { onResult(r: AiResult<unknown>): void }) {
  const ai = useAi();
  return (
    <>
      <button type="button" onClick={() => void ai.run(ask).then(props.onResult)}>
        تشغيل
      </button>
      {ai.dialog}
    </>
  );
}

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
});

afterEach(() => {
  closeDb();
  clearAccessToken();
  localStorage.clear();
  loadScope();
  vi.unstubAllGlobals();
});

/** The ask route answers 403 until a consent was put. The shared cookie is B's: a refresh hands out B's token. */
function serve(over: Record<string, Handler> = {}) {
  return stubServer({
    'GET /v1/ai/consent': () => json(consent()),
    'PUT /v1/ai/consent': () => json(consent({ granted: true })),
    'POST /v1/ask': () => consentRequired(),
    'POST /v1/auth/refresh': () => json({ access_token: tokenFor(USER_B) }),
    ...over,
  });
}

async function openDialog(onResult: (r: AiResult<unknown>) => void) {
  render(<Harness onResult={onResult} />);
  fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findAllByText(/Anthropic/);
  return dialog;
}

describe('a consent dialog left open on a page that outlived its person', () => {
  it('B signed in over the page in this tab: «موافقة» puts nothing, and the question ends without a consent', async () => {
    const s = serve();
    const onResult = vi.fn();
    const dialog = await openDialog(onResult);

    await act(async () => {
      setCurrentUser(USER_B);
      setAccessToken(tokenFor(USER_B));
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'موافقة' }));

    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    expect(onResult.mock.calls[0]?.[0]).toEqual({ kind: 'consent_required' });
    expect(s.of('PUT', '/v1/ai/consent')).toHaveLength(0);
    expect(s.of('POST', '/v1/ask')).toHaveLength(1); // the question was not repeated either
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a held page (its own session ended): «موافقة» puts nothing and asks no refresh', async () => {
    const s = serve();
    const onResult = vi.fn();
    const dialog = await openDialog(onResult);

    await act(async () => endScope());
    clearAccessToken();
    fireEvent.click(within(dialog).getByRole('button', { name: 'موافقة' }));

    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    expect(onResult.mock.calls[0]?.[0]).toEqual({ kind: 'consent_required' });
    expect(s.of('PUT', '/v1/ai/consent')).toHaveLength(0);
    expect(s.of('POST', '/v1/auth/refresh')).toHaveLength(0);
    expect(s.of('POST', '/v1/ask')).toHaveLength(1);
  });

  it("the token that expired while the dialog stood is not replaced by B's: the PUT is not replayed", async () => {
    let puts = 0;
    const s = serve({
      'PUT /v1/ai/consent': () => {
        puts += 1;
        return puts === 1 ? json({ detail: 'expired' }, 401) : json(consent({ granted: true }));
      },
    });
    const onResult = vi.fn();
    const dialog = await openDialog(onResult);

    fireEvent.click(within(dialog).getByRole('button', { name: 'موافقة' }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('تعذّر حفظ الموافقة'));
    expect(s.of('PUT', '/v1/ai/consent')).toHaveLength(1);
    expect(onResult).not.toHaveBeenCalled(); // the dialog stays, so the person may try again
  });

  it("the dialog's read of the provider, held while B signs in over the page, does not show A's provider (V3-12)", async () => {
    let release!: (r: Response) => void;
    const held = new Promise<Response>((resolve) => (release = resolve));
    serve({ 'GET /v1/ai/consent': () => held });
    render(<Harness onResult={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    const dialog = await screen.findByRole('dialog');

    await act(async () => {
      setCurrentUser(USER_B);
      setAccessToken(tokenFor(USER_B));
    });
    await act(async () => {
      release(json(consent()));
      await held;
      await new Promise((resolve) => setTimeout(resolve, 20)); // the reply's body is read and handled
    });

    expect(within(dialog).queryAllByText(/Anthropic/)).toHaveLength(0);
    expect((within(dialog).getByRole('button', { name: 'موافقة' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("control: the same held read, with the person still in force, shows the provider (so the test above reads a drop)", async () => {
    let release!: (r: Response) => void;
    const held = new Promise<Response>((resolve) => (release = resolve));
    serve({ 'GET /v1/ai/consent': () => held });
    render(<Harness onResult={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    const dialog = await screen.findByRole('dialog');

    await act(async () => {
      release(json(consent()));
      await held;
      await new Promise((resolve) => setTimeout(resolve, 20)); // the same wait as the test above, and no longer
    });

    expect(within(dialog).queryAllByText(/Anthropic/).length).toBeGreaterThan(0);
    expect((within(dialog).getByRole('button', { name: 'موافقة' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('control: with the person still in force «موافقة» puts the consent and repeats the question', async () => {
    let granted = false;
    const s = serve({
      'PUT /v1/ai/consent': () => {
        granted = true;
        return json(consent({ granted: true }));
      },
      'POST /v1/ask': () => (granted ? json(grounded()) : consentRequired()),
      'POST /v1/auth/refresh': () => json({ access_token: tokenFor(USER_A) }),
    });
    const onResult = vi.fn();
    const dialog = await openDialog(onResult);

    fireEvent.click(within(dialog).getByRole('button', { name: 'موافقة' }));

    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    expect(s.of('PUT', '/v1/ai/consent')).toHaveLength(1);
    expect(onResult.mock.calls[0]?.[0]).toMatchObject({ kind: 'ok' });
  });
});
