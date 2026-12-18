import { useEffect, useRef } from 'preact/hooks';

import { askState, openPast, newConversation, useAskState } from '../../ai/conversation';
import { openAsk } from '../../ask/controller';
import { navigate } from '../../lib/navigate';
import { Icon } from '../../ui/Icon';
import { plus } from '../../ui/icons';
import { min } from '../../ui/page-icons';
import { AskPanel } from './AskPanel';

/** The title of a conversation in the list and the header: its first question. */
const titleOf = (turns: readonly { question: string }[]): string => turns[0]?.question ?? 'محادثة جديدة';

/** «تصغير إلى لوحة جانبية»: back to the page the panel was expanded from, with the panel open on the same conversation. */
function collapse(): void {
  const back = askState().returnPath;
  navigate(back !== null && back !== '/ask' ? back : '/');
  openAsk();
}

/** `/ask`: «مساعد يومي» across the whole width (V3-10A): the conversation in a card, and beside it the conversations of
 *  this session. Nothing is kept past the session in phase A (V3-10B saves them). */
export default function AskPage() {
  const s = useAskState();
  const head = useRef<HTMLHeadingElement>(null);
  // The entry chosen in the list leaves it (it is the current one now): the focus goes to the heading it became.
  const chose = useRef(false);
  useEffect(() => {
    if (!chose.current) return;
    chose.current = false;
    head.current?.focus();
  }, [s.current.id]);
  return (
    <div class="ask-page">
      <h1 class="visually-hidden">مساعد يومي</h1>
      <section class="ask-main" aria-label="المحادثة الحالية">
        <div class="ask-main-head">
          <h2 class="ask-main-title" ref={head} tabIndex={-1}>{titleOf(s.current.turns)}</h2>
          <div class="ask-main-tools">
            {/* one column only: the history column holds «محادثة جديدة» on a wide screen */}
            <button type="button" class="icon-btn ask-main-new" aria-label="محادثة جديدة" title="محادثة جديدة" onClick={newConversation}>
              <Icon icon={plus} />
            </button>
            <button type="button" class="icon-btn" aria-label="تصغير إلى لوحة جانبية" title="تصغير إلى لوحة جانبية" onClick={collapse}>
              <Icon icon={min} />
            </button>
          </div>
        </div>
        <AskPanel />
      </section>
      <section class="ask-history" aria-label="المحادثات السابقة">
        <button type="button" class="btn btn-quiet ask-new" onClick={newConversation}>
          محادثة جديدة
        </button>
        {s.past.length === 0 ? (
          <p class="ask-history-empty">لا محادثات في هذه الجلسة.</p>
        ) : (
          <ul class="ask-history-list">
            {s.past.map((c) => (
              <li key={c.id}>
                <button type="button" class="ask-history-item" onClick={() => {
                    chose.current = true;
                    openPast(c.id);
                  }}
                >
                  {titleOf(c.turns)}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
