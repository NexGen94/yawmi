/** A thin line that fills from the start side by the share of the session spent, with a tick for each
 *  interval bell (a passed tick takes the accent). It is drawn, not announced: the label says it in words.
 *  Nothing on it breathes or pulses; under `prefers-reduced-motion` it does not even animate its fill. */
export function StillLine({ p, marks, label }: { p: number; marks: readonly number[]; label: string }) {
  const share = Math.max(0, Math.min(1, Number.isFinite(p) ? p : 0));
  return (
    <div class="med-line" role="img" aria-label={label} style={{ '--p': String(share) }}>
      <span class="med-track" />
      <span class="med-fill" />
      {marks.map((mark) => (
        <i key={mark} class={share >= mark ? 'med-tick med-tick-on' : 'med-tick'} style={{ '--at': String(mark) }} />
      ))}
    </div>
  );
}
