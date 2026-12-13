/* Small words for times and lengths, shared by the day page's rituals and its timeline. */

/** 460 → «7:40 ص»; 1270 → «9:10 م». */
export function clockOf(min: number): string {
  const h24 = Math.floor(min / 60) % 24
  const m = min % 60
  const h = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h}:${String(m).padStart(2, '0')} ${h24 < 12 ? 'ص' : 'م'}`
}

/** 45 → «45 د»; 135 → «2 س و15 د»; 120 → «2 س». */
export function lenOf(min: number): string {
  if (min < 60) return `${min} د`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? `${h} س و${m} د` : `${h} س`
}

/** The same, spoken in full for a screen reader. */
export function lenSpoken(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  const hw = h === 1 ? 'ساعة' : h === 2 ? 'ساعتان' : `${h} ساعات`
  const mw = m === 1 ? 'دقيقة' : m === 2 ? 'دقيقتان' : m <= 10 ? `${m} دقائق` : `${m} دقيقة`
  if (!h) return mw
  return m ? `${hw} و${mw}` : hw
}
