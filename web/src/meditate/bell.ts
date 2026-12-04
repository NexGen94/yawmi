// The meditation bell: a short bowl-like tone from WebAudio, no audio file. Like the breath cue it is off
// until the person turns it on and the browser never plays it by itself: the context is made only by
// `prime()`, which the click that starts the session (or turns the sound on) calls.
//
// Unlike the breath cue, every stroke of a session is placed ahead on the audio clock (`schedule`), so the
// sound never waits for a page timer: a hidden tab or a locked phone throttles timers to about one a
// minute, and a bell that comes late is a wrong bell. `cancel()` takes back the strokes not yet played
// (the end, the mute). Without WebAudio every call does nothing, and none can stop a session.

import { contextClass } from '../breath/sound';

/** One moment of the session: when (wall-clock milliseconds) and how many strokes (two at the end). */
export interface Stroke {
  atMs: number;
  count: number;
}

export interface Bell {
  /** Makes (or wakes) the audio context. Call it inside a click. */
  prime(): void;
  /** Places the strokes ahead, replacing any placed before. Moments already past are left out. */
  schedule(strokes: readonly Stroke[]): void;
  /** Stops every stroke not yet played or still ringing. */
  cancel(): void;
  close(): void;
}

const BASE_HZ = 392;
/** A fundamental and three inharmonic partials, each fading at its own pace (about three seconds in all). */
const PARTIALS: readonly [ratio: number, gain: number, decay: number][] = [
  [1, 0.5, 3.2],
  [2, 0.2, 2.2],
  [2.76, 0.12, 1.6],
  [5.4, 0.05, 0.9],
];
const OUT_GAIN = 0.3;

interface Placed {
  oscillators: OscillatorNode[];
  out: GainNode;
}

export function createBell(): Bell {
  let context: AudioContext | null = null;
  let placed: Placed[] = [];

  const stroke = (ctx: AudioContext, at: number): void => {
    const out = ctx.createGain();
    out.gain.value = OUT_GAIN;
    out.connect(ctx.destination);
    const oscillators: OscillatorNode[] = [];
    for (const [ratio, gain, decay] of PARTIALS) {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = BASE_HZ * ratio;
      env.gain.setValueAtTime(0.0001, at);
      env.gain.exponentialRampToValueAtTime(gain, at + 0.008);
      env.gain.exponentialRampToValueAtTime(0.0001, at + decay);
      osc.connect(env);
      env.connect(out);
      osc.start(at);
      osc.stop(at + decay + 0.05);
      oscillators.push(osc);
    }
    placed.push({ oscillators, out });
  };

  const cancel = (): void => {
    for (const item of placed) {
      for (const osc of item.oscillators) {
        try {
          osc.stop();
        } catch {
          // already stopped
        }
      }
      try {
        item.out.disconnect();
      } catch {
        // already gone
      }
    }
    placed = [];
  };

  return {
    prime() {
      try {
        if (context === null || context.state === 'closed') {
          const Ctor = contextClass();
          if (Ctor === undefined) return;
          context = new Ctor();
        }
        if (context.state === 'suspended') void context.resume().catch(() => undefined);
      } catch {
        context = null;
      }
    },
    schedule(strokes) {
      cancel();
      const ctx = context;
      if (ctx === null || ctx.state === 'closed') return;
      try {
        const now = Date.now();
        const base = ctx.currentTime;
        for (const s of strokes) {
          if (s.atMs < now - 50) continue;
          for (let i = 0; i < s.count; i++) stroke(ctx, base + Math.max(0.02, (s.atMs - now) / 1000) + i);
        }
      } catch {
        // no sound: the marks on the line carry the bell
      }
    },
    cancel,
    close() {
      cancel();
      const current = context;
      context = null;
      if (current !== null) void current.close().catch(() => undefined);
    },
  };
}
