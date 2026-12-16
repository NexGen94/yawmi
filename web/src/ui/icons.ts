// The line icons of «يومي» v3: the 96 symbols of the approved prototype (design/prototype-v3, D-172),
// one family on the Lucide 24-grid, plus the two brand marks `mark` and `spark` (D-171 #12). Ported
// shape for shape, no icon library. Each icon is its own named export, so a bundle ships only the shapes it
// imports (the first-load budget); the whole set and its order live in icon-set.ts, which only tests import.
// Icon.tsx draws them all the same way: a 24 by 24 box, no fill, `currentColor` strokes of 1.75 with round caps and joins. A shape that needs more says so itself
// (the `mark` ring is 2.25, its dot is filled); nothing here names a colour but `currentColor`.
// Mirroring in right-to-left is the caller's choice (`flip` on <Icon>), not a property of the icon: the
// prototype mirrors `panel` in one place only (the expand button). `fwd` and `back` are drawn for
// right-to-left already (`fwd` points left, `back` points right) and are never mirrored.

export type Shape = readonly [tag: string, attrs: Readonly<Record<string, string | number>>];

export const mark = [
  ['path', { d: 'M16.59 6.45A8 8 0 1 1 7.41 6.45', 'stroke-width': 2.25 }],
  ['circle', { cx: 12, cy: 4.6, r: 1.7, fill: 'currentColor', stroke: 'none' }],
] as const satisfies readonly Shape[];

export const spark = [
  ['path', { d: 'M17.45 4.22A9.5 9.5 0 1 1 6.55 4.22' }],
  ['path', { d: 'M12 7.6c.35 2.6 1.4 3.65 4 4-2.6.35-3.65 1.4-4 4-.35-2.6-1.4-3.65-4-4 2.6-.35 3.65-1.4 4-4z' }],
] as const satisfies readonly Shape[];

export const home = [
  ['path', { d: 'M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8' }],
  ['path', { d: 'M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' }],
] as const satisfies readonly Shape[];

export const sun = [
  ['circle', { cx: 12, cy: 12, r: 4 }],
  ['path', { d: 'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41' }],
] as const satisfies readonly Shape[];

export const moon = [
  ['path', { d: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z' }],
] as const satisfies readonly Shape[];

export const cal = [
  ['path', { d: 'M8 2v4M16 2v4' }],
  ['rect', { width: 18, height: 18, x: 3, y: 4, rx: 2 }],
  ['path', { d: 'M3 10h18' }],
] as const satisfies readonly Shape[];

export const week = [
  ['rect', { width: 18, height: 18, x: 3, y: 4, rx: 2 }],
  ['path', { d: 'M16 2v4M8 2v4M3 10h18M17 14h-6M13 18H7M7 14h.01M17 18h.01' }],
] as const satisfies readonly Shape[];

export const tasks = [
  ['path', { d: 'm3 17 2 2 4-4M3 7l2 2 4-4M13 6h8M13 12h8M13 18h8' }],
] as const satisfies readonly Shape[];

export const repeat = [
  ['path', { d: 'm17 2 4 4-4 4' }],
  ['path', { d: 'M3 11v-1a4 4 0 0 1 4-4h14' }],
  ['path', { d: 'm7 22-4-4 4-4' }],
  ['path', { d: 'M21 13v1a4 4 0 0 1-4 4H3' }],
] as const satisfies readonly Shape[];

export const target = [
  ['circle', { cx: 12, cy: 12, r: 10 }],
  ['circle', { cx: 12, cy: 12, r: 6 }],
  ['circle', { cx: 12, cy: 12, r: 2 }],
] as const satisfies readonly Shape[];

export const chart = [
  ['path', { d: 'M3 3v16a2 2 0 0 0 2 2h16' }],
  ['path', { d: 'M18 17V9M13 17V5M8 17v-3' }],
] as const satisfies readonly Shape[];

export const timer = [
  ['path', { d: 'M10 2h4M12 14l3-3' }],
  ['circle', { cx: 12, cy: 14, r: 8 }],
] as const satisfies readonly Shape[];

export const wind = [
  ['path', { d: 'M12.8 19.6A2 2 0 1 0 14 16H2M17.5 8a2.5 2.5 0 1 1 2 4H2M9.8 4.4A2 2 0 1 1 11 8H2' }],
] as const satisfies readonly Shape[];

export const search = [
  ['circle', { cx: 11, cy: 11, r: 8 }],
  ['path', { d: 'm21 21-4.3-4.3' }],
] as const satisfies readonly Shape[];

export const settings = [
  ['path', { d: 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z' }],
  ['circle', { cx: 12, cy: 12, r: 3 }],
] as const satisfies readonly Shape[];

export const sliders = [
  ['path', { d: 'M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4' }],
] as const satisfies readonly Shape[];

export const plus = [
  ['path', { d: 'M5 12h14M12 5v14' }],
] as const satisfies readonly Shape[];

export const check = [
  ['path', { d: 'M20 6 9 17l-5-5' }],
] as const satisfies readonly Shape[];

export const clock = [
  ['circle', { cx: 12, cy: 12, r: 10 }],
  ['path', { d: 'M12 6v6l4 2' }],
] as const satisfies readonly Shape[];

export const flag = [
  ['path', { d: 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7' }],
] as const satisfies readonly Shape[];

export const more = [
  ['circle', { cx: 12, cy: 12, r: 1 }],
  ['circle', { cx: 19, cy: 12, r: 1 }],
  ['circle', { cx: 5, cy: 12, r: 1 }],
] as const satisfies readonly Shape[];

export const x = [
  ['path', { d: 'M18 6 6 18M6 6l12 12' }],
] as const satisfies readonly Shape[];

export const fwd = [
  ['path', { d: 'm15 18-6-6 6-6' }],
] as const satisfies readonly Shape[];

export const down = [
  ['path', { d: 'm6 9 6 6 6-6' }],
] as const satisfies readonly Shape[];

export const star = [
  ['path', { d: 'M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z' }],
] as const satisfies readonly Shape[];

export const book = [
  ['path', { d: 'M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2zM22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z' }],
] as const satisfies readonly Shape[];

export const feet = [
  ['path', { d: 'M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0ZM20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0ZM16 17h4M4 13h4' }],
] as const satisfies readonly Shape[];

export const drop = [
  ['path', { d: 'M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z' }],
] as const satisfies readonly Shape[];

export const lang = [
  ['path', { d: 'm5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6' }],
] as const satisfies readonly Shape[];

export const activity = [
  ['path', { d: 'M22 12h-4l-3 9L9 3l-3 9H2' }],
] as const satisfies readonly Shape[];

export const heart = [
  ['path', { d: 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z' }],
] as const satisfies readonly Shape[];

export const smile = [
  ['circle', { cx: 12, cy: 12, r: 10 }],
  ['path', { d: 'M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01' }],
] as const satisfies readonly Shape[];

export const phone = [
  ['rect', { width: 14, height: 20, x: 5, y: 2, rx: 2 }],
  ['path', { d: 'M12 18h.01' }],
] as const satisfies readonly Shape[];

export const monitor = [
  ['rect', { width: 20, height: 14, x: 2, y: 3, rx: 2 }],
  ['path', { d: 'M8 21h8M12 17v4' }],
] as const satisfies readonly Shape[];

export const bed = [
  ['path', { d: 'M2 4v16M2 8h18a2 2 0 0 1 2 2v10M2 17h20M6 8v9' }],
] as const satisfies readonly Shape[];

export const pin = [
  ['path', { d: 'M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0' }],
  ['circle', { cx: 12, cy: 10, r: 3 }],
] as const satisfies readonly Shape[];

export const video = [
  ['path', { d: 'm16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5' }],
  ['rect', { x: 2, y: 6, width: 14, height: 12, rx: 2 }],
] as const satisfies readonly Shape[];

export const users = [
  ['path', { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' }],
  ['circle', { cx: 9, cy: 7, r: 4 }],
  ['path', { d: 'M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75' }],
] as const satisfies readonly Shape[];

export const listplus = [
  ['path', { d: 'M11 12H3M16 6H3M16 18H3M18 9v6M21 12h-6' }],
] as const satisfies readonly Shape[];

export const calplus = [
  ['path', { d: 'M8 2v4M16 2v4M21 13V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8M3 10h18M16 19h6M19 16v6' }],
] as const satisfies readonly Shape[];

export const ccheck = [
  ['circle', { cx: 12, cy: 12, r: 10 }],
  ['path', { d: 'm9 12 2 2 4-4' }],
] as const satisfies readonly Shape[];

export const panel = [
  ['rect', { width: 18, height: 18, x: 3, y: 3, rx: 2 }],
  ['path', { d: 'M15 3v18M8 9l3 3-3 3' }],
] as const satisfies readonly Shape[];

export const pen = [
  ['path', { d: 'M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7' }],
  ['path', { d: 'M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z' }],
] as const satisfies readonly Shape[];

export const edit = [
  ['path', { d: 'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z' }],
] as const satisfies readonly Shape[];

export const history = [
  ['path', { d: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' }],
  ['path', { d: 'M3 3v5h5M12 7v5l4 2' }],
] as const satisfies readonly Shape[];

export const max = [
  ['path', { d: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7' }],
] as const satisfies readonly Shape[];

export const up = [
  ['path', { d: 'm5 12 7-7 7 7M12 19V5' }],
] as const satisfies readonly Shape[];

export const lock = [
  ['rect', { width: 18, height: 11, x: 3, y: 11, rx: 2 }],
  ['path', { d: 'M7 11V7a5 5 0 0 1 10 0v4' }],
] as const satisfies readonly Shape[];

export const undo = [
  ['path', { d: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' }],
  ['path', { d: 'M3 3v5h5' }],
] as const satisfies readonly Shape[];

export const play = [
  ['path', { d: 'M6 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L7.5 3.64A1 1 0 0 0 6 4.5z' }],
] as const satisfies readonly Shape[];

export const leaf = [
  ['path', { d: 'M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z' }],
  ['path', { d: 'M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12' }],
] as const satisfies readonly Shape[];

export const square = [
  ['rect', { width: 16, height: 16, x: 4, y: 4, rx: 3 }],
] as const satisfies readonly Shape[];

export const circle = [
  ['circle', { cx: 12, cy: 12, r: 8 }],
] as const satisfies readonly Shape[];

export const shield = [
  ['path', { d: 'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z' }],
  ['path', { d: 'm9 12 2 2 4-4' }],
] as const satisfies readonly Shape[];

export const ext = [
  ['path', { d: 'M9 3H3v6M14 14 3 3M6 13v6a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-6' }],
] as const satisfies readonly Shape[];

export const cloud = [
  ['path', { d: 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z' }],
  ['path', { d: 'm9.5 14.5 2 2 3.5-3.5' }],
] as const satisfies readonly Shape[];

export const hourglass = [
  ['path', { d: 'M5 22h14M5 2h14M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2' }],
] as const satisfies readonly Shape[];

export const back = [
  ['path', { d: 'm9 18 6-6-6-6' }],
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

export const volume = [
  ['path', { d: 'M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298zM16 9a5 5 0 0 1 0 6M19.364 18.364a9 9 0 0 0 0-12.728' }],
] as const satisfies readonly Shape[];

export const pause = [
  ['rect', { x: 14, y: 4, width: 4, height: 16, rx: 1 }],
  ['rect', { x: 6, y: 4, width: 4, height: 16, rx: 1 }],
] as const satisfies readonly Shape[];

export const grip = [
  ['circle', { cx: 9, cy: 12, r: 1 }],
  ['circle', { cx: 9, cy: 5, r: 1 }],
  ['circle', { cx: 9, cy: 19, r: 1 }],
  ['circle', { cx: 15, cy: 12, r: 1 }],
  ['circle', { cx: 15, cy: 5, r: 1 }],
  ['circle', { cx: 15, cy: 19, r: 1 }],
] as const satisfies readonly Shape[];

export const min = [
  ['path', { d: 'm14 10 7-7M20 10h-6V4M3 21l7-7M4 14h6v6' }],
] as const satisfies readonly Shape[];

export const bell = [
  ['path', { d: 'M10.268 21a2 2 0 0 0 3.464 0M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326' }],
] as const satisfies readonly Shape[];

export const wifioff = [
  ['path', { d: 'M12 20h.01M8.5 16.429a5 5 0 0 1 7 0M5 12.859a10 10 0 0 1 5.17-2.69M19 12.859a10 10 0 0 0-2.007-1.523M2 8.82a15 15 0 0 1 4.177-2.643M22 8.82a15 15 0 0 0-11.288-3.764M2 2l20 20' }],
] as const satisfies readonly Shape[];

export const msg = [
  ['path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }],
] as const satisfies readonly Shape[];

export const list = [
  ['path', { d: 'M3 12h.01M3 18h.01M3 6h.01M8 12h13M8 18h13M8 6h13' }],
] as const satisfies readonly Shape[];

export const map = [
  ['path', { d: 'M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0zM15 5.764v15M9 3.236v15' }],
] as const satisfies readonly Shape[];

export const tree = [
  ['rect', { x: 16, y: 16, width: 6, height: 6, rx: 1 }],
  ['rect', { x: 2, y: 16, width: 6, height: 6, rx: 1 }],
  ['rect', { x: 9, y: 2, width: 6, height: 6, rx: 1 }],
  ['path', { d: 'M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3M12 12V8' }],
] as const satisfies readonly Shape[];

export const compass = [
  ['circle', { cx: 12, cy: 12, r: 10 }],
  ['path', { d: 'm16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z' }],
] as const satisfies readonly Shape[];

export const eye = [
  ['path', { d: 'M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0' }],
  ['circle', { cx: 12, cy: 12, r: 3 }],
] as const satisfies readonly Shape[];

export const eyeoff = [
  ['path', { d: 'M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49M14.084 14.158a3 3 0 0 1-4.242-4.242M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143M2 2l20 20' }],
] as const satisfies readonly Shape[];

export const sunrise = [
  ['path', { d: 'M12 2v8M4.93 10.93l1.41 1.41M2 18h2M20 18h2M19.07 10.93l-1.41 1.41M22 22H2M8 6l4-4 4 4M16 18a4 4 0 0 0-8 0' }],
] as const satisfies readonly Shape[];

export const user = [
  ['path', { d: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2' }],
  ['circle', { cx: 12, cy: 7, r: 4 }],
] as const satisfies readonly Shape[];

export const inbox = [
  ['path', { d: 'M22 12h-6l-2 3h-4l-2-3H2' }],
  ['path', { d: 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z' }],
] as const satisfies readonly Shape[];

export const filter = [
  ['path', { d: 'M22 3H2l8 9.46V19l4 2v-8.54z' }],
] as const satisfies readonly Shape[];

export const send = [
  ['path', { d: 'M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11zM21.854 2.147l-10.94 10.939' }],
] as const satisfies readonly Shape[];

export const copy = [
  ['rect', { width: 14, height: 14, x: 8, y: 8, rx: 2 }],
  ['path', { d: 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' }],
] as const satisfies readonly Shape[];

export const refresh = [
  ['path', { d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5' }],
] as const satisfies readonly Shape[];

export const grid = [
  ['rect', { width: 7, height: 7, x: 3, y: 3, rx: 1 }],
  ['rect', { width: 7, height: 7, x: 14, y: 3, rx: 1 }],
  ['rect', { width: 7, height: 7, x: 14, y: 14, rx: 1 }],
  ['rect', { width: 7, height: 7, x: 3, y: 14, rx: 1 }],
] as const satisfies readonly Shape[];

export const coffee = [
  ['path', { d: 'M10 2v2M14 2v2M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1M6 2v2' }],
] as const satisfies readonly Shape[];

export const brief = [
  ['path', { d: 'M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16' }],
  ['rect', { width: 20, height: 14, x: 2, y: 6, rx: 2 }],
] as const satisfies readonly Shape[];

export const cap = [
  ['path', { d: 'M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0zM22 10v6M6 12.5V16a6 3 0 0 0 12 0v-3.5' }],
] as const satisfies readonly Shape[];

export const download = [
  ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3' }],
] as const satisfies readonly Shape[];

export const logout = [
  ['path', { d: 'm16 17 5-5-5-5M21 12H9M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4' }],
] as const satisfies readonly Shape[];

export const info = [
  ['circle', { cx: 12, cy: 12, r: 10 }],
  ['path', { d: 'M12 16v-4M12 8h.01' }],
] as const satisfies readonly Shape[];

export const quote = [
  ['path', { d: 'M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2zM5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z' }],
] as const satisfies readonly Shape[];

export const trend = [
  ['path', { d: 'M22 7 13.5 15.5 8.5 10.5 2 17M16 7h6v6' }],
] as const satisfies readonly Shape[];

export const sparkles = [
  ['path', { d: 'M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z' }],
] as const satisfies readonly Shape[];

export const archive = [
  ['rect', { width: 20, height: 5, x: 2, y: 3, rx: 1 }],
  ['path', { d: 'M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4' }],
] as const satisfies readonly Shape[];

export const hash = [
  ['path', { d: 'M4 9h16M4 15h16M10 3 8 21M16 3l-2 18' }],
] as const satisfies readonly Shape[];
