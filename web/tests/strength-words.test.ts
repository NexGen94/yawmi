import { afterEach, describe, expect, it } from 'vitest';

import { strengthWords } from '../src/habits/strength-words';
import { setDigits } from '../src/lib/format';

afterEach(() => setDigits('latn'));

describe('strength words (input in [0, 1], percent = round(s × 100))', () => {
  it.each([
    [0.85, 'ثابتة بنسبة 85%'],
    [0.849, 'ثابتة بنسبة 85%'],
    [1, 'ثابتة بنسبة 100%'],
    [0.84, 'قوية بنسبة 84%'],
    [0.7, 'قوية بنسبة 70%'],
    [0.69, 'تتقوّى بنسبة 69%'],
    [0.5, 'تتقوّى بنسبة 50%'],
    [0.49, 'تتشكّل بنسبة 49%'],
    [0.01, 'تتشكّل بنسبة 1%'],
    [0.004, 'جديدة: تتكوّن مع الأيام'],
    [0, 'جديدة: تتكوّن مع الأيام'],
  ])('%f reads «%s»', (s, words) => {
    expect(strengthWords(s)).toBe(words);
  });

  it('follows the digits setting: Arabic-Indic digits when the person chose them', () => {
    setDigits('arab');
    expect(strengthWords(0.85)).toBe('ثابتة بنسبة ٨٥٪');
    expect(strengthWords(0.01)).toBe('تتشكّل بنسبة ١٪');
  });

  it('never says «ضعيف», at any strength', () => {
    for (let i = 0; i <= 100; i += 1) expect(strengthWords(i / 100)).not.toContain('ضعيف');
  });

  it('clamps what is out of range instead of printing it', () => {
    expect(strengthWords(-0.2)).toBe('جديدة: تتكوّن مع الأيام');
    expect(strengthWords(1.4)).toBe('ثابتة بنسبة 100%');
    expect(strengthWords(Number.NaN)).toBe('جديدة: تتكوّن مع الأيام');
  });
});
