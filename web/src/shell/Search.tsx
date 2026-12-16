import type { ComponentType } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';

import { Drawer } from '../ui/Drawer';
import { Icon } from '../ui/Icon';
import { search } from '../ui/icons';

// The search (D-172): a visible field in the top bar (640px and up) and a round button in the phone capsule that
// opens it in a sheet. No key opens it (D-171). What it finds, and the readers behind it, are in SearchResults,
// loaded the first time the field is used.

type ResultsComponent = ComponentType<{ query: string; onPick(): void }>;

/** The results module, imported on demand and kept. */
function useResults(wanted: boolean): ResultsComponent | null {
  const [Results, setResults] = useState<ResultsComponent | null>(null);
  useEffect(() => {
    if (!wanted || Results !== null) return;
    let alive = true;
    void import('./SearchResults').then((m) => {
      if (alive) setResults(() => m.SearchResults);
    });
    return () => {
      alive = false;
    };
  }, [wanted, Results]);
  return Results;
}

function Field({ value, onInput, onFocus, inputId, listId, fieldRef }: {
  value: string;
  onInput(next: string): void;
  onFocus?(): void;
  inputId: string;
  /** The id of the list the field controls: given only while that list is in the page (axe: aria-valid-attr-value). */
  listId?: string;
  fieldRef?: { current: HTMLInputElement | null };
}) {
  return (
    <label class="search-field" for={inputId}>
      <Icon icon={search} size={16} />
      <span class="visually-hidden">بحث</span>
      <input
        id={inputId}
        ref={fieldRef}
        type="search"
        enterKeyHint="search"
        placeholder="بحث في المهام والعادات والأهداف…"
        autocomplete="off"
        value={value}
        aria-controls={listId}
        onInput={(event) => onInput(event.currentTarget.value)}
        onFocus={onFocus}
      />
    </label>
  );
}

/** The field of the top bar, with its list of results under it. Escape clears the list and keeps the focus in the
 *  field; Enter follows the first result; a click outside closes the list. */
export function TopSearch() {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const inputId = useId();
  const listId = `${inputId}-pop`;
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const Results = useResults(open && query.trim() !== '');
  const shown = open && query.trim() !== '';

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent): void => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const done = (): void => {
    setOpen(false);
    setQuery('');
  };

  return (
    <div
      class="search"
      ref={root}
      role="search"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !shown) return;
        event.preventDefault();
        setOpen(false);
        input.current?.focus();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          root.current?.querySelector<HTMLAnchorElement>('a.pop-item')?.click();
        }}
      >
        <Field
          value={query}
          inputId={inputId}
          listId={shown ? listId : undefined}
          fieldRef={input}
          onInput={(next) => {
            setQuery(next);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
        />
      </form>
      {shown && (
        <div class="pop" id={listId} role="region" aria-label="نتائج البحث">
          {Results === null ? (
            <div class="pop-empty" role="status">
              <span>جارٍ البحث…</span>
            </div>
          ) : (
            <Results query={query} onPick={done} />
          )}
        </div>
      )}
    </div>
  );
}

/** The search of a phone: the capsule's button opens the same field and results in a sheet. */
export function SearchSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const [query, setQuery] = useState('');
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const Results = useResults(open && query.trim() !== '');
  useEffect(() => {
    if (open) input.current?.focus();
    else setQuery('');
  }, [open]);
  const close = (): void => {
    setQuery('');
    onClose();
  };
  return (
    <Drawer open={open} title="بحث" onClose={close}>
      <div class="search search-sheet" role="search">
        <Field value={query} inputId={inputId} listId={`${inputId}-pop`} fieldRef={input} onInput={setQuery} />
        <div id={`${inputId}-pop`} class="pop-inline" role="region" aria-label="نتائج البحث">
          {query.trim() === '' ? (
            <p class="pop-foot">بحث في الصفحات والمهام والعادات والأهداف</p>
          ) : Results === null ? (
            <div class="pop-empty" role="status">
              <span>جارٍ البحث…</span>
            </div>
          ) : (
            <Results query={query} onPick={close} />
          )}
        </div>
      </div>
    </Drawer>
  );
}
