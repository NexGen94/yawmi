/* A time of day typed in a sentence, for both quick adds (the command palette and the tasks page): «4م» ·
   «4 م» · «9 ص» · «الساعة 9 ص» · «10:30» · «7:15 مساءً». Pure and shared, so the two parsers say the same.
   It reads normalised tokens (Latin digits, no marks, ا for every alef, ه for ة) and answers the number of
   tokens it used and the time as «HH:MM» (24 hours). A bare «9» or «الساعة 9» with no ص/م and no colon is NOT
   a time: it could be anything, so nothing is guessed in silence. */
export interface TimeHit { len: number; hhmm: string }

const AM = new Set(['ص', 'صباحا', 'فجرا'])
const PM = new Set(['م', 'مساء', 'ظهرا', 'عصرا', 'ليلا'])
const pad = (n: number) => String(n).padStart(2, '0')

export function timeAt(n: string[], i: number): TimeHit | undefined {
  const w = n[i]
  if (!w) return undefined
  // «الساعة» leads into a time and goes with it
  if (w === 'الساعه') {
    const h = timeAt(n, i + 1)
    return h ? { len: h.len + 1, hhmm: h.hhmm } : undefined
  }
  const next = n[i + 1] ?? ''
  let h: number
  let min = 0
  let len = 1
  let suffix = ''
  let m = /^(\d{1,2}):(\d{2})$/.exec(w)
  if (m) {
    h = +m[1]; min = +m[2]
    if (AM.has(next) || PM.has(next)) { suffix = next; len = 2 }
  } else if ((m = /^(\d{1,2})(ص|م)$/.exec(w))) {
    h = +m[1]; suffix = m[2]
  } else if (/^\d{1,2}$/.test(w) && (AM.has(next) || PM.has(next))) {
    h = +w; suffix = next; len = 2
  } else return undefined
  if (min > 59) return undefined
  if (suffix) {
    if (h < 1 || h > 12) return undefined
    h = PM.has(suffix) ? (suffix === 'ليلا' && h === 12 ? 0 : (h % 12) + 12) : h % 12
  } else if (h > 23) return undefined
  return { len, hhmm: `${pad(h)}:${pad(min)}` }
}

/** «16:00» → «4:00 م» */
export function timeLabelOf(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'ص' : 'م'}`
}
