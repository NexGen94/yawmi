// Where «بدء تركيز» of the morning leads (V3-05, plan 3.2): the focus page with the minutes the morning planned,
// so the session starts as long as was decided. The one place that builds the link: once V3-02's `beginFocus`
// is on main, the morning's start can call it from here.

/** `/focus?minutes=N` with the planned minutes, or `/focus` as it is without a figure. */
export function focusHref(minutes: number | null): string {
  return minutes === null ? '/focus' : `/focus?minutes=${minutes}`;
}
