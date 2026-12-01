import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';

import { currentGroup, groupsCurrentFirst } from '../habits/groups';
import { isDoneToday, polarityOf, useHabitsToday } from '../habits/useHabitsToday';
import { markTicked } from '../pages/home/install';
import { useDayEntries } from '../pages/home/useDayEntries';
import { useLogNote } from '../pages/home/useLogNote';
import { CloseButton } from '../ui/CloseButton';
import { useModalLayer } from '../ui/layer';
import { StateFrame } from '../ui/StateFrame';
import { Toast } from '../ui/Toast';
import { onQuickLogOpen } from './overlays';
import { useMedia, WIDE } from './useMedia';

/** «تسجيل عادة»: the habits still due today (build habits, not done, not skipped), the current group
 *  first with «الآن». One tap logs through the page's own `tick`, then «تراجع» takes it back. The last
 *  row is «عادة جديدة». */
export function QuickLogList({ onNavigate }: { onNavigate(): void }) {
  const habits = useHabitsToday();
  const entries = useDayEntries(habits.day);
  const note = useLogNote(habits);
  // The row the person just tapped celebrates for a moment (m11), never one that arrives already done.
  const [tapped, setTapped] = useState<string | null>(null);
  useEffect(() => {
    if (tapped === null) return;
    const timer = setTimeout(() => setTapped(null), 1300);
    return () => clearTimeout(timer);
  }, [tapped]);
  const now = new Date();
  const current = currentGroup(now, entries.morning !== undefined);
  const left = useMemo(
    () =>
      habits.items.filter(
        (item) =>
          item.dueToday &&
          polarityOf(item.habit) === 'build' &&
          !isDoneToday(item) &&
          item.statusToday !== 'skip' &&
          item.statusToday !== 'vacation',
      ),
    [habits.items],
  );

  return (
    <div class="quick-log">
      <StateFrame
        state={habits.state}
        stale={habits.stale}
        empty={left.length === 0}
        emptyText="لا عادات باقية اليوم."
        onRetry={habits.reload}
      >
        {groupsCurrentFirst(current).map(({ key, title }) => {
          const rows = left.filter((item) => item.group === key);
          if (rows.length === 0) return null;
          return (
            <section key={key} class="quick-group">
              <div class="quick-group-head">
                <h3 class="group-title">{title}</h3>
                {key === current && <span class="now-tag">الآن</span>}
              </div>
              <ul class="quick-rows" role="list">
                {rows.map((item) => (
                  <li key={item.habit.code}>
                    <button
                      type="button"
                      class={tapped === item.habit.code ? 'quick-row quick-cele' : 'quick-row'}
                      aria-label={`تسجيل ${item.habit.title_ar}`}
                      onClick={() => {
                        void habits.tick(item.habit.code);
                        setTapped(item.habit.code);
                        markTicked();
                      }}
                    >
                      <span class="quick-mark" aria-hidden="true" />
                      <span class="quick-title">
                        <bdi>{item.habit.title_ar}</bdi>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </StateFrame>
      <a class="quick-new" href="/habits/new" onClick={onNavigate}>
        عادة جديدة
      </a>
      <Toast message={note.message} action={note.action} onDismiss={note.message ? note.dismiss : undefined} />
    </div>
  );
}

/** The sheet of a phone: a modal layer from the bottom. Focus moves in and stays, Escape and the
 *  backdrop close it, and the focus goes back to what opened it (the round «+»). */
function QuickSheet({ onClose }: { onClose(): void }) {
  const panel = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModalLayer(true, panel, onClose);
  return (
    <div class="layer layer-sheet">
      <div class="layer-backdrop" data-layer-backdrop aria-hidden="true" />
      <dialog ref={panel} open class="quick-sheet" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div class="sheet-grab" aria-hidden="true" />
        <div class="layer-head">
          <h2 id={titleId} class="layer-title">
            تسجيل عادة
          </h2>
          <CloseButton onClose={onClose} />
        </div>
        <div class="quick-body" data-layer-body>
          <QuickLogList onNavigate={onClose} />
        </div>
      </dialog>
    </div>
  );
}

/** The panel of a desk or a tablet: under «تسجيل عادة», not a modal (the page stays reachable). It is
 *  placed beside the opener; Escape and a press outside close it. */
function QuickPanel({ opener, onClose }: { opener: HTMLElement | null; onClose(): void }) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    if (opener) {
      // Under the opener, from its inline-start edge towards the page.
      const r = opener.getBoundingClientRect();
      const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
      el.style.insetBlockStart = `${Math.round(Math.min(r.bottom + 8, Math.max(8, innerHeight - el.offsetHeight - 8)))}px`;
      el.style.insetInlineStart = `${Math.round(rtl ? innerWidth - r.right : r.left)}px`;
    }
    el.querySelector<HTMLElement>('button, a[href]')?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        close.current();
      }
    };
    const onPointer = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (!el.contains(target) && !opener?.contains(target)) close.current();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [opener]);

  return (
    <div ref={panel} class="quick-pop" role="region" aria-labelledby={titleId}>
      <div class="layer-head">
        <h2 id={titleId} class="layer-title">
          تسجيل عادة
        </h2>
        <CloseButton onClose={onClose} />
      </div>
      <QuickLogList onNavigate={onClose} />
    </div>
  );
}

/** Opens when `openQuickLog()` is called (the round «+», «تسجيل عادة», `N`): a sheet on a phone, a
 *  panel elsewhere. Mounted once by the shell. */
export function QuickLogHost() {
  const wide = useMedia(WIDE);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(
    () =>
      onQuickLogOpen(() => {
        const active = document.activeElement;
        opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
        setOpen(true);
      }),
    [],
  );

  const close = (): void => {
    setOpen(false);
    const back = opener.current;
    if (back?.isConnected) back.focus();
  };

  if (!open) return null;
  return wide ? <QuickPanel opener={opener.current} onClose={close} /> : <QuickSheet onClose={close} />;
}
