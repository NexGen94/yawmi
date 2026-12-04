import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBell } from '../../src/meditate/bell';
import { bellMarks } from '../../src/meditate/config';

// A fake WebAudio: it counts the contexts made and the oscillators started, with the audio time of each.
let contexts = 0;
let starts: number[] = [];
let stops = 0;

class FakeContext {
  state = 'suspended';
  currentTime = 100;
  destination = {};
  constructor() {
    contexts += 1;
  }
  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
  createGain() {
    return {
      gain: { value: 1, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }
  createOscillator() {
    return {
      type: 'sine',
      frequency: { value: 0 },
      connect: vi.fn(),
      start: (at: number) => starts.push(at),
      stop: () => {
        stops += 1;
      },
    };
  }
}

const NOW = Date.parse('2026-11-10T09:00:00Z');

beforeEach(() => {
  contexts = 0;
  starts = [];
  stops = 0;
  vi.stubGlobal('AudioContext', FakeContext);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the meditation bell', () => {
  it('makes no context until prime(), and places nothing before it', () => {
    const bell = createBell();
    bell.schedule([{ atMs: NOW + 1000, count: 1 }]);
    expect(contexts).toBe(0);
    expect(starts).toEqual([]);
  });

  it('places every stroke ahead on the audio clock: the offset from now, a second apart for the two of the end', () => {
    const bell = createBell();
    bell.prime();
    bell.schedule([
      { atMs: NOW + 2000, count: 1 },
      { atMs: NOW + 600_000, count: 2 },
    ]);
    // four partials a stroke: the first at 100 + 2, the end's two at 100 + 600 and 100 + 601
    const firsts = [...new Set(starts.map((s) => Math.round(s)))];
    expect(firsts).toEqual([102, 700, 701]);
  });

  it('leaves out a moment already past, and a new schedule replaces the old one', () => {
    const bell = createBell();
    bell.prime();
    bell.schedule([{ atMs: NOW - 5000, count: 1 }]);
    expect(starts).toEqual([]);
    bell.schedule([{ atMs: NOW + 1000, count: 1 }]);
    const placed = starts.length;
    bell.schedule([{ atMs: NOW + 1000, count: 1 }]);
    expect(stops).toBeGreaterThan(0); // the first set was taken back
    expect(starts.length).toBe(placed * 2);
  });

  it('cancel() takes back what was placed (the mute, an early end)', () => {
    const bell = createBell();
    bell.prime();
    bell.schedule([{ atMs: NOW + 1000, count: 1 }]);
    const before = stops;
    bell.cancel();
    expect(stops).toBeGreaterThan(before);
  });

  it('without WebAudio every call does nothing and none throws', () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    const bell = createBell();
    expect(() => {
      bell.prime();
      bell.schedule([{ atMs: NOW + 1000, count: 1 }]);
      bell.cancel();
      bell.close();
    }).not.toThrow();
  });
});

describe('the interval marks', () => {
  it('none gives none; the half is the middle of two minutes or more; every 5 needs more than five minutes', () => {
    expect(bellMarks(10, 'none')).toEqual([]);
    expect(bellMarks(10, 'half')).toEqual([300]);
    expect(bellMarks(1, 'half')).toEqual([]);
    expect(bellMarks(5, 'every5')).toEqual([]);
    expect(bellMarks(20, 'every5')).toEqual([300, 600, 900]);
  });
});
