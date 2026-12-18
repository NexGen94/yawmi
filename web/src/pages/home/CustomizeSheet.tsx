import type { TargetedKeyboardEvent } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { defaultLayout, hideCard, isCore, moveCard, withCompact, type HomeCardId, type HomeLayout } from '../../home/layout';
import { fmt } from '../../lib/format';
import { onPersonChange } from '../../sync/scope';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Segmented } from '../../ui/Segmented';
import { Switch } from '../../ui/Switch';
import { CARD_TITLE, cardNote } from './cards';

export interface CustomizeSheetProps {
  open: boolean;
  onClose(): void;
  layout: HomeLayout;
  /** The layout as it is at this moment, for a change that follows another before a render. */
  current(): HomeLayout;
  onChange(next: HomeLayout): void;
}

type Part = 'up' | 'down' | 'switch';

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

/** «تخصيص الرئيسية»: every card of the board as a row: its name, up and down, and a switch. The three core cards move
 *  but cannot be switched off. The arrow keys move the card whose row has the focus, and the focus stays on the same
 *  control; the buttons do the same for a pointer; each move is said in a status line. A change is kept at once. */
export function CustomizeSheet({ open, onClose, layout, current, onChange }: CustomizeSheetProps) {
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
      setSaid(step === -1 ? `${title} في أول القائمة` : `${title} في آخر القائمة`);
      return;
    }
    refocus.current = { id, part };
    change(next);
    setSaid(`تحرّكت ${title} إلى الموضع ${fmt.num(next.order.indexOf(id) + 1)} من ${fmt.num(next.order.length)}`);
  };

  const onKeyDown = (event: TargetedKeyboardEvent<HTMLLIElement>, id: HomeCardId): void => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    const part: Part = target.matches('[data-part="up"]') ? 'up' : target.matches('[data-part="down"]') ? 'down' : 'switch';
    event.preventDefault();
    move(id, event.key === 'ArrowUp' ? -1 : 1, part);
  };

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
      actions={
        <>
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
      <p class="sheet-intro">إظهار البطاقات وإخفاؤها وترتيبها. يُحفظ على هذا الجهاز.</p>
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
          return (
            <li key={id} class="sheet-row" data-card={id} data-off={shown ? undefined : ''} onKeyDown={(event) => onKeyDown(event, id)}>
              <div class="sheet-switch">
                <Switch label={title} hint={cardNote(id, shown)} checked={shown} disabled={isCore(id)} onChange={(on) => toggle(id, on)} />
              </div>
              <div class="sheet-moves">
                <button
                  type="button"
                  class="sheet-arrow sheet-arrow-up"
                  data-part="up"
                  aria-label={`أعلى: ${title}`}
                  aria-disabled={index === 0 ? 'true' : undefined}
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
      <p class="visually-hidden" role="status">
        {said}
      </p>
    </Drawer>
  );
}
