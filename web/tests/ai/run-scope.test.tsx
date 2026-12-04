// @vitest-environment happy-dom
// SEC-7 (round 8 item 2): `useAi.run` takes its ticket at the question. If the person changed while the first
// call was out (a pairing or a switch in this tab), the reply of A's call is not handed to the caller, and the
// consent dialog does not open for B: the caller gets `consent_required`, which each caller already shows.
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { api } from '../../src/api/client';
import { type AiResult, unwrapAi, useAi } from '../../src/ai/useAi';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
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

/** `POST /v1/ask` waits until `answer` is called. */
function serveHeldAsk(extra: Record<string, Handler> = {}) {
  let release!: (response: Response) => void;
  const held = new Promise<Response>((resolve) => (release = resolve));
  const server = stubServer({
    'POST /v1/ask': () => held,
    'GET /v1/ai/consent': () => json(consent()),
    ...extra,
  });
  return { server, answer: release };
}
const becomeB = (): void => {
  setCurrentUser(USER_B);
  setAccessToken(tokenFor(USER_B));
};

describe('an AI question whose person changes while it is out', () => {
  it("A's reply is not handed to the caller: it gets consent_required", async () => {
    const { server, answer } = serveHeldAsk();
    const onResult = vi.fn();
    render(<Harness onResult={onResult} />);
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    await waitFor(() => expect(server.of('POST', '/v1/ask')).toHaveLength(1));

    await act(async () => becomeB());
    answer(json(grounded()));

    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    expect(onResult.mock.calls[0]?.[0]).toEqual({ kind: 'consent_required' });
  });

  it('a missing consent opens no dialog for B, and no consent is read', async () => {
    const { server, answer } = serveHeldAsk();
    const onResult = vi.fn();
    render(<Harness onResult={onResult} />);
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    await waitFor(() => expect(server.of('POST', '/v1/ask')).toHaveLength(1));

    await act(async () => becomeB());
    answer(consentRequired());

    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    expect(onResult.mock.calls[0]?.[0]).toEqual({ kind: 'consent_required' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(server.of('GET', '/v1/ai/consent')).toHaveLength(0);
  });

  it('control: with A in force the reply comes back as ok', async () => {
    const { server, answer } = serveHeldAsk();
    const onResult = vi.fn();
    render(<Harness onResult={onResult} />);
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    await waitFor(() => expect(server.of('POST', '/v1/ask')).toHaveLength(1));

    answer(json(grounded()));

    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    expect(onResult.mock.calls[0]?.[0]).toMatchObject({ kind: 'ok' });
  });
});
