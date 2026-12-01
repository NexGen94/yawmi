// W2: the product owner is an ordinary user. No public route moves ownership of data, so no web code
// may name the removed claim route, its dialog, its client call or the browser-side adoption of
// earlier data (`adoptUser`). The owner's data is linked on the server by the operator.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', 'src');
const GONE = ['claim-owner', 'claimOwner', 'ClaimDialog', 'adoptUser', 'carryFrom', 'settings-claim', 'ClaimRequest'];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

describe('no web code names the removed owner claim', () => {
  const all = files(SRC).filter((path) => /\.(ts|tsx|css)$/.test(path));

  it('reads the source tree it is meant to guard', () => {
    expect(all.length).toBeGreaterThan(100);
  });

  it.each(GONE)('«%s» appears nowhere in src', (word) => {
    const hits = all.filter((path) => readFileSync(path, 'utf8').includes(word));
    expect(hits).toEqual([]);
  });

  it('the generated API types have no claim route', () => {
    const schema = readFileSync(join(SRC, 'api', 'schema.d.ts'), 'utf8');
    expect(schema).not.toContain('/v1/auth/claim-owner');
  });

  it('the outbox keeps no code to move records between databases (the old store is not migrated)', () => {
    const outbox = readFileSync(join(SRC, 'sync', 'outbox.ts'), 'utf8');
    for (const word of ['moveStores', 'moveStore', 'deleteDatabase', 'moving']) expect(outbox).not.toContain(word);
  });
});
