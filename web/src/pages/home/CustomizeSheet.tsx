import type { TargetedKeyboardEvent } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { defaultLayout, isCore, type HomeCardId, type HomeLayout } from '../../home/layout';
import { hideCard, moveCard, placeCard, withCompact } from '../../home/layout-edit';
import { fmt } from '../../lib/format';
import { onPersonChange } from '../../sync/scope';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Icon } from '../../ui/Icon';
import { grip, lock } from '../../ui/page-icons';
import { Segmented } from '../../ui/Segmented';
import { Switch } from '../../ui/Switch';
import { CARD_TITLE, cardNote } from './cards';

export interface CustomizeSheetProps {
  open: boolean;
  onClose(): void;
  /** «تم» was pressed and the sheet waits for the save: busy, and it takes no change. */
  closing?: boolean;
  layout: HomeLayout;
  /** The layout as it is at this moment, for a change that follows another before a render. */
  current(): HomeLayout;
  onChange(next: HomeLayout): void;
}

type Part = 'up' | 'down' | 'switch' | 'grip';

const DENSITY = [
  { value: 'comfortable', label: 'مريحة' },
  { value: 'compact', label: 'مضغوطة' },
] as const;

function Chevron() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" />
    </svg>
  );
}

/** «تخصيص الرئيسية» (the prototype, HOME.md §6): the three core cards first, locked at the top (no switch, no move);
 *  every other card a row with a grip, its name, up and down, and a switch. The grip is a sortable handle: Space or
 *  Enter lifts the card, the arrows move it, Space or Enter drops it, Escape puts it back; a pointer drags it. The arrow
 *  buttons are the single-pointer way to move (WCAG 2.5.7), and the arrow keys on a row move it at once. Each move is
 *  said in a status line, and a change is kept at once. «تم» closes the sheet. */
export function CustomizeSheet({ open, onClose, closing = false, layout, current, onChange }: CustomizeSheetProps) {
  const [said, setSaid] = useState('');
  const [undo, setUndo] = useState<HomeLayout | null>(null);
  const list = useRef<HTMLUListElement>(null);
  // The layout the undo would bring back is the last person's own: it goes with them. Another person who signs in
  // while the sheet is open must find neither the button nor the line that was said.
  useEffect(
    () =>
      onPersonChange(() => {
        setUndo(null);
        setSaid('');
      }),
    [],
  );
  const refocus = useRef<{ id: HomeCardId; part: Part } | null>(null);
  // The card lifted by its grip, and the layout before the lift (Escape brings it back).
  const [lifted, setLifted] = useState<{ id: HomeCardId; before: HomeLayout } | null>(null);
  const drag = useRef<{ id: HomeCardId; pointer: number; before: HomeLayout } | null>(null);

  // A moved row is a new place in the list: its control gets the focus back (a moved node can lose it).
  useLayoutEffect(() => {
    const want = refocus.current;
    if (want === null) return;
    refocus.current = null;
    const row = list.current?.querySelector<HTMLElement>(`li[data-card="${want.id}"]`);
    row?.querySelector<HTMLElement>(want.part === 'switch' ? '[role="switch"]' : `[data-part="${want.part}"]`)?.focus();
  });

  const change = (next: HomeLayout): void => {
    setUndo(null);
    onChange(next);
  };

  const move = (id: HomeCardId, step: -1 | 1, part: Part): void => {
    const now = current();
    const next = moveCard(now, id, step);
    const title = CARD_TITLE[id];
    if (next === now) {
      setSaid(step === -1 ? `${title} في أول ما يمكن ترتيبه` : `${title} في آخر القائمة`);
      return;
    }
    refocus.current = { id, part };
    change(next);
    setSaid(`تحرّكت ${title} إلى الموضع ${fmt.num(next.order.indexOf(id) + 1)} من ${fmt.num(next.order.length)}`);
  };

  const where = (layout: HomeLayout, id: HomeCardId): string =>
    `${fmt.num(layout.order.indexOf(id) + 1)} من ${fmt.num(layout.order.length)}`;

  // The grip: Space or Enter lifts and drops, the arrows move while lifted, Escape puts the card back.
  const onGripKey = (event: TargetedKeyboardEvent<HTMLButtonElement>, id: HomeCardId): void => {
    const title = CARD_TITLE[id];
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (lifted?.id === id) {
        setLifted(null);
        setSaid(`وُضعت ${title} في الموضع ${where(current(), id)}`);
      } else {
        setLifted({ id, before: current() });
        setSaid(`رُفعت ${title}، في الموضع ${where(current(), id)}. الأسهم تنقلها، والمسافة تضعها، وEscape يلغي`);
      }
      return;
    }
    if (lifted?.id !== id) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      refocus.current = { id, part: 'grip' };
      onChange(lifted.before);
      setLifted(null);
      setSaid(`أُلغي نقل ${title}`);
      return;
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      move(id, event.key === 'ArrowUp' ? -1 : 1, 'grip');
    }
  };

  // A pointer drag on the grip: the row under the pointer is where the card goes, and it is kept when the pointer lifts.
  const onGripDown = (event: PointerEvent, id: HomeCardId): void => {
    if (event.button !== 0) return;
    drag.current = { id, pointer: event.pointerId, before: current() };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  };
  const onGripMove = (event: PointerEvent): void => {
    const held = drag.current;
    if (held === null || held.pointer !== event.pointerId) return;
    const over = document.elementFromPoint?.(event.clientX, event.clientY)?.closest<HTMLElement>('li[data-card]');
    const to = over?.dataset.card as HomeCardId | undefined;
    if (to === undefined || to === held.id || isCore(to)) return;
    const now = current();
    const next = placeCard(now, held.id, now.order.indexOf(to));
    if (next !== now) change(next);
  };
  const onGripUp = (event: PointerEvent): void => {
    const held = drag.current;
    if (held === null || held.pointer !== event.pointerId) return;
    drag.current = null;
    if (current() !== held.before) setSaid(`تحرّكت ${CARD_TITLE[held.id]} إلى الموضع ${where(current(), held.id)}`);
  };

  const onKeyDown = (event: KeyboardEvent, id: HomeCardId): void => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    if (target.matches('[data-part="grip"]')) return;
    const part: Part = target.matches('[data-part="up"]') ? 'up' : target.matches('[data-part="down"]') ? 'down' : 'switch';
    event.preventDefault();
    move(id, event.key === 'ArrowUp' ? -1 : 1, part);
  };

  // The arrows on a row's switch or arrow buttons move that row: one listener on the list (the rows are not controls),
  // reading the row from the key's target.
  const rowKey = useRef(onKeyDown);
  rowKey.current = onKeyDown;
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const onKey = (event: KeyboardEvent): void => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('li.sheet-row[data-card]');
      if (row && el.contains(row)) rowKey.current(event, row.dataset.card as HomeCardId);
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [open]);

  const toggle = (id: HomeCardId, shown: boolean): void => {
    change(hideCard(current(), id, !shown));
    setSaid(shown ? `ظهرت ${CARD_TITLE[id]}` : `أُخفيت ${CARD_TITLE[id]}`);
  };

  const reset = (): void => {
    const before = current();
    onChange(defaultLayout());
    setUndo(before);
    setSaid('أُعيد الترتيب الافتراضي');
  };

  const total = layout.order.length;
  return (
    <Drawer
      open={open}
      title="تخصيص الرئيسية"
      onClose={onClose}
      busy={closing}
      actions={
        <>
          <Button variant="primary" onClick={onClose}>
            تم
          </Button>
          <Button onClick={reset}>استعادة الترتيب الافتراضي</Button>
          {undo !== null && (
            <Button
              onClick={() => {
                onChange(undo);
                setUndo(null);
                setSaid('عاد ما كان');
              }}
            >
              تراجع
            </Button>
          )}
        </>
      }
    >
      <p class="sheet-intro">المؤشرات والمهام والعادات ثابتة في الأعلى، ويتغيّر ما تحتها: إظهاراً وإخفاءً وترتيباً. يُحفظ الترتيب والإظهار في الحساب فيظهران على كل الأجهزة، والكثافة لهذا الجهاز وحده.</p>
      <div class="sheet-density">
        <Segmented
          label="كثافة الجوال"
          showLabel
          options={DENSITY}
          value={layout.compact ? 'compact' : 'comfortable'}
          onChange={(value) => change(withCompact(current(), value === 'compact'))}
        />
      </div>
      <ul class="sheet-list" aria-label="ترتيب البطاقات" ref={list}>
        {layout.order.map((id, index) => {
          const shown = !layout.hidden.includes(id);
          const title = CARD_TITLE[id];
          if (isCore(id)) {
            return (
              <li key={id} class="sheet-row sheet-row-locked" data-card={id}>
                <span class="sheet-lock" aria-hidden="true">
                  <Icon icon={lock} />
                </span>
                <div class="sheet-switch">
                  <Switch label={title} hint={cardNote(id, shown)} checked disabled onChange={() => undefined} />
                </div>
              </li>
            );
          }
          const first = index === layout.order.filter(isCore).length;
          return (
            <li
              key={id}
              class="sheet-row"
              data-card={id}
              data-off={shown ? undefined : ''}
              data-lifted={lifted?.id === id ? '' : undefined}
            >
              <button
                type="button"
                class="sheet-grip"
                data-part="grip"
                aria-roledescription="قابل للترتيب"
                aria-label={`نقل: ${title}`}
                aria-pressed={lifted?.id === id ? 'true' : 'false'}
                data-escape-own={lifted?.id === id ? 'true' : undefined}
                onKeyDown={(event) => onGripKey(event, id)}
                onBlur={() => {
                  if (lifted?.id === id && refocus.current === null) setLifted(null);
                }}
                onPointerDown={(event) => onGripDown(event, id)}
                onPointerMove={onGripMove}
                onPointerUp={onGripUp}
                onPointerCancel={onGripUp}
              >
                <Icon icon={grip} />
              </button>
              <div class="sheet-switch">
                <Switch label={title} hint={cardNote(id, shown)} checked={shown} onChange={(on) => toggle(id, on)} />
              </div>
              <div class="sheet-moves">
                <button
                  type="button"
                  class="sheet-arrow sheet-arrow-up"
                  data-part="up"
                  aria-label={`أعلى: ${title}`}
                  aria-disabled={first ? 'true' : undefined}
                  onClick={() => move(id, -1, 'up')}
                >
                  <Chevron />
                </button>
                <button
                  type="button"
                  class="sheet-arrow"
                  data-part="down"
                  aria-label={`أسفل: ${title}`}
                  aria-disabled={index === total - 1 ? 'true' : undefined}
                  onClick={() => move(id, 1, 'down')}
                >
                  <Chevron />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <output class="visually-hidden">{said}</output>
    </Drawer>
  );
}
