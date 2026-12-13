/* «لوحة الأوامر»: حالة فتحها وحدها (مفتاح Ctrl+/ والأزرار). منفصلة عن data/store كي لا يلمس غيرُها
   ملفاً لا تملكه القشرة. تستعمل المتجر نفسه بنمط useSyncExternalStore. */
import { useSyncExternalStore } from 'react'

let open = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function openPalette(next = true) {
  if (open === next) return
  open = next
  emit()
}
export const togglePalette = () => openPalette(!open)
export const isPaletteOpen = () => open
export function usePaletteOpen() {
  return useSyncExternalStore(subscribe, () => open, () => open)
}
