/** Time limits of the per-person storage paths (SEC-5). Mutable for tests only. */
export const storageLimits = {
  /** A settings save (settings page, breath page, goal columns): the server has this long to answer. */
  settingsSaveMs: 15_000,
  /** How long each end-of-scope sweep may wait on another tab's open connection (the by-name clears and the legacy delete, run together). */
  sweepMs: 5_000,
};
