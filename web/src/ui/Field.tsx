import type { InputHTMLAttributes } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';

import { fmt } from '../lib/format';
import { caretAfter, entered, shape, type TypedKind } from './typed-text';

export type FieldType = 'text' | 'number' | 'date' | 'time' | 'email';

export interface FieldProps {
  label: string;
  value: string;
  /** The raw text of the field after each keystroke; numbers stay text until the page parses them. */
  onInput(value: string): void;
  /** text (default), number, date, time or email. Ignored when `multiline`. An address is Latin
   *  text, so an email field is written left to right inside the RTL page. */
  type?: FieldType;
  /** A textarea for free text (the journal). */
  multiline?: boolean;
  /** A line under the field that says what goes in it. */
  hint?: string;
  /** What is wrong and how to fix it; marks the field invalid. */
  error?: string;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  min?: number | string;
  max?: number | string;
  step?: number | string;
  autoComplete?: string;
  /** The keyboard a phone offers; a number field is `decimal` unless this says otherwise. */
  inputMode?: 'text' | 'numeric' | 'decimal' | 'email';
  /** The longest text the field takes. It is the control's own `maxlength`, a longer input (a
   *  script, an input method) is cut to it, and a count «n / max» shows once 80% is used. */
  maxLength?: number;
}

function defaultInputMode(type: FieldType): 'decimal' | 'numeric' | 'email' | undefined {
  if (type === 'number') return 'decimal';
  if (type === 'email') return 'email';
  return type === 'date' || type === 'time' ? 'numeric' : undefined;
}

/** Said under a date or a time that is not one yet once the field is left (R-handover C-1). */
export const UNFINISHED: Record<TypedKind, string> = {
  date: 'تاريخ غير مكتمل أو غير صحيح؛ الصيغة سنة-شهر-يوم، مثل 2026-12-08.',
  time: 'وقت غير مكتمل أو غير صحيح؛ الصيغة ساعة:دقيقة، مثل 08:30.',
};

/** True when a date or time value, as a field reports it, is empty or a real one; false for an
 *  unfinished text, which the page refuses to save. */
export function settled(kind: TypedKind, value: string): boolean {
  return value === '' || entered(kind, value) === value;
}

/** The draft of a date or time field: what is on screen while it is typed, shaped as the digits come
 *  (R-handover B-2: the iPhone numeric keypad has no «-» and no «:»), and the value the page is told: the
 *  day or the time once it is one, the shown text until then, so the page refuses to save it. A value the
 *  page changes on its own (a chip fills «إلى») shows at once. */
function useTypedText(value: string, kind: TypedKind | null, onInput: (value: string) => void) {
  const [draft, setDraft] = useState(value);
  const [left, setLeft] = useState(false);
  const told = useRef(value);
  const seen = useRef(value);
  // The page changed the value itself: it is new since the last render, and not what the field told.
  const external = value !== seen.current && value !== told.current;
  useEffect(() => {
    seen.current = value;
    if (external) {
      told.current = value;
      setDraft(value);
    }
  });
  const shown = external ? value : draft;
  const unfinished = kind !== null && left && shown.trim() !== '' && entered(kind, shown) === '' ? UNFINISHED[kind] : null;
  return {
    unfinished,
    props: (placeholder: string, given: string | undefined) => ({
      dir: 'ltr',
      value: shown,
      placeholder: given ?? placeholder,
      autoComplete: 'off',
      min: undefined,
      max: undefined,
      step: undefined,
      onBlur: () => setLeft(true),
      onInput: (event: Event) => {
        const el = event.currentTarget as HTMLInputElement;
        const raw = el.value;
        const text = kind === null ? raw : shape(kind, raw);
        if (text !== raw) {
          const caret = el.selectionStart;
          el.value = text;
          if (kind !== null && caret !== null && el.ownerDocument.activeElement === el) {
            const at = caretAfter(kind, raw, caret);
            el.setSelectionRange(at, at);
          }
        }
        setDraft(text);
        const out = kind === null ? text : entered(kind, text) || text;
        told.current = out;
        onInput(out);
      },
    }),
  };
}

/** From this share of the limit the count shows: before it, it would only be noise. */
const COUNT_FROM = 0.8;

/** A labelled field. Its border is the control border at rest and the ring colour with a soft halo while it is
 *  typed in (R-handover m-1), and the error ink when it is invalid. Free text (a line or a note) says
 *  dir="auto": it reads from the side its first word is written from. */
export function Field(props: FieldProps) {
  const { label, value, onInput, type = 'text', multiline, hint, error, maxLength, ...rest } = props;
  const id = useId();
  // A date or a time is typed as text, so the page speaks Arabic and 24 hours (see `entered`).
  const textual = type === 'date' || type === 'time';
  const typed = useTypedText(value, textual ? (type as TypedKind) : null, onInput);
  const problem = error || typed.unfinished || undefined;
  const counted = maxLength !== undefined && value.length >= maxLength * COUNT_FROM ? maxLength : null;
  const echo = type === 'date' && value !== '' && entered('date', value) !== '' ? fmt.day(value) : null;
  const described =
    [echo !== null && `${id}-echo`, hint && `${id}-hint`, counted !== null && `${id}-count`, problem && `${id}-error`].filter(Boolean).join(' ') || undefined;
  const take = (el: HTMLInputElement | HTMLTextAreaElement): void => {
    if (maxLength !== undefined && el.value.length > maxLength) el.value = el.value.slice(0, maxLength);
    onInput(el.value);
  };
  const shared = {
    ...rest,
    id,
    value,
    maxLength,
    'aria-invalid': problem ? ('true' as const) : undefined,
    'aria-describedby': described,
  };
  // One component for four input types: the attribute union of Preact cannot follow a runtime
  // type, so the props are assembled here and typed once.
  const inputProps = {
    ...shared,
    type: textual ? 'text' : type,
    class: textual ? 'field-input field-typed' : 'field-input',
    inputMode: rest.inputMode ?? defaultInputMode(type),
    // free text starts where its first word does; an address, a number, a date and a time are not free text
    ...(type === 'email' ? { dir: 'ltr', spellcheck: false, autoCapitalize: 'off' } : type === 'text' ? { dir: 'auto' } : {}),
    onInput: (event: Event) => take(event.currentTarget as HTMLInputElement),
    ...(textual ? typed.props(type === 'time' ? 'ساعة:دقيقة' : 'سنة-شهر-يوم', rest.placeholder) : {}),
  } as InputHTMLAttributes<HTMLInputElement>;
  return (
    <div class="field">
      <label class="field-label" for={id}>
        {label}
      </label>
      {multiline ? (
        <textarea
          {...shared}
          class="field-input field-textarea"
          dir="auto"
          rows={4}
          onInput={(event) => take(event.currentTarget)}
        />
      ) : (
        <input {...inputProps} />
      )}
      {echo !== null && (
        <p id={`${id}-echo`} class="field-hint field-echo">
          {echo}
        </p>
      )}
      {hint && (
        <p id={`${id}-hint`} class="field-hint">
          {hint}
        </p>
      )}
      {counted !== null && (
        <p id={`${id}-count`} class="field-count">
          {fmt.num(value.length)} / {fmt.num(counted)}
        </p>
      )}
      {problem && (
        <p id={`${id}-error`} class="field-error">
          {problem}
        </p>
      )}
    </div>
  );
}
