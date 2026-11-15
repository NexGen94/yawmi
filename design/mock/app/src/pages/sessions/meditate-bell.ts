/* The meditation bell (R14): a short real tone made in the browser with Web Audio.
   - `unlock()` is called from the user's click («بدء التأمل», «بدء الآن», the sound switches): browsers
     allow an audio context only after a gesture.
   - `schedule(plan)` places EVERY stroke of the session ahead of time on the audio context's own clock
     (start, interval bells, the two strokes of the end), so the sound never depends on a page timer
     (timers are throttled to about once a minute in a hidden tab).
   - `cancel()` stops the strokes not yet played (early end, mute); `release()` suspends the context a
     few seconds after a session ends (the last stroke rings out first).
   Every call is wrapped: a browser without audio stays silent and never throws. */

type AudioCtor = typeof AudioContext
let ctx: AudioContext | null = null
let pending: { osc: OscillatorNode[]; out: GainNode }[] = []
let releaseTimer = 0

/** One stroke at audio time `at`: a small bowl, a fundamental and three inharmonic partials, each
 *  fading at its own pace (about 3 seconds in all). */
function stroke(c: AudioContext, at: number) {
  const out = c.createGain()
  out.gain.value = 0.42
  out.connect(c.destination)
  const partials: [number, number, number][] = [[1, 0.5, 3.2], [2.0, 0.2, 2.2], [2.76, 0.12, 1.6], [5.4, 0.05, 0.9]]
  const osc: OscillatorNode[] = []
  for (const [ratio, gain, decay] of partials) {
    const o = c.createOscillator()
    const g = c.createGain()
    o.type = 'sine'
    o.frequency.value = 392 * ratio
    g.gain.setValueAtTime(0.0001, at)
    g.gain.exponentialRampToValueAtTime(gain, at + 0.008)
    g.gain.exponentialRampToValueAtTime(0.0001, at + decay)
    o.connect(g)
    g.connect(out)
    o.start(at)
    o.stop(at + decay + 0.05)
    osc.push(o)
  }
  pending.push({ osc, out })
}

export const bell = {
  unlock() {
    try {
      window.clearTimeout(releaseTimer)
      const C: AudioCtor | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext
      if (!C) return
      if (!ctx || ctx.state === 'closed') ctx = new C()
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    } catch {
      ctx = null
    }
  },
  /** Whether a context exists (created from a click): a demo entry opened without one stays silent. */
  ready() { return !!ctx && ctx.state !== 'closed' },
  /** Replaces the scheduled strokes with `plan`: wall-clock times (ms) and how many strokes (two a
   *  second apart at the end). Times already past are skipped. */
  schedule(plan: { at: number; strokes: number }[]) {
    bell.cancel()
    try {
      if (!ctx || ctx.state === 'closed') return
      window.clearTimeout(releaseTimer)
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
      const now = Date.now()
      const base = ctx.currentTime
      for (const p of plan) {
        if (p.at < now - 50) continue
        for (let i = 0; i < p.strokes; i++) stroke(ctx, base + Math.max(0.02, (p.at - now) / 1000) + i)
      }
    } catch {
      /* no audio: the bell marks and the announcements carry the bell */
    }
  },
  /** Stops every stroke not yet played (or still ringing). */
  cancel() {
    for (const p of pending) {
      for (const o of p.osc) { try { o.stop() } catch { /* already stopped */ } }
      try { p.out.disconnect() } catch { /* gone */ }
    }
    pending = []
  },
  /** The session is over: let the last stroke ring out, then suspend the context. */
  release(afterMs = 4000) {
    window.clearTimeout(releaseTimer)
    releaseTimer = window.setTimeout(() => {
      pending = []
      try { if (ctx && ctx.state === 'running') void ctx.suspend().catch(() => {}) } catch { /* no audio */ }
    }, afterMs)
  },
}

export function vibrate(pattern: number | number[]) {
  try { navigator.vibrate?.(pattern) } catch { /* not supported */ }
}
