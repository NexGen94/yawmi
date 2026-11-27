// Tokens in the shape of the server's: what the client reads of them is the `uid` claim alone.

const b64 = (value: unknown): string =>
  btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

/** A Yawmi access token that names `uid` (the signature is the server's business). */
export const tokenFor = (uid: string): string => `${b64({ alg: 'HS256' })}.${b64({ sub: 'dev', kind: 'web', uid })}.sig`;

export const USER_A = '0193a000-0000-7000-8000-00000000000a';
export const USER_B = '0193b000-0000-7000-8000-00000000000b';
export const OWNER = '0193c000-0000-7000-8000-00000000000c';
