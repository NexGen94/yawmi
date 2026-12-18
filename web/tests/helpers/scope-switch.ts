// What the SEC-7 page tests share: A in force on a fresh device, the token each request went out with, a request
// held until the test releases it, and the short wait after which a request that was going to go out has.
import { setAccessToken } from '../../src/api/auth';
import { setCurrentUser } from '../../src/sync/scope';
import { freshDevice } from './scope-fixtures';
import { tokenFor, USER_A } from './tokens';

/** The Authorization header of a request A sent. */
export const A_AUTH = `Bearer ${tokenFor(USER_A)}`;

/** A fresh device with A signed in: the person and the token both A's. */
export function startAsA(): void {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
}

/** One request as the page sent it: its method, its path and the token it carried. */
export interface Sent {
  method: string;
  path: string;
  auth: string | null;
}

/** The request a `fetch(input, init)` call made, and what it carried. */
export function sentOf(input: RequestInfo | URL, init?: RequestInit): { request: Request; sent: Sent } {
  const request = input instanceof Request ? input : new Request(input, init);
  const auth = new Headers(init?.headers).get('Authorization') ?? request.headers.get('Authorization');
  return { request, sent: { method: request.method, path: new URL(request.url).pathname, auth } };
}

/** Long enough for a request the page was going to send to have gone out and been answered. */
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));

/** One request held until the test releases it with its answer. */
export interface Hold<T> {
  /** Resolves when the held request is reached; `release` answers it. */
  reached(): boolean;
  wait(): Promise<T>;
  release(answer: T): void;
}

/** A hold for the next request that asks for it (`wait`), released by the test. */
export function holdOnce<T>(): Hold<T> {
  let answer: ((value: T) => void) | null = null;
  return {
    reached: () => answer !== null,
    wait: () => new Promise<T>((resolve) => (answer = resolve)),
    release: (value) => answer?.(value),
  };
}
