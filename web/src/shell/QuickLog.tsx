import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';

import { currentGroup, groupsCurrentFirst } from '../habits/groups';
import { type HabitTodayItem, isDoneToday, polarityOf, type UseHabitsToday, useHabitsToday } from '../habits/useHabitsToday';
import { markTicked } from '../pages/home/install';
import { useDayEntries } from '../pages/home/useDayEntries';
import { useLogNote } from '../pages/home/useLogNote';
import { CloseButton } from '../ui/CloseButton';
import { useModalLayer } from '../ui/layer';
import { StateFrame } from '../ui/StateFrame';
import { Toast } from '../ui/Toast';
import { useSharedHabits } from './habits-share';
import { onQuickLogOpen, setQuickLogOpen } from './overlays';
import { useMedia, WIDE } from './useMedia';

/** Marks the buttons of the navigation that open the quick log (the side panel's «تسجيل عادة», the bottom
 *  bar's «+»). Exactly one of them is on the page at a time. */
export const OPENER_ATTRIBUTE = 'data-quick-log-opener';

/** How long the tapped row stays (dimmed) so its ring can play (m11: 0.9s). */
const CELEBRATION_MS = 1300;

/** «تسجيل عادة»: the habits still due today (build habits, not done, not skipped), the current group
 *  first with «الآن». One tap logs through the page's own `tick`, then «تراجع» takes it back. The last
 *  row is «عادة جديدة». It reads the habits the page under it shares (home), or its own reading. */
export function QuickLogList({ onNavigate, focusFirst = false }: { onNavigate(): void; focusFirst?: boolean }) {
  const shared = useSharedHabits();
  return shared ? (
    <QuickLogRows habits={shared} onNavigate={onNavigate} focusFirst={focusFirst} />
  ) : (
    <QuickLogOwn onNavigate={onNavigate} focusFirst={focusFirst} />
  );
}

function QuickLogOwn({ onNavigate, focusFirst }: { onNavigate(): void; focusFirst: boolean }) {
  return <QuickLogRows habits={useHabitsToday()} onNavigate={onNavigate} focusFirst={focusFirst} />;
}

function QuickLogRows({ habits, onNavigate, focusFirst }: { habits: UseHabitsToday; onNavigate(): void; focusFirst: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const entries = useDayEntries(habits.day);
  const note = useLogNote(habits);
  // Opened from the keyboard (N), the focus lands on the first habit once the rows are there, so a log costs
  // no extra Tab; with none left, on «عادة جديدة». Only while the focus is still where the panel put it (its
  // header) or on the page: it never takes the focus from somewhere the person already moved to.
  const placed = useRef(false);
  useEffect(() => {
    if (!focusFirst || placed.current || habits.state === 'loading') return;
    const target = root.current?.querySelector<HTMLElement>('.quick-row') ?? root.current?.querySelector<HTMLElement>('.quick-new');
    if (!target) return;
    placed.current = true;
    const active = document.activeElement;
    if (!active || active === document.body || active.closest('.layer-head')) target.focus();
  });
  // The row the person just tapped celebrates for a moment (m11), never one that arrives already done.
  // It stays in the list, dimmed and out of reach, for that moment: a row that left at once would take
  // its ring with it.
  const [tapped, setTapped] = useState<string | null>(null);
  const snapshot = useRef<{ order: string[]; item: HabitTodayItem } | null>(null);
  useEffect(() => {
    if (tapped === null) return;
    const timer = setTimeout(() => {
      // The row leaves now. When the keyboard focus is on it, hand the focus on first (the next row, else
      // «عادة جديدة»): a removed element would drop it to the page body and the person would start over.
      const list = root.current;
      const row = list?.querySelector<HTMLElement>('.quick-cele');
      if (list && row && document.activeElement === row) {
        const rows = [...list.querySelectorAll<HTMLElement>('.quick-row')];
        (rows[rows.indexOf(row) + 1] ?? list.querySelector<HTMLElement>('.quick-new'))?.focus();
      }
      setTapped(null);
    }, CELEBRATION_MS);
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
  const shown = useMemo(() => {
    const kept = snapshot.current;
    if (tapped === null || kept === null || kept.item.habit.code !== tapped || left.some((i) => i.habit.code === tapped)) return left;
    const at = (code: string): number => kept.order.indexOf(code);
    return [...left, kept.item].sort((a, b) => at(a.habit.code) - at(b.habit.code));
  }, [left, tapped]);

  return (
    <div class="quick-log" ref={root}>
      <StateFrame
        state={habits.state}
        stale={habits.stale}
        empty={shown.length === 0}
        emptyText="لا عادات باقية اليوم."
        onRetry={habits.reload}
      >
        {groupsCurrentFirst(current).map(({ key, title }) => {
          const rows = shown.filter((item) => item.group === key);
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
                      aria-disabled={tapped === item.habit.code ? 'true' : undefined}
                      onClick={() => {
                        if (tapped === item.habit.code) return;
                        snapshot.current = { order: left.map((i) => i.habit.code), item };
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
        {/* where a notice (Toast) is drawn while this sheet is the top layer: the notice of the page, and the sheet's own */}
        <div class="layer-notice" />
      </dialog>
    </div>
  );
}

/** Where the panel opens: under the button that opened it (the «جديد» of the top bar), or, failing that, under the
 *  first visible opener of the page. */
function anchorOf(opener: HTMLElement | null): HTMLElement | null {
  return opener?.isConnected ? opener : document.querySelector<HTMLElement>('[data-quick-log-opener]');
}

/** The panel of a desk or a tablet: under the opener, not a modal (the page stays reachable). Escape and a
 *  press outside close it. */
function QuickPanel({ opener, onClose }: { opener: HTMLElement | null; onClose(): void }) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const anchor = anchorOf(opener);
    if (anchor) {
      const box = anchor.getBoundingClientRect();
      const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
      el.style.insetBlockStart = `${Math.round(Math.min(box.bottom + 8, Math.max(8, innerHeight - el.offsetHeight - 8)))}px`;
      // From the opener's own start edge, towards the page, but whole in the window: «جديد» of the top bar sits
      // at the page's far edge, and the panel drawn from it went out of the window (V3-11).
      // The page's own box is what a fixed box is placed in: the window less the gutter the page keeps for its
      // scrollbar (`scrollbar-gutter: stable`). jsdom has no layout, and there it is the whole window.
      const page = document.documentElement.getBoundingClientRect();
      const [left, right] = page.width > 0 ? [page.left, page.right] : [0, innerWidth];
      const start = rtl ? right - box.right : box.left - left;
      el.style.insetInlineStart = `${Math.round(Math.max(8, Math.min(start, right - left - el.offsetWidth - 8)))}px`;
    }
    el.querySelector<HTMLElement>('button, a[href]')?.focus();
    // In the capture phase, so the key is claimed here before the page's own Escape (dismissing its
    // «تراجع» note) sees it: one key closes the panel, a second one dismisses the note. A modal above the
    // panel makes it inert, and then the modal's Escape is not the panel's.
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented && !el.closest('[inert]')) {
        event.preventDefault();
        close.current();
      }
    };
    const onPointer = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (!el.contains(target) && !anchor?.contains(target) && !opener?.contains(target)) close.current();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey, true);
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
      <QuickLogList onNavigate={onClose} focusFirst />
    </div>
  );
}

/** Opens when `openQuickLog()` is called (the round «+», and «تسجيل عادة» in the «جديد» menu): a sheet on a phone, a
 *  panel elsewhere. Mounted once by the shell. */
export function QuickLogHost() {
  const wide = useMedia(WIDE);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const isOpen = useRef(false);
  isOpen.current = open;

  useEffect(() => {
    setQuickLogOpen(open);
    return () => setQuickLogOpen(false);
  }, [open]);

  useEffect(
    () =>
      onQuickLogOpen(() => {
        // Already open (a second tap on the opener): keep the first opener, so the focus
        // goes back to it and not to something inside the panel.
        if (isOpen.current) return;
        const active = document.activeElement;
        opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
        setOpen(true);
      }),
    [],
  );

  const close = (): void => {
    setOpen(false);
    // The opener may have been replaced while the quick log was open: the shell draws the side panel or the
    // bottom bar by the width of the window, one at a time, so a window that crosses 640px (a tablet turned,
    // a desk window resized) removes the button and draws its twin. The focus then goes to that twin; it
    // never drops to the page body.
    const back = opener.current;
    const target = back?.isConnected ? back : document.querySelector<HTMLElement>(`[${OPENER_ATTRIBUTE}]`);
    target?.focus();
  };

  if (!open) return null;
  return wide ? <QuickPanel opener={opener.current} onClose={close} /> : <QuickSheet onClose={close} />;
}
