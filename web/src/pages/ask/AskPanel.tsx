/// <reference types="vite/client" />
// (for the stylesheet import below: the test tsconfig does not load vite client types itself)

import { useEffect, useRef, useState } from 'preact/hooks';

import {
  type AskRange,
  askState,
  isBusy,
  newConversation,
  pageFocused,
  readAccount,
  readConsent,
  retryTurn,
  setDraft,
  setRange,
  startTurn,
  type Turn,
  type TurnPhase,
  useAskState,
} from '../../ai/conversation';
import { ConsentNotice, SENT_ITEMS } from '../../ai/ConsentDialog';
import { acceptInsight, type GroundedInsight, UNAVAILABLE_TEXT } from '../../ai/guard';
import { PROVIDER_LABELS } from '../../ai/providers';
import { SourceCards } from '../../ai/SourceCards';
import { type AiResult, unwrapAi, useAi } from '../../ai/useAi';
import '../../ai/ai.css';
import { api } from '../../api/client';
import { scopeFetch } from '../../data/cache';
import { userHour } from '../../lib/day-part';
import { fmt } from '../../lib/format';
import { OFFLINE_NOTE } from '../../lib/notes';
import { useSettings } from '../../settings/data';
import { useMedia } from '../../shell/useMedia';
import { Button } from '../../ui/Button';
import { Disclosure } from '../../ui/Disclosure';
import { Field } from '../../ui/Field';
import { Icon } from '../../ui/Icon';
import { max, plus, send as sendIcon } from '../../ui/icons';
import { Skeleton } from '../../ui/Skeleton';
import { RangeChips } from './RangeChips';
import { Suggestions } from './Suggestions';

// The side panel takes it from this chunk, so the store stays out of the first load.
export { expandFrom } from '../../ai/conversation';

/** What the server takes as a question (`AskRequest.question`). */
const QUESTION_MAX = 500;

/** The questions a person who is not the owner can send in a day (D-118 amendment 2). The server counts them; no
 *  route tells the browser how many are left, so the line says the allowance, not the remainder (V3-10B). */
export const DAILY_ASKS = 3;

/** Where the consent and the memory are managed (the link of the privacy line and of the calm state). */
const AI_SETTINGS = '/settings?section=ai';

/** The line under the field: the assistant may be wrong, and everything that goes with a question and to whom: the
 *  data of the range, the memory the server attaches, and «رسالتي» and «رؤيتي» when the consent includes them. */
function privacyLine(provider: keyof typeof PROVIDER_LABELS | null, personalText: boolean): string {
  const to = provider === null ? 'مزوّد الذكاء' : PROVIDER_LABELS[provider];
  const mission = personalText ? '، ونص «رسالتي» و«رؤيتي»' : '';
  return `قد يخطئ المساعد؛ تُراجَع التفاصيل قبل الاعتماد. مع كل سؤال يُرسل إلى ${to}: بيانات النطاق المختار، و${SENT_ITEMS[3]}${mission}.`;
}

interface LeaveProps {
  /** In the side panel: a link that leaves for another page closes the panel first. */
  onLeave?(): void;
}

/** «إعدادات الذكاء». A plain click in the panel closes it, then the router follows the link; a click that opens a new
 *  tab or window leaves the panel as it is. */
function SettingsLink({ onLeave, class: cls }: LeaveProps & { class: string }) {
  return (
    <a
      class={cls}
      href={AI_SETTINGS}
      onClick={(event) => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        onLeave?.();
      }}
    >
      إعدادات الذكاء
    </a>
  );
}

// What the answer reads (api/yawmi/ai/grounding.py): the habits, the milestones and goals, and the recorded days
// (journal, mood, focus, breath). Never the task list, so no line here promises it.
/** Where the thread of the page scrolls on its own: the media of ai.css's window-tall card. */
const THREAD_SCROLLS = '(min-width: 900px) and (min-height: 560px)';
/** The short window of ai.css: the card scrolls as a whole and its composer is compact. */
const SHORT_WINDOW = '(min-width: 900px) and (max-height: 559.98px)';

export const LEAD = 'سؤال عن الأيام المسجّلة والعادات والأهداف، بإجابات تذكر مصادرها.';
const LOADING = 'جارٍ القراءة من العادات والأهداف والأيام المسجّلة';

/** Two questions to follow an answer with: fixed texts, so nothing of the answer travels with them. */
const FOLLOW_UPS = ['ما المتأخر الآن؟', 'أي هدف يحتاج انتباهاً؟', 'ما الترتيب المقترح لليوم؟'] as const;

function settle(result: AiResult<GroundedInsight>, lines: 1 | 2): TurnPhase {
  switch (result.kind) {
    case 'ok': {
      const accepted = acceptInsight(result.value, lines);
      return accepted === null ? { kind: 'error', message: UNAVAILABLE_TEXT } : { kind: 'ok', insight: accepted };
    }
    case 'consent_required':
      return { kind: 'consent' };
    case 'offline':
      return { kind: 'offline' };
    case 'limited':
      return { kind: 'limited', message: result.message };
    case 'unavailable':
      // the service-wide daily ceiling: asking again now would be refused again, like the meter's own 429
      if (result.code === 'ai_global_limit') return { kind: 'limited', message: result.message };
      return result.code === undefined ? { kind: 'error', message: result.message } : { kind: 'error', message: result.message, code: result.code };
    default:
      return { kind: 'error', message: result.message };
  }
}

/** Sends questions into the store: the body is the question and the range, nothing else (the server builds the
 *  sources). Each view that sends holds its own consent dialog. */
function useAsk() {
  const ai = useAi();
  const settings = useSettings();
  const lines = useRef<1 | 2>(2);
  // the look at the answer uses the lines the person asked for when it arrives, not when it was asked
  lines.current = settings.data?.ai_lines ?? 2;
  const call = (question: string, range: AskRange) => (): Promise<TurnPhase> => {
    // taken before any await: the request is tied to the person in force now (SEC-5)
    const fetch = scopeFetch();
    return ai
      .run(() => api.POST('/v1/ask', { body: { question, range }, fetch }).then(unwrapAi))
      .then((result) => {
        // a consent given in the dialog meanwhile changes what the privacy line must say
        readConsent();
        return settle(result, lines.current);
      });
  };
  return {
    ask: (question: string, range: AskRange = askState().range): void => startTurn(question, range, call(question, range)),
    retry: (turn: Turn): void => retryTurn(turn.id, call(turn.question, turn.range)),
    dialog: ai.dialog,
  };
}

/** The last turn says the assistant is not open to this account: the calm state, and nothing more can be sent. */
function closedFor(turn: Turn | undefined, owner: boolean | null): boolean {
  return turn?.phase.kind === 'error' && turn.phase.code === 'ai_not_configured' && owner !== true;
}

interface TurnViewProps extends LeaveProps {
  turn: Turn;
  last: boolean;
  maxLines: 1 | 2;
  owner: boolean | null;
  onRetry(turn: Turn): void;
  onAsk(question: string): void;
  busy: boolean;
}

function TurnView({ turn, last, maxLines, owner, onRetry, onAsk, busy, onLeave }: TurnViewProps) {
  // The lines the person asked for may arrive after the reply: a reply longer than them is never shown (guard).
  const phase: TurnPhase =
    turn.phase.kind === 'ok' && acceptInsight(turn.phase.insight, maxLines) === null ? { kind: 'error', message: UNAVAILABLE_TEXT } : turn.phase;
  let reply;
  switch (phase.kind) {
    case 'loading':
      reply = (
        <div class="ask-reply state-frame" aria-busy="true">
          <span class="state-text" role="status">
            {LOADING}
          </span>
          <Skeleton inlineSize="90%" />
          <Skeleton inlineSize="70%" />
        </div>
      );
      break;
    case 'ok': {
      const { insight } = phase;
      const cards = insight.cards ?? [];
      const days = insight.days ?? [];
      reply = (
        <div class="ask-reply">
          <p class="ai-kicker">تقدير</p>
          {insight.lines.slice(0, maxLines).map((line, i) => (
            <p key={`${i}-${line}`} class="ai-line">
              {line}
            </p>
          ))}
          {insight.question && <p class="ai-question">{insight.question}</p>}
          {(cards.length > 0 || days.length > 0) && (
            <Disclosure summary={`المصادر (${fmt.num(cards.length)})`}>
              <SourceCards cards={cards} days={days} />
            </Disclosure>
          )}
          {last && (
            <div class="ask-actions">
              <Button disabled={busy} onClick={() => onRetry(turn)}>
                إعادة التوليد
              </Button>
            </div>
          )}
          {last && (
            <div class="ask-follow" role="group" aria-label="أسئلة للمتابعة">
              {FOLLOW_UPS.filter((q) => q !== turn.question)
                .slice(0, 2)
                .map((q) => (
                  <button key={q} type="button" class="chip" disabled={busy} onClick={() => onAsk(q)}>
                    {q}
                  </button>
                ))}
            </div>
          )}
        </div>
      );
      break;
    }
    case 'consent':
      reply = <ConsentNotice onEnable={() => onRetry(turn)} />;
      break;
    case 'offline':
      reply = (
        <div class="ask-reply state-message">
          <p class="state-text">{OFFLINE_NOTE}</p>
          <Button onClick={() => onRetry(turn)}>إعادة المحاولة</Button>
        </div>
      );
      break;
    case 'limited':
      // the server's own text, and no retry: asking again now would be refused again
      reply = (
        <div class="ask-reply state-message" role="alert">
          <p class="state-text">{phase.message}</p>
        </div>
      );
      break;
    case 'error':
      // Not open to this account yet (D-168, D-134): a calm state, never the raw error of the server.
      reply = closedFor(turn, owner) ? (
        <div class="ask-reply ask-closed">
          <h3 class="ask-closed-title">المساعد غير متاح</h3>
          <p class="state-text">يعمل في هذه المرحلة لحساب المالك وحده، وبعد تهيئة الذكاء على الخادم. وباقي «يومي» يعمل كالمعتاد.</p>
          <SettingsLink class="ask-closed-link" onLeave={onLeave} />
        </div>
      ) : (
        <div class="ask-reply state-message" role="alert">
          <p class="state-text">{phase.message}</p>
          <Button onClick={() => onRetry(turn)}>إعادة المحاولة</Button>
        </div>
      );
      break;
  }
  return (
    <li class="ask-turn">
      <p class="ask-bubble">{turn.question}</p>
      {reply}
    </li>
  );
}

export interface AskBodyProps extends LeaveProps {
  /** In the side panel: «توسيع إلى صفحة كاملة» moves the conversation to /ask. */
  onExpand?(): void;
  /** On the page the thread scrolls on its own (wide screens): it can take the focus, and it follows the latest turn. */
  scroll?: boolean;
}

/** The conversation: the empty state with its suggestions, or the turns. In the side panel its tools come first. */
export function AskBody({ onExpand, onLeave, scroll = false }: AskBodyProps) {
  const s = useAskState();
  const settings = useSettings();
  const maxLines = settings.data?.ai_lines ?? 2;
  const asker = useAsk();
  const busy = isBusy(s);
  const turns = s.current.turns;
  // The thread scrolls on its own only on the page, in a window wide and tall enough (ai.css); elsewhere the card or
  // the page scrolls, and the thread is no region to focus.
  const scrolls = useMedia(THREAD_SCROLLS) && scroll;
  const root = useRef<HTMLDivElement>(null);
  const latest = turns.at(-1);
  // A new turn, and its answer when it lands, are brought into view at the end of the thread.
  useEffect(() => {
    const el = root.current;
    if (scrolls && el && latest) el.scrollTop = el.scrollHeight;
  }, [scrolls, latest?.id, latest?.phase.kind]);
  return (
    <div
      class="ask-body"
      ref={root}
      {...(scrolls ? { tabIndex: 0, role: 'region', 'aria-label': 'نص المحادثة' } : {})}
    >
      {onExpand && (
        <div class="ask-tools">
          <button type="button" class="icon-btn" aria-label="محادثة جديدة" title="محادثة جديدة" onClick={newConversation}>
            <Icon icon={plus} />
          </button>
          <button type="button" class="icon-btn" aria-label="توسيع إلى صفحة كاملة" title="توسيع إلى صفحة كاملة" onClick={onExpand}>
            <Icon icon={max} />
          </button>
        </div>
      )}
      {turns.length === 0 ? (
        <div class="ask-empty">
          <h3 class="ask-hello">{userHour() < 12 ? 'صباح الخير' : 'مساء الخير'}</h3>
          <p class="ask-lead">{LEAD}</p>
          <p class="ask-note">في هذه المرحلة: قراءة وإجابة فقط، دون تعديل على البيانات.</p>
          <Suggestions disabled={busy} range={s.range} onAsk={(q, range) => asker.ask(q, range)} />
        </div>
      ) : (
        <ol class="ask-turns" aria-label="المحادثة">
          {turns.map((turn, i) => (
            <TurnView
              key={turn.id}
              turn={turn}
              last={i === turns.length - 1}
              maxLines={maxLines}
              owner={s.owner}
              busy={busy}
              onRetry={asker.retry}
              onAsk={(q) => asker.ask(q)}
              onLeave={onLeave}
            />
          ))}
        </ol>
      )}
      {asker.dialog}
    </div>
  );
}

export interface AskFootProps extends LeaveProps {
  /** On the page the field takes the focus once, after the panel was expanded into it. */
  place: 'drawer' | 'page';
}

/** The composer, pinned under the conversation: the range, the field with «إرسال», the privacy line and the quota. */
export function AskFoot({ place, onLeave }: AskFootProps) {
  const s = useAskState();
  const asker = useAsk();
  // An empty question said nothing (R-handover m-8): now the field says why and takes the focus.
  const [missing, setMissing] = useState(false);
  const box = useRef<HTMLFormElement>(null);
  const busy = isBusy(s);
  const closed = closedFor(s.current.turns.at(-1), s.owner);
  const privacy = privacyLine(s.provider, s.personalText);
  // a short window on the page: the range folds into a select on the field's row, so the pinned composer fits
  const compact = useMedia(SHORT_WINDOW) && place === 'page';
  const field = (): HTMLElement | null => box.current?.querySelector<HTMLElement>('.field-input') ?? null;

  // Each opening reads the account again (the consent may have changed since); the composer is there whenever the
  // conversation is, in the panel and on the page.
  useEffect(readAccount, []);

  useEffect(() => {
    if (place === 'page' && askState().focusPage) {
      field()?.focus();
      pageFocused();
    }
  }, []);

  const submit = (): void => {
    // the store as it is now, not as this render saw it: a key typed just before is already in it
    const now = askState();
    if (isBusy(now) || closedFor(now.current.turns.at(-1), now.owner)) return;
    if (now.draft.trim() === '') {
      setMissing(true);
      field()?.focus();
      return;
    }
    setMissing(false);
    asker.ask(now.draft.trim());
  };

  return (
    <form
      class="ask-composer"
      ref={box}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        // Enter sends, Shift+Enter starts a new line (the field's own keys, not a shortcut of the app)
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        if (!(event.target instanceof HTMLTextAreaElement)) return;
        event.preventDefault();
        submit();
      }}
    >
      {!compact && <RangeChips value={s.range} onChange={setRange} disabled={busy || closed} />}
      <div class="ask-input">
        {compact && <RangeChips compact value={s.range} onChange={setRange} disabled={busy || closed} />}
        <Field
          label="السؤال"
          multiline
          value={s.draft}
          maxLength={QUESTION_MAX}
          disabled={closed}
          placeholder="سؤال عن الأيام أو العادات أو الأهداف"
          error={missing ? 'يلزم نص السؤال.' : undefined}
          onInput={(text) => {
            setDraft(text);
            if (text.trim() !== '') setMissing(false);
          }}
        />
        <button type="submit" class="icon-btn ask-send" aria-label="إرسال" title="إرسال" disabled={busy || closed}>
          <Icon icon={sendIcon} flip />
        </button>
      </div>
      <p class="ask-privacy">
        {/* in a short window the text keeps one line: the whole of it stays in the title */}
        <span class="ask-privacy-text" title={privacy}>
          {privacy}
        </span>{' '}
        <SettingsLink class="ask-privacy-link" onLeave={onLeave} />
      </p>
      {s.owner === false && <p class="ask-quota">{`${fmt.num(DAILY_ASKS)} طلبات في اليوم لهذا الحساب، ويتجدد الرصيد عند منتصف الليل.`}</p>}
      {asker.dialog}
    </form>
  );
}

/** The conversation and its composer together: the body of the /ask page (and of a panel drawn on its own). */
export function AskPanel() {
  return (
    <div class="ask-panel">
      <AskBody scroll />
      <AskFoot place="page" />
    </div>
  );
}
