// The line icons of «يومي» v3 that only the lazy pages (and the lazy cards of the home page) draw. They are the
// same family as ./icons (one 24-grid, drawn by Icon.tsx) and are kept apart for the first-load budget: a shape in
// ./icons ships in the entry chunk whatever screen imports it, a shape here in the chunks of the screens that draw it.
// A first-screen component that needs one of these moves it back to ./icons. icon-set.ts holds the whole set.

import type { Shape } from './icons';

export const max = [
  ['path', { d: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7' }],
] as const satisfies readonly Shape[];

export const send = [
  ['path', { d: 'M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11zM21.854 2.147l-10.94 10.939' }],
] as const satisfies readonly Shape[];

export const min = [
  ['path', { d: 'm14 10 7-7M20 10h-6V4M3 21l7-7M4 14h6v6' }],
] as const satisfies readonly Shape[];

export const x = [
  ['path', { d: 'M18 6 6 18M6 6l12 12' }],
] as const satisfies readonly Shape[];

export const book = [
  ['path', { d: 'M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2zM22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z' }],
] as const satisfies readonly Shape[];

export const info = [
  ['circle', { cx: 12, cy: 12, r: 10 }],
  ['path', { d: 'M12 16v-4M12 8h.01' }],
] as const satisfies readonly Shape[];

export const moon = [
  ['path', { d: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z' }],
] as const satisfies readonly Shape[];

export const sunrise = [
  ['path', { d: 'M12 2v8M4.93 10.93l1.41 1.41M2 18h2M20 18h2M19.07 10.93l-1.41 1.41M22 22H2M8 6l4-4 4 4M16 18a4 4 0 0 0-8 0' }],
] as const satisfies readonly Shape[];

export const circle = [
  ['circle', { cx: 12, cy: 12, r: 8 }],
] as const satisfies readonly Shape[];

export const square = [
  ['rect', { width: 16, height: 16, x: 4, y: 4, rx: 3 }],
] as const satisfies readonly Shape[];

export const face1 = [
  ['circle', { cx: 12, cy: 12, r: 10 }],
  ['path', { d: 'M16 16.5s-1.5-2-4-2-4 2-4 2M9 9h.01M15 9h.01' }],
] as const satisfies readonly Shape[];

export const face2 = [
  ['circle', { cx: 12, cy: 12, r: 10 }],
  ['path', { d: 'M9 16c.8-.6 1.9-1 3-1s2.2.4 3 1M9 9h.01M15 9h.01' }],
] as const satisfies readonly Shape[];

export const face3 = [
  ['circle', { cx: 12, cy: 12, r: 10 }],
  ['path', { d: 'M8 15h8M9 9h.01M15 9h.01' }],
] as const satisfies readonly Shape[];

export const face4 = [
  ['circle', { cx: 12, cy: 12, r: 10 }],
  ['path', { d: 'M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01' }],
] as const satisfies readonly Shape[];

export const face5 = [
  ['circle', { cx: 12, cy: 12, r: 10 }],
  ['path', { d: 'M18 13a6 6 0 0 1-6 5 6 6 0 0 1-6-5h12ZM9 9h.01M15 9h.01' }],
] as const satisfies readonly Shape[];

export const award = [
  ['circle', { cx: 12, cy: 8, r: 6 }],
  ['path', { d: 'M15.477 12.89 17 22l-5-3-5 3 1.523-9.11' }],
] as const satisfies readonly Shape[];

export const lock = [
  ['rect', { width: 18, height: 11, x: 3, y: 11, rx: 2 }],
  ['path', { d: 'M7 11V7a5 5 0 0 1 10 0v4' }],
] as const satisfies readonly Shape[];

export const shield = [
  ['path', { d: 'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z' }],
  ['path', { d: 'm9 12 2 2 4-4' }],
] as const satisfies readonly Shape[];

export const back = [
  ['path', { d: 'm9 18 6-6-6-6' }],
] as const satisfies readonly Shape[];

export const grip = [
  ['circle', { cx: 9, cy: 12, r: 1 }],
  ['circle', { cx: 9, cy: 5, r: 1 }],
  ['circle', { cx: 9, cy: 19, r: 1 }],
  ['circle', { cx: 15, cy: 12, r: 1 }],
  ['circle', { cx: 15, cy: 5, r: 1 }],
  ['circle', { cx: 15, cy: 19, r: 1 }],
] as const satisfies readonly Shape[];

export const monitor = [
  ['rect', { width: 20, height: 14, x: 2, y: 3, rx: 2 }],
  ['path', { d: 'M8 21h8M12 17v4' }],
] as const satisfies readonly Shape[];

export const quote = [
  ['path', { d: 'M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2zM5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z' }],
] as const satisfies readonly Shape[];
