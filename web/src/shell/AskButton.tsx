import { openAsk } from '../ask/controller';
import { Icon } from '../ui/Icon';
import { spark } from '../ui/icons';

// «سؤال» (D-171 #6: the assistant is «مساعد يومي», its button «سؤال»). In the top bar it is a pill with the
// spark and the word; on a phone it is the round spark of the header capsule. Either way its accessible name is
// «سؤال». No keyboard shortcut opens it: the button is the way.
export function AskButton({ round = false }: { round?: boolean }) {
  return (
    <button type="button" class={round ? 'ask-pill ask-round' : 'ask-pill'} aria-label="سؤال" title="سؤال لمساعد يومي" onClick={() => openAsk()}>
      <Icon icon={spark} />
      {!round && <span>سؤال</span>}
    </button>
  );
}
