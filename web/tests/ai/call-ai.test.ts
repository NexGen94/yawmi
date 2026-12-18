import { describe, expect, it } from 'vitest';

import { UNAVAILABLE_TEXT } from '../../src/ai/guard';
import { AI_QUOTA_EXCEEDED, AI_RATE_LIMITED, AiHttpError, callAi } from '../../src/ai/useAi';

const refuse = (status: number, detail?: string, code?: string) => () => Promise.reject(new AiHttpError(status, detail, code));

describe('callAi and the limits of the AI meter', () => {
  it('names the two codes of the server', () => {
    expect(AI_QUOTA_EXCEEDED).toBe('ai_quota_exceeded');
    expect(AI_RATE_LIMITED).toBe('ai_rate_limited');
  });

  it('a 429 with one of the two codes is «limited» and carries the text of the server', async () => {
    expect(await callAi(refuse(429, 'نص الخادم', AI_QUOTA_EXCEEDED))).toEqual({ kind: 'limited', message: 'نص الخادم' });
    expect(await callAi(refuse(429, 'نص آخر', AI_RATE_LIMITED))).toEqual({ kind: 'limited', message: 'نص آخر' });
  });

  it('a limited call without words falls back to the usual text', async () => {
    expect(await callAi(refuse(429, undefined, AI_QUOTA_EXCEEDED))).toEqual({ kind: 'limited', message: UNAVAILABLE_TEXT });
  });

  it('any other 429 (the edge\'s own plain-text body: no detail, no code) stays «unavailable» (guard)', async () => {
    expect(await callAi(refuse(429))).toEqual({ kind: 'unavailable', message: UNAVAILABLE_TEXT });
    expect(await callAi(refuse(429, 'Too Many Requests', 'something_else'))).toEqual({ kind: 'unavailable', message: 'Too Many Requests' });
  });

  it('the other codes keep their meaning: a 403 consent, a 422 refusal, a 502 unavailable (guard)', async () => {
    expect(await callAi(refuse(403, 'x', 'ai_consent_required'))).toEqual({ kind: 'consent_required' });
    expect(await callAi(refuse(422, 'رفض'))).toEqual({ kind: 'refused', message: 'رفض' });
    expect(await callAi(refuse(502, 'تعذّر'))).toEqual({ kind: 'unavailable', message: 'تعذّر' });
  });

  it('a 502 that carries one of the two codes is not «limited»', async () => {
    expect((await callAi(refuse(502, 'x', AI_QUOTA_EXCEEDED))).kind).toBe('unavailable');
  });

  // V3-10A: the assistant tells «not open to this account yet» (503 ai_not_configured, D-168) apart from a passing failure
  it('a 503 keeps the code of the server beside its words; other statuses do not carry one', async () => {
    expect(await callAi(refuse(503, 'الخدمة الذكية غير مفعّلة', 'ai_not_configured'))).toEqual({
      kind: 'unavailable',
      message: 'الخدمة الذكية غير مفعّلة',
      code: 'ai_not_configured',
    });
    expect(await callAi(refuse(503, undefined, 'ai_disabled'))).toEqual({ kind: 'unavailable', message: UNAVAILABLE_TEXT, code: 'ai_disabled' });
    expect(await callAi(refuse(502, 'x', 'ai_not_configured'))).not.toHaveProperty('code');
  });
});
