/* The size class the app is drawn in. In a device frame it comes from the frame's width, never
   from the window, so a 390 frame inside a wide window is a phone. */
import { createContext, useContext } from 'react'
import type { Layout } from './state'

export const LayoutContext = createContext<Layout>('phone')

/** 'phone' | 'tablet' | 'desk'. Use it for structure that differs by size (one column or two). */
export function useLayout(): Layout {
  return useContext(LayoutContext)
}

export function layoutOf(width: number): Layout {
  if (width < 640) return 'phone'
  if (width < 1200) return 'tablet'
  return 'desk'
}

/** The element overlays portal into: the app frame, so a sheet stays inside a 390 device frame. */
export const OverlayRootContext = createContext<HTMLElement | null>(null)
export function useOverlayRoot(): HTMLElement | null {
  return useContext(OverlayRootContext)
}
