// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { api } from '../../src/api/client';
import { ConsentNotice } from '../../src/ai/ConsentDialog';
import { callAi, PROVIDER_LABELS, unwrapAi, useAi, type AiResult } from '../../src/ai/useAi';
import { coded, consent, consentRequired, grounded, json, stubServer } from '../helpers/ai-fixtures';

afterEach(() => {
  vi.unstubAllGlobals();
});

const ask = () => api.POST('/v1/ask', { body: { question: 'ما حالتي؟', range: '7d' } }).then(unwrapAi);

function Harness(props: { onResult(r: AiResult<unknown>): void; prompt?: boolean }) {
  const ai = useAi();
  return (
    <>
      <button type="button" onClick={() => void ai.run(ask, { prompt: props.prompt }).then(props.onResult)}>
        تشغيل
      </button>
      {ai.dialog}
    </>
  );
}

/** The ask route answers 403 until a consent was put, then a reply. */
function server(over: { provider?: 'anthropic' | 'deepseek' | 'groq' } = {}) {
  let granted = false;
  return stubServer({
    'GET /v1/ai/consent': () => json(consent({ provider: over.provider ?? 'anthropic' })),
    'PUT /v1/ai/consent': (call) => {
      granted = true;
      const body = call.body as { provider: string; personal_text: boolean };
      return json(consent({ provider: body.provider as 'anthropic', granted: true, personal_text: body.personal_text }));
    },
    'POST /v1/ask': () => (granted ? json(grounded()) : consentRequired()),
  });
}

describe('PROVIDER_LABELS', () => {
  it('names the three providers', () => {
    expect(PROVIDER_LABELS).toEqual({ anthropic: 'Anthropic', deepseek: 'DeepSeek', groq: 'Groq' });
  });
});

describe('callAi: what a call becomes', () => {
  it('ok: the value', async () => {
    expect(await callAi(async () => 5)).toEqual({ kind: 'ok', value: 5 });
  });

  it('403 ai_consent_required: consent_required', async () => {
    stubServer({ 'POST /v1/ask': () => consentRequired() });
    expect(await callAi(ask)).toEqual({ kind: 'consent_required' });
  });

  it('a 403 with another code is not a missing consent', async () => {
    stubServer({ 'POST /v1/ask': () => json({ detail: 'غير مسموح' }, 403) });
    expect((await callAi(ask)).kind).toBe('unavailable');
  });

  it('a failed network: offline', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    expect(await callAi(ask)).toEqual({ kind: 'offline' });
  });

  it('503 and 502: unavailable, with the words of the server', async () => {
    stubServer({ 'POST /v1/ask': () => json({ detail: 'الخدمة الذكية غير مفعّلة', errors: [{ loc: ['body'], type: 'ai_not_configured' }] }, 503) });
    // V3-10A: a 503 also carries the code of the server, so the assistant can tell «not open yet» apart
    expect(await callAi(ask)).toEqual({ kind: 'unavailable', message: 'الخدمة الذكية غير مفعّلة', code: 'ai_not_configured' });
  });

  it('422: refused, with the words of the server', async () => {
    stubServer({ 'POST /v1/ask': () => json({ detail: 'تعذّر الرد على هذا الطلب', errors: [{ loc: ['body'], type: 'ai_refusal' }] }, 422) });
    expect(await callAi(ask)).toEqual({ kind: 'refused', message: 'تعذّر الرد على هذا الطلب' });
  });
});

describe('the consent dialog', () => {
  it('names the provider, counts what is sent and keeps the personal-text key off', async () => {
    server();
    render(<Harness onResult={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findAllByText(/Anthropic/);
    expect(dialog.textContent).toContain('Anthropic');
    expect(within(within(dialog).getByRole('list', { name: 'ما يُرسل' })).getAllByRole('listitem')).toHaveLength(4);
    const personal = within(dialog).getByRole('checkbox', { name: /رسالتي/ }) as HTMLInputElement;
    expect(personal.checked).toBe(false);
  });

  it('names DeepSeek when that is the current provider', async () => {
    server({ provider: 'deepseek' });
    render(<Harness onResult={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findAllByText(/DeepSeek/);
  });

  it('names Groq when the server reports it for this account, and consents to Groq', async () => {
    const s = server({ provider: 'groq' });
    render(<Harness onResult={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findAllByText(/Groq/);
    expect(within(dialog).queryByText(/Anthropic/)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'موافقة' }));
    await waitFor(() => expect(s.of('PUT', '/v1/ai/consent')).toHaveLength(1));
    expect(s.of('PUT', '/v1/ai/consent')[0]?.body).toEqual({ provider: 'groq', personal_text: false });
  });

  it('«موافقة» puts the consent once, then repeats the original call once', async () => {
    const s = server();
    const onResult = vi.fn();
    render(<Harness onResult={onResult} />);
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findAllByText(/Anthropic/);
    expect(s.of('POST', '/v1/ask')).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'موافقة' }));
    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    expect(s.of('PUT', '/v1/ai/consent')).toHaveLength(1);
    expect(s.of('PUT', '/v1/ai/consent')[0]?.body).toEqual({ provider: 'anthropic', personal_text: false });
    expect(s.of('POST', '/v1/ask')).toHaveLength(2);
    expect(onResult.mock.calls[0]?.[0]).toMatchObject({ kind: 'ok' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the personal-text key, once turned on, goes with the consent', async () => {
    const s = server();
    render(<Harness onResult={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findAllByText(/Anthropic/);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /رسالتي/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'موافقة' }));
    await waitFor(() => expect(s.of('PUT', '/v1/ai/consent')).toHaveLength(1));
    expect(s.of('PUT', '/v1/ai/consent')[0]?.body).toEqual({ provider: 'anthropic', personal_text: true });
  });

  it('«ليس الآن» calls nothing and the caller is told the consent is missing', async () => {
    const s = server();
    const onResult = vi.fn();
    render(<Harness onResult={onResult} />);
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findAllByText(/Anthropic/);
    const before = s.calls.length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'ليس الآن' }));
    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    expect(onResult.mock.calls[0]?.[0]).toEqual({ kind: 'consent_required' });
    expect(s.calls.length).toBe(before);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('with prompt: false no dialog opens and nothing else is called', async () => {
    const s = server();
    const onResult = vi.fn();
    render(<Harness onResult={onResult} prompt={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    expect(onResult.mock.calls[0]?.[0]).toEqual({ kind: 'consent_required' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(s.of('GET', '/v1/ai/consent')).toHaveLength(0);
  });
});

describe('409 provider_mismatch', () => {
  it('says the provider changed, shows the new name, and a second «موافقة» puts the new provider', async () => {
    let provider: 'anthropic' | 'deepseek' = 'anthropic';
    let granted = false;
    const s = stubServer({
      'GET /v1/ai/consent': () => json(consent({ provider })),
      'PUT /v1/ai/consent': (call) => {
        const body = call.body as { provider: string; personal_text: boolean };
        if (body.provider !== 'deepseek') {
          provider = 'deepseek'; // the server's provider changed while the dialog was open
          return coded(409, 'المزوّد المذكور ليس المزوّد الحالي', 'provider_mismatch');
        }
        granted = true;
        return json(consent({ provider: 'deepseek', granted: true }));
      },
      'POST /v1/ask': () => (granted ? json(grounded()) : consentRequired()),
    });
    const onResult = vi.fn();
    render(<Harness onResult={onResult} />);
    fireEvent.click(screen.getByRole('button', { name: 'تشغيل' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findAllByText(/Anthropic/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'موافقة' }));
    expect((await within(dialog).findAllByText(/DeepSeek/)).length).toBeGreaterThan(0);
    expect(within(dialog).getByRole('alert').textContent).toContain('المزوّد تغيّر');
    expect(onResult).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'موافقة' }));
    await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
    const puts = s.of('PUT', '/v1/ai/consent').map((c) => (c.body as { provider: string }).provider);
    expect(puts).toEqual(['anthropic', 'deepseek']);
    expect(onResult.mock.calls[0]?.[0]).toMatchObject({ kind: 'ok' });
  });
});

describe('ConsentNotice', () => {
  it('says the AI is stopped until the consent, with a button that asks for it', () => {
    const onEnable = vi.fn();
    render(<ConsentNotice onEnable={onEnable} />);
    expect(screen.getByText('الذكاء الاصطناعي متوقف حتى الموافقة')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'تفعيل الذكاء الاصطناعي' }));
    expect(onEnable).toHaveBeenCalledTimes(1);
  });
});
