import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';

import { PORTS } from './e2e/ports';

// The end-to-end suite: the built web app (`vite preview`, port YAWMI_WEB_PORT, 4173 by default,
// `/v1` proxied) against the local test API (api/tools/e2e_server.py, port YAWMI_API_PORT, 8000 by
// default) on a throwaway Postgres. The ports come from the environment so that two runs on one
// machine do not collide (e2e/ports.ts).
//
// Locally the browser is the installed Edge (PW_CHANNEL=msedge); in CI Chromium is installed by
// the workflow and PW_CHANNEL is unset. Every test pairs its own fresh device in its own browser
// context (e2e/fixtures.ts): there is no global setup and no shared storage state. One worker,
// so the projects take turns on the one database; the two light projects have habits of their own,
// the dark and WebKit ones read those of «mobile».

const channel = process.env.PW_CHANNEL || undefined;
const inCI = Boolean(process.env.CI);

// Two more projects look at the same pages as the phone project, to catch what the light desktop and
// phone runs cannot (R-handover M-20): the dark scheme (focus ring, contrast and disabled states of
// the dark palette) and WebKit (the engine of iOS Safari). They run the sweep of every page and the
// accessibility spec only, and read the habits of the «mobile» project (`metadata.data`).
const PAGES_AND_A11Y = /(?:pages|a11y)\.spec\.ts$/;
/** The files of the V3-11 matrix (e2e/matrix.ts), run by the desktop project only. */
const MATRIX = /matrix-[\w-]+\.spec\.ts$/;

/** The folder Playwright keeps its browsers in. */
function browsersPath(): string {
  const set = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (set && set !== '0') return set;
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'ms-playwright');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'ms-playwright');
  return join(homedir(), '.cache', 'ms-playwright');
}

/** WebKit is added only when its browser is already installed (the job installs Chromium only, and a
 *  developer machine installs nothing): `playwright install webkit` once, then the project appears. */
function webkitInstalled(): boolean {
  const dir = browsersPath();
  return existsSync(dir) && readdirSync(dir).some((name) => /^webkit-\d+$/.test(name));
}

const extraProjects: NonNullable<PlaywrightTestConfig['projects']> = [
  {
    name: 'mobile-dark',
    metadata: { data: 'mobile' },
    testMatch: PAGES_AND_A11Y,
    use: { ...devices['Desktop Chrome'], channel, viewport: { width: 390, height: 844 }, colorScheme: 'dark' },
  },
];
if (webkitInstalled()) {
  extraProjects.push({
    name: 'mobile-webkit',
    metadata: { data: 'mobile' },
    testMatch: PAGES_AND_A11Y,
    use: { ...devices['iPhone 14'], viewport: { width: 390, height: 844 } },
  });
}

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  workers: 1,
  fullyParallel: false,
  forbidOnly: inCI,
  retries: 0,
  reporter: inCI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: `http://localhost:${PORTS.web}`,
    locale: 'ar-SA',
    timezoneId: 'Asia/Riyadh',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'mobile',
      // the matrix sets its own widths and schemes: the desktop project alone runs it (e2e/matrix.ts)
      testIgnore: MATRIX,
      use: { ...devices['Desktop Chrome'], channel, viewport: { width: 390, height: 844 } },
    },
    ...extraProjects,
  ],
  webServer: [
    {
      // Resets the database it is pointed at (YAWMI_E2E_DATABASE_URL, a local one) and seeds it.
      // --no-sync: run in the environment that `uv sync` made (CI installs it without Web Push).
      command: `uv run --no-sync python tools/e2e_server.py --port ${PORTS.api}`,
      cwd: '../api',
      url: `http://127.0.0.1:${PORTS.api}/v1/health/live`,
      reuseExistingServer: !inCI,
      timeout: 120_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      command: `npm run build && npx vite preview --port ${PORTS.web} --strictPort`,
      url: `http://localhost:${PORTS.web}`,
      reuseExistingServer: !inCI,
      timeout: 240_000,
    },
  ],
});
