import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// The image cannot be built or run on the developer machine (no Docker, no nginx), so these
// checks parse nginx.conf as text: a tiny parser for the directives the file uses, with
// `include` expanded in place. They pin the caching and security rules; CI builds the image.

const webRoot = resolve(import.meta.dirname, '..');
const repoRoot = resolve(webRoot, '..');

interface Block {
  name: string;
  args: string;
  directives: { name: string; args: string }[];
  children: Block[];
}

const readConf = (path: string): string => {
  const text = readFileSync(path, 'utf8').replace(/#[^\n]*/g, '');
  return text.replace(/^\s*include\s+([^;]+);/gm, (_m, file: string) =>
    readConf(join(webRoot, file.trim().replace(/^\/etc\/nginx\//, ''))),
  );
};

const parse = (text: string): Block => {
  const root: Block = { name: 'root', args: '', directives: [], children: [] };
  const stack: Block[] = [root];
  for (const match of text.matchAll(/((?:"[^"]*"|[^;{}"])+)([;{])|\}/g)) {
    const top = stack.at(-1) as Block;
    if (match[0] === '}') {
      stack.pop();
      continue;
    }
    const words = (match[1] as string).trim().replace(/\s+/g, ' ');
    const space = words.indexOf(' ');
    const name = space === -1 ? words : words.slice(0, space);
    const args = space === -1 ? '' : words.slice(space + 1);
    if (match[2] === ';') {
      top.directives.push({ name, args });
    } else {
      const block: Block = { name, args, directives: [], children: [] };
      top.children.push(block);
      stack.push(block);
    }
  }
  return root;
};

const server = parse(readConf(join(webRoot, 'nginx.conf'))).children.find((b) => b.name === 'server');
const locations = (server?.children ?? []).filter((b) => b.name === 'location');
const location = (args: string): Block => {
  const found = locations.find((b) => b.args === args);
  if (!found) throw new Error(`location ${args} is missing`);
  return found;
};
// Every add_header of a location, grouped by lower-cased name. A header sent twice is a bug
// (the first value could be a wrong one), so callers assert exactly one value.
const headerValues = (block: Block): Map<string, string[]> => {
  const all = new Map<string, string[]>();
  for (const d of block.directives.filter((x) => x.name === 'add_header')) {
    const [key = '', ...rest] = d.args.split(' ');
    const value = rest.join(' ').replace(/ always$/, '').replace(/^"|"$/g, '');
    all.set(key.toLowerCase(), [...(all.get(key.toLowerCase()) ?? []), value]);
  }
  return all;
};
const headers = (block: Block): Map<string, string> =>
  new Map([...headerValues(block)].map(([key, values]) => [key, values.at(-1) as string]));
const alwaysFlag = (block: Block, header: string): boolean =>
  block.directives.some(
    (d) => d.name === 'add_header' && d.args.toLowerCase().startsWith(header) && / always$/.test(d.args),
  );

const securityHeaders = {
  'content-security-policy':
    "default-src 'self'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

describe('nginx.conf', () => {
  it('is a server block on the unprivileged port 8080 serving the built dist', () => {
    expect(server).toBeDefined();
    expect(server?.directives).toContainEqual({ name: 'listen', args: '8080' });
    expect(server?.directives).toContainEqual({ name: 'root', args: '/usr/share/nginx/html' });
    expect(server?.directives).toContainEqual({ name: 'server_tokens', args: 'off' });
  });

  it('compresses text, including javascript served as text/javascript', () => {
    expect(server?.directives).toContainEqual({ name: 'gzip', args: 'on' });
    const types = server?.directives.find((d) => d.name === 'gzip_types')?.args.split(' ') ?? [];
    expect(types).toEqual(
      expect.arrayContaining(['text/css', 'text/javascript', 'application/javascript', 'application/json']),
    );
  });

  it('serves the manifest as application/manifest+json and answers /healthz with 200', () => {
    expect(location('= /manifest.webmanifest').directives).toContainEqual({
      name: 'default_type',
      args: 'application/manifest+json',
    });
    expect(location('= /healthz').directives).toContainEqual({ name: 'return', args: '200 "ok\\n"' });
  });

  it('listens on IPv4 only, so a host without IPv6 cannot stop nginx from starting', () => {
    expect(server?.directives.filter((d) => d.name === 'listen')).toEqual([{ name: 'listen', args: '8080' }]);
  });

  it('falls back to index.html for app routes', () => {
    const fallback = location('/').directives.find((d) => d.name === 'try_files');
    expect(fallback?.args).toBe('$uri /index.html');
  });

  it.each(['= /sw.js', '= /index.html', '= /manifest.webmanifest'])(
    'serves %s with Cache-Control: no-cache',
    (args) => {
      expect(headers(location(args)).get('cache-control')).toBe('no-cache');
    },
  );

  it('serves every other file revalidated, never immutable', () => {
    expect(headers(location('/')).get('cache-control')).toBe('no-cache');
  });

  it('serves hashed /assets/ as immutable for a year, and a missing asset is a 404', () => {
    const assets = location('^~ /assets/');
    expect(headers(assets).get('cache-control')).toBe('public, max-age=31536000, immutable');
    // without `always` the header is not added to the 404 of a missing file
    expect(alwaysFlag(assets, 'cache-control')).toBe(false);
    expect(assets.directives.find((d) => d.name === 'try_files')?.args).toBe('$uri =404');
  });

  it('never lets the SPA fallback swallow /v1', () => {
    const api = location('^~ /v1');
    expect(api.directives.some((d) => d.name === 'try_files')).toBe(false);
    expect(api.directives).toContainEqual({ name: 'return', args: '404' });
    expect(headers(api).get('cache-control')).toBe('no-store');
  });

  it('sends the security headers on every location (add_header does not inherit)', () => {
    expect(locations.length).toBeGreaterThanOrEqual(6);
    for (const block of locations) {
      const sent = headerValues(block);
      for (const [key, value] of Object.entries(securityHeaders)) {
        expect(sent.get(key), `${block.args}: ${key}`).toEqual([value]);
      }
      expect(sent.get('cache-control'), `${block.args}: cache-control`).toHaveLength(1);
    }
  });

  it('keeps the policy tight: same-origin connections and no framing', () => {
    const csp = securityHeaders['content-security-policy'];
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    // R-handover M-7: no injected <base> or form can point elsewhere
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).not.toMatch(/unsafe-|\*|https?:/);
  });

  it('has LF line endings and no addresses or secrets', () => {
    for (const file of ['nginx.conf', 'security-headers.conf', 'Dockerfile', '.dockerignore', 'docker/40-yawmi-csp.sh']) {
      const text = readFileSync(join(webRoot, file), 'utf8');
      expect(text, file).not.toContain('\r');
      // loopback in the healthcheck is the only address allowed
      expect(text.replaceAll('127.0.0.1', ''), file).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/);
    }
  });
});

// PR 75 (specification change, lead decision): connect-src is 'self' alone, or 'self' plus exactly
// one https origin, the Supabase project's, from YAWMI_SUPABASE_ORIGIN at container start. Every
// other directive is listed here as it stands, so any later loosening fails.
describe('the policy rendered at start (docker/40-yawmi-csp.sh)', () => {
  const script = join(webRoot, 'docker', '40-yawmi-csp.sh');
  const OTHER_DIRECTIVES: Record<string, string> = {
    'default-src': "'self'",
    'img-src': "'self' data:",
    'worker-src': "'self'",
    'manifest-src': "'self'",
    'base-uri': "'self'",
    'form-action': "'self'",
    'frame-ancestors': "'none'",
  };
  let dir = '';

  const render = (
    origin: string | undefined,
  ): { status: number | null; csp: Map<string, string> | null; stderr: string } => {
    dir = mkdtempSync(join(tmpdir(), 'yawmi-csp-'));
    const target = join(dir, 'out', 'security-headers.conf');
    const env: Record<string, string> = { ...(process.env as Record<string, string>) };
    delete env.YAWMI_SUPABASE_ORIGIN;
    if (origin !== undefined) env.YAWMI_SUPABASE_ORIGIN = origin;
    delete env.YAWMI_AUTH_CAPTCHA;
    // `sh -eu`, as the image runs it (the script sets them itself as well); the paths are the
    // test's own arguments, which the image never passes. CI repeats the refusals in the image's
    // busybox shell (web-image.yml).
    const run = spawnSync('sh', ['-eu', script, join(webRoot, 'security-headers.conf'), target], { env, encoding: 'utf8' });
    if (run.error) throw run.error;
    if (!existsSync(target)) return { status: run.status, csp: null, stderr: run.stderr };
    const text = readFileSync(target, 'utf8');
    const value = /Content-Security-Policy "([^"]*)"/.exec(text)?.[1] ?? '';
    const csp = new Map(
      value.split(';').map((part) => {
        const [name = '', ...rest] = part.trim().split(/\s+/);
        return [name, rest.join(' ')] as [string, string];
      }),
    );
    expect(text.replace(/Content-Security-Policy "[^"]*"/, ''), 'nothing but the policy changes').toBe(
      readFileSync(join(webRoot, 'security-headers.conf'), 'utf8').replace(/Content-Security-Policy "[^"]*"/, ''),
    );
    return { status: run.status, csp, stderr: run.stderr };
  };

  const expectOthersUnchanged = (csp: Map<string, string>): void => {
    expect([...csp.keys()].sort()).toEqual([...Object.keys(OTHER_DIRECTIVES), 'connect-src'].sort());
    for (const [name, value] of Object.entries(OTHER_DIRECTIVES)) expect(csp.get(name), name).toBe(value);
  };

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  it.each([undefined, ''])('unset (%j): exactly the built-in policy, connect-src \'self\' alone', (origin) => {
    const { status, csp } = render(origin);
    expect(status).toBe(0);
    expect(csp?.get('connect-src')).toBe("'self'");
    expectOthersUnchanged(csp as Map<string, string>);
    expect(readFileSync(join(dir, 'out', 'security-headers.conf'), 'utf8')).toBe(readFileSync(join(webRoot, 'security-headers.conf'), 'utf8'));
  });

  it.each(['https://abcdefghijklmnop.supabase.co', 'https://auth.example.com:8443'])('%s: \'self\' plus that one origin', (origin) => {
    const { status, csp } = render(origin);
    expect(status).toBe(0);
    expect(csp?.get('connect-src')).toBe(`'self' ${origin}`);
    expectOthersUnchanged(csp as Map<string, string>);
  });

  it.each([
    '*',
    'https:',
    'data:',
    'http://abcd.supabase.co',
    'https://*.supabase.co',
    'https://abcd.supabase.co https://other.example.com',
    'https://abcd.supabase.co/auth/v1',
    'https://abcd.supabase.co/',
    'https://abcd.supabase.co?x=1',
    'https://abcd.supabase.co#x',
    " https://abcd.supabase.co",
    'https://abcd.supabase.co\nhttps://other.example.com',
    "https://abcd.supabase.co; script-src *",
    "https://abcd.supabase.co 'unsafe-inline'",
    'https://localhost',
    'abcd.supabase.co',
    // an address, not a host name (built here: the repository holds no address literal)
    `https://${['10', '0', '0', '1'].join('.')}`,
    `https://${['192', '0', '2', '7'].join('.')}:443`,
    'https://abcd.supabase.co:70000',
    'https://abcd.supabase.co:0',
  ])('refuses %j: the container does not start and nothing is rendered', (origin) => {
    const { status, csp, stderr } = render(origin);
    expect(status).not.toBe(0);
    expect(csp).toBeNull();
    expect(stderr).toContain('yawmi-csp:');
  });
});

// W17: YAWMI_AUTH_CAPTCHA, the runtime half of the CAPTCHA flag. Empty: the policy is byte for byte what
// it was. Exactly `turnstile`: the provider's one origin joins script-src and frame-src (the two
// directives its docs require: developers.cloudflare.com/turnstile/reference/content-security-policy),
// nothing else moves. The origin is a constant of the script, never read from the environment.
describe('the CAPTCHA flag of the policy rendered at start', () => {
  const script = join(webRoot, 'docker', '40-yawmi-csp.sh');
  const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
  const SUPABASE = 'https://abcdefghijklmnop.supabase.co';
  let dir = '';

  const run = (supabase: string | undefined, captcha: string | undefined) => {
    dir = mkdtempSync(join(tmpdir(), 'yawmi-csp-captcha-'));
    const target = join(dir, 'out', 'security-headers.conf');
    const env: Record<string, string> = { ...(process.env as Record<string, string>) };
    delete env.YAWMI_SUPABASE_ORIGIN;
    delete env.YAWMI_AUTH_CAPTCHA;
    if (supabase !== undefined) env.YAWMI_SUPABASE_ORIGIN = supabase;
    if (captcha !== undefined) env.YAWMI_AUTH_CAPTCHA = captcha;
    const result = spawnSync('sh', ['-eu', script, join(webRoot, 'security-headers.conf'), target], { env, encoding: 'utf8' });
    if (result.error) throw result.error;
    const text = existsSync(target) ? readFileSync(target, 'utf8') : null;
    const value = text === null ? null : (/Content-Security-Policy "([^"]*)"/.exec(text)?.[1] ?? '');
    const directives = new Map(
      (value ?? '').split(';').map((part) => {
        const [name = '', ...rest] = part.trim().split(/\s+/);
        return [name, rest.join(' ')] as [string, string];
      }),
    );
    return { status: result.status, stderr: result.stderr, text, directives };
  };
  const builtIn = readFileSync(join(webRoot, 'security-headers.conf'), 'utf8');

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  it.each([undefined, ''])('csp_unchanged_without_flag: %j renders the built-in file byte for byte, with and without the Supabase origin', (captcha) => {
    expect(run(undefined, captcha).text).toBe(builtIn);
    const withOrigin = run(SUPABASE, captcha);
    expect(withOrigin.directives.get('connect-src')).toBe(`'self' ${SUPABASE}`);
    expect(withOrigin.directives.has('script-src')).toBe(false);
    expect(withOrigin.directives.has('frame-src')).toBe(false);
  });

  it.each([undefined, SUPABASE])('csp_adds_turnstile_only: `turnstile` adds the one origin to script-src and frame-src (Supabase origin %j)', (supabase) => {
    const plain = run(supabase, undefined);
    const withCaptcha = run(supabase, 'turnstile');
    expect(withCaptcha.status).toBe(0);
    expect(withCaptcha.directives.get('script-src')).toBe(`'self' ${TURNSTILE_ORIGIN}`);
    // the app embeds no frame of its own, so `'self'` is not added: the widget's origin alone
    expect(withCaptcha.directives.get('frame-src')).toBe(TURNSTILE_ORIGIN);
    // every other directive is byte for byte what it was; connect-src in particular
    const rest = (d: Map<string, string>): [string, string][] => [...d].filter(([name]) => name !== 'script-src' && name !== 'frame-src').sort();
    expect(rest(withCaptcha.directives)).toEqual(rest(plain.directives));
    expect(withCaptcha.directives.get('connect-src')).toBe(supabase === undefined ? "'self'" : `'self' ${supabase}`);
    expect(withCaptcha.directives.get('frame-ancestors')).toBe("'none'");
    expect(withCaptcha.directives.get('form-action')).toBe("'self'");
    expect(withCaptcha.directives.get('base-uri')).toBe("'self'");
    // the origin appears exactly twice in the whole policy, and nothing but the policy changed
    expect(withCaptcha.text?.split(TURNSTILE_ORIGIN).length).toBe(3);
    expect((withCaptcha.text ?? '').replace(/Content-Security-Policy "[^"]*"/, '')).toBe(builtIn.replace(/Content-Security-Policy "[^"]*"/, ''));
  });

  it.each(['TURNSTILE', 'hcaptcha', 'turnstile;', 'turnstile https://x', ' turnstile', 'turnstile ', 'turnstile\nhcaptcha', 'turnstile\n', 'true', '1'])(
    'csp_refuses_other_values: %j stops the container with a yawmi-csp message and renders nothing, with and without the Supabase origin',
    (captcha) => {
      for (const supabase of [undefined, SUPABASE]) {
        const result = run(supabase, captcha);
        expect(result.status, `supabase ${supabase}`).not.toBe(0);
        expect(result.text).toBeNull();
        expect(result.stderr).toContain('yawmi-csp:');
        dir && rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it('keeps the Supabase refusals when the flag is on: a wider origin still stops the container', () => {
    const result = run('https://*.supabase.co', 'turnstile');
    expect(result.status).not.toBe(0);
    expect(result.text).toBeNull();
    expect(result.stderr).toContain('yawmi-csp: YAWMI_SUPABASE_ORIGIN');
  });

  it('takes the origin from a constant of the script, not from the environment', () => {
    const text = readFileSync(script, 'utf8');
    expect(text).toContain(`turnstile_origin="${TURNSTILE_ORIGIN}"`);
    expect(text).not.toMatch(/turnstile_origin="\$/);
  });
});

describe('the start script takes no override from the environment (security review, S7)', () => {
  it('reads only YAWMI_SUPABASE_ORIGIN and YAWMI_AUTH_CAPTCHA and keeps set -eu', () => {
    const text = readFileSync(join(webRoot, 'docker', '40-yawmi-csp.sh'), 'utf8');
    const names = [...new Set([...text.matchAll(/\$\{?([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]))];
    // W17 widened this list by exactly one name, the CAPTCHA flag (every other variable is lowercase)
    expect([...names].sort()).toEqual(['YAWMI_AUTH_CAPTCHA', 'YAWMI_SUPABASE_ORIGIN']);
    expect(text).toMatch(/^set -eu$/m);
  });

  it('runs the refusals again in the built image (busybox sh) in CI', () => {
    const workflow = readFileSync(join(repoRoot, '.github/workflows/web-image.yml'), 'utf8');
    for (const value of ['*', 'https:', 'data:', 'https://*.supabase.co', 'https://abcd.supabase.co/auth/v1', 'https://abcd.supabase.co:70000']) {
      expect(workflow, value).toContain(`'${value}'`);
    }
  });
});

describe('the CAPTCHA refusals in CI (csp_captcha_refusals_in_ci)', () => {
  it('runs the turnstile smoke run and every refused value again in the built image (busybox sh)', () => {
    const workflow = readFileSync(join(repoRoot, '.github/workflows/web-image.yml'), 'utf8');
    expect(workflow).toContain('-e YAWMI_AUTH_CAPTCHA=turnstile');
    expect(workflow).toContain('https://challenges.cloudflare.com');
    for (const value of ['TURNSTILE', 'hcaptcha', 'turnstile;', 'turnstile https://x', ' turnstile']) {
      expect(workflow, value).toContain(`'${value}'`);
    }
    expect(workflow).toContain('YAWMI_AUTH_CAPTCHA=$value');
  });
});

describe('Dockerfile', () => {
  const dockerfile = readFileSync(join(webRoot, 'Dockerfile'), 'utf8');
  const froms = [...dockerfile.matchAll(/^FROM\s+(\S+)/gim)].map((m) => m[1] as string);

  it('builds with node 24 alpine and serves with a pinned nginx-unprivileged', () => {
    expect(froms).toHaveLength(2);
    expect(froms[0]).toMatch(/^node:24\.\d+\.\d+-alpine\d+\.\d+$/);
    expect(froms[1]).toMatch(/^nginxinc\/nginx-unprivileged:\d+\.\d+\.\d+-alpine\d+\.\d+$/);
    for (const from of froms) expect(from).not.toMatch(/latest|\$/);
  });

  it('runs npm ci and the build, then copies dist and the config into nginx', () => {
    // install scripts of dependencies never run inside the image build
    expect(dockerfile).toMatch(/npm ci --ignore-scripts/);
    expect(dockerfile).toMatch(/npm run build/);
    expect(dockerfile).toMatch(/COPY --from=build \/app\/dist \/usr\/share\/nginx\/html/);
    expect(dockerfile).toMatch(/COPY nginx\.conf \/etc\/nginx\/conf\.d\/default\.conf/);
    // PR 75 (specification change): the headers are rendered at start from the built-in policy,
    // so the file is copied beside nginx's and nginx's path links to the rendered copy in /tmp.
    expect(dockerfile).toMatch(/COPY security-headers\.conf \/etc\/yawmi\/security-headers\.conf/);
    expect(dockerfile).toMatch(/COPY --chmod=755 docker\/40-yawmi-csp\.sh \/docker-entrypoint\.d\/40-yawmi-csp\.sh/);
    expect(dockerfile).toMatch(/ln -sf \/tmp\/yawmi\/security-headers\.conf \/etc\/nginx\/security-headers\.conf/);
  });

  it('dockerfile_has_captcha_args: takes both CAPTCHA build variables, empty by default (off)', () => {
    expect(dockerfile).toMatch(/^ARG VITE_AUTH_CAPTCHA=""$/m);
    expect(dockerfile).toMatch(/^ARG VITE_AUTH_CAPTCHA_SITE_KEY=""$/m);
    const workflow = readFileSync(join(repoRoot, '.github/workflows/web-image.yml'), 'utf8');
    expect(workflow).toContain('VITE_AUTH_CAPTCHA: ${{ vars.YAWMI_AUTH_CAPTCHA }}');
    expect(workflow).toContain('VITE_AUTH_CAPTCHA_SITE_KEY: ${{ vars.YAWMI_AUTH_CAPTCHA_SITE_KEY }}');
    expect(workflow).toContain('--build-arg VITE_AUTH_CAPTCHA \\');
    expect(workflow).toContain('--build-arg VITE_AUTH_CAPTCHA_SITE_KEY \\');
  });

  it('dockerfile_has_signup_arg: sign-up is closed in the build unless the repository variable says true', () => {
    expect(dockerfile).toMatch(/^ARG VITE_SIGNUP_OPEN=""$/m);
    const workflow = readFileSync(join(repoRoot, '.github/workflows/web-image.yml'), 'utf8');
    expect(workflow).toContain('VITE_SIGNUP_OPEN: ${{ vars.YAWMI_SIGNUP_OPEN }}');
    expect(workflow).toContain('--build-arg VITE_SIGNUP_OPEN \\');
  });

  it('probes the loopback IPv4 address, not localhost', () => {
    expect(dockerfile).toMatch(/HEALTHCHECK[\s\S]*http:\/\/127\.0\.0\.1:8080\/healthz/);
  });

  it('keeps env files, coverage and local overrides out of the build context', () => {
    const ignored = readFileSync(join(webRoot, '.dockerignore'), 'utf8').split(/\r?\n/);
    expect(ignored).toEqual(expect.arrayContaining(['node_modules', 'dist', '.env*', 'coverage', '*.local']));
  });

  it('stays non-root, exposes 8080 and has a healthcheck', () => {
    expect(dockerfile).toMatch(/^USER\s+(nginx|101)\s*$/m);
    expect(dockerfile).toMatch(/^EXPOSE 8080$/m);
    expect(dockerfile).toMatch(/^HEALTHCHECK\b/m);
  });
});

describe('deploy wiring', () => {
  const compose = readFileSync(join(repoRoot, 'deploy/compose/yawmi-api.api.yml'), 'utf8');

  it('adds a yawmi-web service on a pinned image with a priority-1 catch-all router', () => {
    expect(compose).toMatch(/^ {2}yawmi-web:/m);
    expect(compose).toMatch(/image: ghcr\.io\/nexgen94\/yawmi-web:\d+\.\d+\.\d+/);
    // the host is required (`:?`): an empty one would serve the default certificate (D-7)
    expect(compose).toContain(
      'traefik.http.routers.yawmi-web.rule=Host(`${YAWMI_API_HOST:?YAWMI_API_HOST is required}`)"',
    );
    expect(compose).toContain('traefik.http.routers.yawmi-web.priority=1"');
    expect(compose).toContain('traefik.http.services.yawmi-web.loadbalancer.server.port=8080"');
  });

  it('keeps the compose file within the Docker Manager limit', () => {
    expect(compose.length).toBeLessThanOrEqual(8192);
  });

  it('has an image workflow that fires on web-v* tags and pushes yawmi-web', () => {
    const path = join(repoRoot, '.github/workflows/web-image.yml');
    expect(existsSync(path)).toBe(true);
    const workflow = readFileSync(path, 'utf8');
    expect(workflow).toContain('"web-v*"');
    expect(workflow).toContain('ghcr.io/nexgen94/yawmi-web');
    expect(workflow).toMatch(/docker build[\s\S]*\sweb\s*$/m);
    expect(workflow).toContain('gzip');
    expect(workflow).toContain('nosniff');
    expect(workflow).toContain('no-referrer');
  });
});

// C-48: the error tracker's ingest origin, written at build into /etc/yawmi/error-origin from the build's
// DSN (Dockerfile). Absent or empty: the policy is byte for byte the built-in one. Set: that one origin
// joins connect-src (after the Supabase origin when both are set), checked like the Supabase origin.
describe('the error tracker origin in the policy rendered at start', () => {
  const script = join(webRoot, 'docker', '40-yawmi-csp.sh');
  const builtIn = readFileSync(join(webRoot, 'security-headers.conf'), 'utf8');
  let dir = '';

  const render = (errorOrigin: string | undefined, supabase = ''): { status: number | null; text: string | null; stderr: string } => {
    dir = mkdtempSync(join(tmpdir(), 'yawmi-csp-error-'));
    const target = join(dir, 'out', 'security-headers.conf');
    const originFile = join(dir, 'error-origin');
    if (errorOrigin !== undefined) writeFileSync(originFile, errorOrigin);
    const env: Record<string, string> = { ...(process.env as Record<string, string>), YAWMI_SUPABASE_ORIGIN: supabase };
    delete env.YAWMI_AUTH_CAPTCHA;
    const run = spawnSync('sh', ['-eu', script, join(webRoot, 'security-headers.conf'), target, originFile], { env, encoding: 'utf8' });
    if (run.error) throw run.error;
    return { status: run.status, text: existsSync(target) ? readFileSync(target, 'utf8') : null, stderr: run.stderr };
  };
  const connectSrc = (text: string | null): string => /connect-src ([^;]*);/.exec(text ?? '')?.[1] ?? '';

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  it.each([undefined, '', '\n'])('absent or empty (%j): exactly the built-in policy', (errorOrigin) => {
    const { status, text } = render(errorOrigin);
    expect(status).toBe(0);
    expect(text).toBe(builtIn);
  });

  it('set: \'self\' plus that one origin, and nothing else changes', () => {
    const { status, text } = render('https://o1.ingest.example.com\n');
    expect(status).toBe(0);
    expect(connectSrc(text)).toBe("'self' https://o1.ingest.example.com");
    expect(text?.replace(/connect-src [^;]*;/, "connect-src 'self';")).toBe(builtIn);
  });

  it('set with the Supabase origin: both, the Supabase origin first', () => {
    const { status, text } = render('https://o1.ingest.example.com', 'https://abcd.supabase.co');
    expect(status).toBe(0);
    expect(connectSrc(text)).toBe("'self' https://abcd.supabase.co https://o1.ingest.example.com");
  });

  it.each([
    'https://publickey@o1.ingest.example.com/1', // a DSN the build could not turn into an origin
    'http://o1.ingest.example.com',
    'https://*.ingest.example.com',
    'https://o1.ingest.example.com/api',
    "https://o1.ingest.example.com; script-src *",
    'https://o1.ingest.example.com https://other.example.com',
    `https://${['192', '0', '2', '7'].join('.')}`,
  ])('refuses %j: the container does not start and nothing is rendered', (errorOrigin) => {
    const { status, text, stderr } = render(errorOrigin);
    expect(status).not.toBe(0);
    expect(text).toBeNull();
    expect(stderr).toContain('yawmi-csp: the error-origin file');
  });
});
