import { keySeparator, type Shortcut } from '../lib/shortcuts';

/** The keys of one shortcut. Each key is a `<bdi><kbd>`; a sequence reads in the Arabic direction (first
 *  key at the inline start, joined by «ثم»), alternatives are joined by «أو», and a chord keeps its Latin
 *  order in ONE key («Ctrl+K») inside an isolated left-to-right span. */
export function Keys({ shortcut }: { shortcut: Shortcut }) {
  if (shortcut.kind === 'chord') {
    return (
      <span class="sc-keys" dir="ltr">
        <bdi>
          <kbd>{shortcut.keys.join(keySeparator(shortcut))}</kbd>
        </bdi>
      </span>
    );
  }
  const sep = keySeparator(shortcut);
  return (
    <span class="sc-keys">
      {shortcut.keys.map((key, i) => (
        <span key={key}>
          {i > 0 && ` ${sep} `}
          <bdi>
            <kbd>{key}</kbd>
          </bdi>
        </span>
      ))}
    </span>
  );
}
