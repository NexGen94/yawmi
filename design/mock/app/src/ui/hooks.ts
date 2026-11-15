/* Small hooks the pages share (one copy each). */
import { useEffect, useState } from 'react'

const RM = '(prefers-reduced-motion: reduce)'
/** The user's reduced-motion preference, live (it follows a change in the system setting). */
export function useReducedMotion() {
  const [r, setR] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(RM).matches)
  useEffect(() => {
    const m = window.matchMedia?.(RM)
    if (!m) return
    const f = () => setR(m.matches)
    m.addEventListener?.('change', f)
    return () => m.removeEventListener?.('change', f)
  }, [])
  return r
}
