/** A day the test server's own data fills, for the sweeps that need a populated calendar.
 *
 *  The seed of `api/tools/e2e_server.py` is relative to the day the server starts: its habits begin
 *  today, and its milestones sit at today minus 2, 5 and 9 days. The suite shares one database across
 *  its projects and some specs move the seed: goal-edit moves the late milestone (today minus 2) to a
 *  day of its own, so by the phone project it is no longer there. The done milestone of today minus 5
 *  is never touched, so the calendar's sweeps point at that day, in the person's own zone (Riyadh, as
 *  the project config pins): it holds that milestone, and the agenda from it reaches today, with both
 *  habits of the project. The keyboard journeys keep a fixed day: they need no items. */
export function seededDay(now: number = Date.now()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now - 5 * 86_400_000);
  return parts;
}
