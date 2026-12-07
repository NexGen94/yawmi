// Fails the build when the sign-in key is not a publishable one (security review of PR 75, S5).
// Vite inlines VITE_SUPABASE_PUBLISHABLE_KEY into the JavaScript every browser downloads, so a
// secret key (`sb_secret_…`) or a legacy service-role JWT must stop the build before it is bundled,
// not only be ignored at run time. Reads the environment and the .env files Vite reads.
//
//   node scripts/check-auth-env.mjs [--mode production]
import { resolve } from 'node:path';
import { loadEnv } from 'vite';

const NAME = 'VITE_SUPABASE_PUBLISHABLE_KEY';

/** Why `key` must not ship to browsers, or null when it may. */
function problem(key) {
  const value = key.trim();
  if (value === '') return null;
  if (/^sb_secret_/i.test(value)) return 'it is a secret key (sb_secret_…); only the publishable key may be bundled';
  const parts = value.split('.');
  if (parts.length === 3) {
    let payload;
    try {
      payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch {
      return 'it looks like a JWT whose payload cannot be read';
    }
    const role = payload && typeof payload === 'object' ? payload.role : undefined;
    if (role !== 'anon') return `it is a JWT with role ${JSON.stringify(role)}; only the anon (publishable) key may be bundled`;
  }
  if (/service[_-]?role/i.test(value)) return 'it names the service role';
  return null;
}

/** Why the CAPTCHA variables cannot ship, or null: both set with a known provider, or both empty. */
function captchaProblem(provider, siteKey) {
  if (provider === '' && siteKey === '') return null;
  if (provider === '' || siteKey === '') return 'set one without the other: both are needed, or neither';
  if (provider !== 'turnstile') return 'the provider is not one this build knows (turnstile)';
  return null;
}

const modeIndex = process.argv.indexOf('--mode');
const mode = modeIndex === -1 ? 'production' : process.argv[modeIndex + 1];
const env = { ...loadEnv(mode, resolve(import.meta.dirname, '..'), 'VITE_'), ...process.env };
const reason = problem(env[NAME] ?? '');
if (reason !== null) {
  console.error(`check-auth-env: ${NAME} refused: ${reason}.`);
  process.exit(1);
}
const captcha = captchaProblem((env.VITE_AUTH_CAPTCHA ?? '').trim(), (env.VITE_AUTH_CAPTCHA_SITE_KEY ?? '').trim());
if (captcha !== null) {
  console.error(`check-auth-env: VITE_AUTH_CAPTCHA and VITE_AUTH_CAPTCHA_SITE_KEY refused: ${captcha}.`);
  process.exit(1);
}
console.log(`check-auth-env: ${NAME} ${env[NAME] ? 'is a publishable key' : 'is not set (sign-in off)'}`);
