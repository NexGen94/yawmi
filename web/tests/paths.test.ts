// Where a sign-in may go back to (security review of PR 75, S1): a path of this site only, also
// after the URL parser has normalised it.
import { describe, expect, it } from 'vitest';

import { loginPath, safeNext } from '../src/auth/paths';

describe('safeNext', () => {
  it.each([
    ['/goals', '/goals'],
    ['/goals?view=table', '/goals?view=table'],
    ['/habits/english?tab=days', '/habits/english?tab=days'],
    ['/', '/'],
    ['/a/../review', '/review'],
    ['/%2F%2Fevil.com', '/%2F%2Fevil.com'],
    ['/settings?claim=1#x', '/settings?claim=1'],
  ])('keeps the path of this site %j as %j', (input, output) => {
    expect(safeNext(input)).toBe(output);
  });

  it.each([
    '//evil.com',
    '///evil.com',
    '/\\evil.com',
    '\\\\evil.com',
    '/.//evil.com',
    '/..//evil.com',
    '/a/..//evil.com',
    '/%2e//evil.com',
    '/%2E%2E//evil.com',
    '/./%2e//evil.com',
    'https://evil.com/x',
    'http://evil.com',
    'javascript:alert(1)',
    'evil.com',
    '',
    '/\tevil',
    '/\n/evil.com',
    '/login',
    '/login/callback?code=x',
    '/pair',
  ])('refuses %j and goes home', (input) => {
    expect(safeNext(input)).toBe('/');
  });

  it('never returns anything that starts with two slashes or a backslash, whatever it is given', () => {
    const tricky = ['/.', '/..', '/%2e', '/%2E', '/a/..', '/./.', '/.%2e'];
    for (const head of tricky) {
      for (const tail of ['//evil.com', '/\\evil.com', '//', '/%2F/evil.com']) {
        const out = safeNext(head + tail);
        expect(out, head + tail).toMatch(/^\/(?:$|[^/\\])/);
        expect(new URL(out, 'https://app.example').origin, head + tail).toBe('https://app.example');
      }
    }
  });

  it('builds the sign-in address with a safe return only', () => {
    expect(loginPath('/goals')).toBe('/login?next=%2Fgoals');
    expect(loginPath('/.//evil.com')).toBe('/login');
  });
});
