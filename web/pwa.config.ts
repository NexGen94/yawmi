import type { ManifestOptions, VitePWAOptions } from 'vite-plugin-pwa';

// The two colors are the page colour of the beach palette (--c-bg of styles/tokens.css, light block):
// a manifest cannot read a stylesheet, so tests/styles.test.ts holds them to the token. The icons come
// from a placeholder glyph (assets/icon.svg) until the mark is drawn.
export const manifest = {
  id: '/',
  name: 'يومي',
  short_name: 'يومي',
  description: 'يومي: العادات واليوم والأهداف في مكان واحد، بعربية أولاً.',
  categories: ['productivity', 'lifestyle'],
  lang: 'ar',
  dir: 'rtl',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  theme_color: '#F2F5F8',
  background_color: '#F2F5F8',
  icons: [
    { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
} satisfies Partial<ManifestOptions>;

export const pwaOptions = {
  strategies: 'injectManifest',
  srcDir: 'src',
  filename: 'sw.ts',
  // An update waits until the user accepts it; nothing swaps silently under an open session.
  registerType: 'prompt',
  // Registration is done by src/main.tsx through virtual:pwa-register.
  injectRegister: false,
  // The shell (js, css, html), the manifest and its icons are precached so the app opens
  // offline; these extra files are the ones the head links to (theme-init.js sets the chosen theme before the first paint). API calls are never cached.
  includeAssets: ['favicon.ico', 'apple-touch-icon-180x180.png', 'theme-init.js'],
  manifest,
} satisfies Partial<VitePWAOptions>;
