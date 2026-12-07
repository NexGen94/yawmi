// The build refuses a sign-in key that is not a publishable one (security review of PR 75, S5):
// Vite would inline it into the JavaScript every browser downloads.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const webRoot = resolve(import.meta.dirname, '..');
const script = join(webRoot, 'scripts', 'check-auth-env.mjs');

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (payload: Record<string, unknown>): string => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.sig`;

function check(key: string | undefined): { status: number | null; out: string } {
  const env: Record<string, string> = { ...(process.env as Record<string, string>) };
  delete env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (key !== undefined) env.VITE_SUPABASE_PUBLISHABLE_KEY = key;
  const run = spawnSync(process.execPath, [script], { cwd: webRoot, env, encoding: 'utf8' });
  return { status: run.status, out: run.stdout + run.stderr };
}

describe('scripts/check-auth-env.mjs', () => {
  it.each([
    ['unset', undefined],
    ['a publishable key', 'sb_publishable_abcdefghijklmnop'],
    ['a legacy anon JWT', jwt({ iss: 'supabase', role: 'anon' })],
  ])('passes %s', (_name, key) => {
    expect(check(key).status).toBe(0);
  });

  it.each([
    ['a secret key', 'sb_secret_abcdefghijklmnop'],
    ['a secret key in capitals', 'SB_SECRET_abcdefghijklmnop'],
    ['a service-role JWT', jwt({ iss: 'supabase', role: 'service_role' })],
    ['a JWT of another role', jwt({ role: 'authenticated' })],
    ['a JWT with no role', jwt({ iss: 'supabase' })],
    ['a JWT whose payload cannot be read', 'aaa.%%%.bbb'],
    ['a value naming the service role', 'service_role_key_here'],
  ])('fails the build for %s, naming the variable and not the value', (_name, key) => {
    const { status, out } = check(key);
    expect(status).toBe(1);
    expect(out).toContain('VITE_SUPABASE_PUBLISHABLE_KEY refused');
    expect(out).not.toContain(key as string);
  });

  it('runs before every build, in npm and so in the image', () => {
    const pkg = JSON.parse(readFileSync(join(webRoot, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts.build).toBe('node scripts/check-auth-env.mjs && vite build');
    expect(readFileSync(join(webRoot, 'Dockerfile'), 'utf8')).toMatch(/RUN npm run build/);
  });
});

// W17: the CAPTCHA is two build variables that only mean something together. A half-set pair, or a
// provider this build does not know, stops the build instead of shipping a sign-in that cannot work.
describe('scripts/check-auth-env.mjs, the CAPTCHA variables', () => {
  function checkCaptcha(provider: string | undefined, key: string | undefined): { status: number | null; out: string } {
    const env: Record<string, string> = { ...(process.env as Record<string, string>) };
    delete env.VITE_SUPABASE_PUBLISHABLE_KEY;
    delete env.VITE_AUTH_CAPTCHA;
    delete env.VITE_AUTH_CAPTCHA_SITE_KEY;
    if (provider !== undefined) env.VITE_AUTH_CAPTCHA = provider;
    if (key !== undefined) env.VITE_AUTH_CAPTCHA_SITE_KEY = key;
    const run = spawnSync(process.execPath, [script], { cwd: webRoot, env, encoding: 'utf8' });
    return { status: run.status, out: run.stdout + run.stderr };
  }

  it.each([
    ['neither', undefined, undefined],
    ['both empty', '', ''],
    ['turnstile with a site key', 'turnstile', 'site-key'],
  ])('passes %s', (_name, provider, key) => {
    expect(checkCaptcha(provider, key).status).toBe(0);
  });

  it.each([
    ['a provider without a key', 'turnstile', undefined],
    ['a key without a provider', undefined, 'site-key'],
    ['a provider this build does not know', 'recaptcha', 'site-key'],
    ['the provider in capitals', 'TURNSTILE', 'site-key'],
  ])('fails the build for %s, naming the variables and not the key', (_name, provider, key) => {
    const { status, out } = checkCaptcha(provider, key);
    expect(status).toBe(1);
    expect(out).toContain('VITE_AUTH_CAPTCHA');
    if (key !== undefined) expect(out).not.toContain(key);
  });
});
