// The Auth API base of authConfig() (web/src/auth/config.ts): the project URL without trailing slashes,
// then `/auth/v1`. A long run of slashes in the variable must not cost more than its own length.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { authConfig } from '../../src/auth/config';

function authUrlOf(url: string): string | undefined {
  vi.stubEnv('VITE_SUPABASE_URL', url);
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  return authConfig()?.authUrl;
}

describe('authConfig().authUrl', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['https://project.supabase.example', 'https://project.supabase.example/auth/v1'],
    ['https://project.supabase.example/', 'https://project.supabase.example/auth/v1'],
    ['https://project.supabase.example/proxy', 'https://project.supabase.example/proxy/auth/v1'],
    ['https://project.supabase.example/proxy/', 'https://project.supabase.example/proxy/auth/v1'],
    ['https://project.supabase.example/proxy///', 'https://project.supabase.example/proxy/auth/v1'],
    ['https://project.supabase.example//a//', 'https://project.supabase.example//a/auth/v1'],
  ])('%s -> %s', (url, expected) => {
    expect(authUrlOf(url)).toBe(expected);
  });

  it('is not slowed down by a very long run of slashes before another character', () => {
    const url = `https://project.supabase.example/${'/'.repeat(100_000)}a`;
    const started = performance.now();
    const found = authUrlOf(url);
    expect(performance.now() - started).toBeLessThan(250);
    expect(found).toBe(`${url}/auth/v1`);
  });
});
