import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { useQuery } from '../data/query';
import { getTimeZone } from '../lib/calendar';
import { getDigits } from '../lib/format';
import { OFFLINE_NOTE } from '../lib/notes';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Field } from '../ui/Field';
import {
  addNote,
  type ChangeResult,
  checkNote,
  deleteNote,
  editNote,
  fetchThread,
  flushNotes,
  forgetNote,
  type ItemKind,
  type Note,
  NOTE_MAX,
  type ShownNote,
  usePending,
} from './data';

/** A note the item already had before the thread: a habit's note written with a logged day. */
export interface PinnedNote {
  day: string;
  text: string;
}

export interface NotesThreadProps {
  kind: ItemKind;
  /** The task's id, or the habit's code. */
  item: string;
  /** Notes written with the item's logged days, shown above the thread as they are (read only). */
  pinned?: readonly PinnedNote[];
  /** Told the text of the new note as it is typed (the task form warns of a text not added when it closes). */
  onDraft?(text: string): void;
}

/** How often the notes not sent yet are tried again while the thread is on screen. */
const RETRY_MS = 5000;

/** Why a note kept on this device was not taken (`PendingNote.refused`, the server's own reason when it gave one). */
const REFUSED: Record<string, string> = {
  gone: 'عنصرها لم يعد موجوداً.',
  waited: 'لم يصل عنصرها إلى الخادم في مدة الانتظار.',
  item_note_limit: 'بلغت ملاحظات هذا العنصر حدّها (500 ملاحظة).',
  note_limit: 'بلغت ملاحظات الحساب كلها حدّها.',
  note_id_taken: 'تعارض معرّفها مع ملاحظة أخرى.',
  invalid: 'لم يقبل الخادم نصها.',
};

const REASONS: Record<Exclude<ChangeResult, { ok: true }>['reason'], string> = {
  offline: OFFLINE_NOTE,
  closed: 'انتهت مدة التعديل (24 ساعة من الكتابة).',
  gone: 'الملاحظة لم تعد موجودة.',
  failed: 'تعذّر الحفظ؛ يمكن المحاولة ثانية.',
};

/** When a note was written, in the person's zone: «14 ديسمبر، 9:05 م». */
function stamp(iso: string): string {
  return new Intl.DateTimeFormat(`ar-SA-u-ca-gregory-nu-${getDigits()}`, {
    day: 'numeric',
    month: 'long',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: getTimeZone(),
  }).format(new Date(iso));
}

/** A logged day, «9 نوفمبر»: the day as written, with no zone to shift it. */
function dayLabel(day: string): string {
  return new Intl.DateTimeFormat(`ar-SA-u-ca-gregory-nu-${getDigits()}`, {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

function PinnedNotes({ notes }: { notes: readonly PinnedNote[] }) {
  const shown = notes.filter((note) => note.text.trim() !== '');
  if (shown.length === 0) return null;
  return (
    <ol class="notes-list notes-pinned" aria-label="ملاحظات الإكمال">
      {shown.map((note) => (
        <li key={note.day} class="notes-item">
          <p class="notes-meta">
            ملاحظة الإكمال · <bdi>{dayLabel(note.day)}</bdi>
          </p>
          <p class="notes-body" dir="auto">
            {note.text}
          </p>
        </li>
      ))}
    </ol>
  );
}

function NoteRow({ note, onChanged, onDeleted }: { note: Note; onChanged(): void; onDeleted(id: string): void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note.body);
  const [confirming, setConfirming] = useState(false);
  const [said, setSaid] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  // where the focus goes once the row draws again: the text being edited, the confirmation, or back to the
  // button that opened them
  const focusNext = useRef<'text' | 'edit' | 'delete' | 'confirm' | null>(null);
  const editable = Date.parse(note.editable_until) > Date.now();
  const when = stamp(note.created_at);

  useLayoutEffect(() => {
    const target = focusNext.current;
    if (target === null) return;
    focusNext.current = null;
    const el = target === 'text' ? row.current?.querySelector('textarea') : row.current?.querySelector<HTMLElement>(`[data-act="${target}"]`);
    el?.focus();
  });

  const close = (to: 'edit' | 'delete'): void => {
    focusNext.current = to;
    setEditing(false);
    setConfirming(false);
    setSaid(undefined);
  };

  const run = async (change: () => Promise<ChangeResult>, deleting: boolean): Promise<void> => {
    setBusy(true);
    const result = await change();
    setBusy(false);
    if (result.ok) {
      if (deleting) onDeleted(note.id);
      else close('edit');
      onChanged();
    } else setSaid(REASONS[result.reason]);
  };

  const save = (): void => {
    const checked = checkNote(draft);
    if ('error' in checked) setSaid(checked.error);
    else if (checked.body === note.body) close('edit'); // the same text is no edit
    else void run(() => editNote(note.id, checked.body), false);
  };

  return (
    <li class="notes-item" ref={row} data-note={note.id}>
      <p class="notes-meta">
        <bdi>
          <time dateTime={note.created_at}>{when}</time>
        </bdi>
        {note.edited_at && <span> · عُدّلت</span>}
      </p>
      {editing ? (
        <div class="notes-edit">
          <Field label="نص الملاحظة" multiline value={draft} maxLength={NOTE_MAX} onInput={setDraft} />
          <div class="notes-actions">
            <Button disabled={busy} onClick={save} aria-label={`حفظ التعديل: ملاحظة ${when}`}>
              حفظ التعديل
            </Button>
            <Button onClick={() => close('edit')} aria-label={`إلغاء التعديل: ملاحظة ${when}`}>
              إلغاء
            </Button>
          </div>
        </div>
      ) : (
        <p class="notes-body" dir="auto">
          {note.body}
        </p>
      )}
      {!editing && (
        <div class="notes-actions">
          {editable && (
            <Button
              data-act="edit"
              aria-label={`تعديل: ملاحظة ${when}`}
              onClick={() => {
                setDraft(note.body);
                setSaid(undefined);
                setConfirming(false);
                focusNext.current = 'text';
                setEditing(true);
              }}
            >
              تعديل
            </Button>
          )}
          {confirming ? (
            <>
              <Button data-act="confirm" disabled={busy} onClick={() => void run(() => deleteNote(note.id), true)} aria-label={`تأكيد الحذف: ملاحظة ${when}`}>
                تأكيد الحذف
              </Button>
              <Button onClick={() => close('delete')} aria-label={`إلغاء الحذف: ملاحظة ${when}`}>
                إلغاء
              </Button>
            </>
          ) : (
            <Button
              data-act="delete"
              aria-label={`حذف: ملاحظة ${when}`}
              onClick={() => {
                setSaid(undefined);
                focusNext.current = 'confirm';
                setConfirming(true);
              }}
            >
              حذف
            </Button>
          )}
        </div>
      )}
      {said && (
        <p class="notes-said" role="alert">
          {said}
        </p>
      )}
    </li>
  );
}

function PendingRow({ note }: { note: ShownNote }) {
  const when = stamp(note.at);
  return (
    <li class="notes-item notes-pending" data-note={note.id}>
      <p class="notes-meta">
        <bdi>
          <time dateTime={note.at}>{when}</time>
        </bdi>
        <span>
          {' · '}
          {note.unsaved
            ? 'لم تُحفظ على هذا الجهاز'
            : note.refused
              ? `لم تُرسل: ${REFUSED[note.refused] ?? 'لم يقبلها الخادم.'}`
              : 'تُرسل عند الاتصال'}
        </span>
      </p>
      <p class="notes-body" dir="auto">
        {note.body}
      </p>
      {(note.refused || note.unsaved) && (
        <div class="notes-actions">
          <Button onClick={() => forgetNote(note.id)} aria-label={`إزالة من الجهاز: ملاحظة ${when}`}>
            إزالة من الجهاز
          </Button>
        </div>
      )}
    </li>
  );
}

/** The thread of one item: its notes oldest first, the notes not sent yet after them, and a field for a new one.
 *  A new note is kept on this device first and sent when it can; an edit (24 hours) and a delete need the network. */
export function NotesThread({ kind, item, pinned = [], onDraft }: NotesThreadProps) {
  const thread = useQuery<Note[]>(`notes/${kind}/${item}`, (signal) => fetchThread(kind, item, signal));
  const waiting = usePending(kind, item);
  const [text, setText] = useState('');
  const [said, setSaid] = useState<string | undefined>();
  const card = useRef<HTMLDivElement>(null);
  // after a delete, the focus goes to the next note, or to the field of a new one when it was the last
  const afterDelete = useRef<{ gone: string; next: string | null } | null>(null);
  const notes = thread.data ?? [];
  const reload = thread.reload;
  const unsent = waiting.length;

  // a note taken by the server leaves the device list: read the thread again so it shows there
  const seen = useRef(unsent);
  useEffect(() => {
    if (unsent < seen.current) reload();
    seen.current = unsent;
  }, [unsent, reload]);

  useEffect(() => {
    const target = afterDelete.current;
    if (target === null || notes.some((n) => n.id === target.gone)) return;
    afterDelete.current = null;
    const next = target.next === null ? null : card.current?.querySelector<HTMLElement>(`[data-note="${target.next}"] button`);
    (next ?? card.current?.querySelector<HTMLElement>('.notes-new textarea'))?.focus();
  }, [notes]);

  // the thread's own tries (on screen, and on the return of the connection) do not count a 404 as a try
  useEffect(() => {
    void flushNotes();
    const online = (): void => void flushNotes();
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, []);

  // a note on an item the server does not have yet (a task still in the outbox) is tried again while it waits;
  // a note the device could not keep is not on it, so there is nothing to try
  const retrying = waiting.some((note) => !note.refused && !note.unsaved);
  useEffect(() => {
    if (!retrying) return undefined;
    const timer = setInterval(() => void flushNotes(), RETRY_MS);
    return () => clearInterval(timer);
  }, [retrying]);

  // the text in the field now (a submit compares it after its write) and whether a submit is writing
  const typed = useRef(text);
  const adding = useRef(false);
  const [busy, setBusy] = useState(false);

  const type = (value: string): void => {
    typed.current = value;
    setText(value);
    setSaid(undefined);
    onDraft?.(value);
  };

  // one submit at a time: a second tap while the first is kept on the device would keep the note twice
  const add = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (adding.current) return;
    const sent = typed.current;
    const checked = checkNote(sent);
    if ('error' in checked) {
      setSaid(checked.error);
      return;
    }
    adding.current = true;
    setBusy(true);
    try {
      const kept = await addNote(kind, item, checked.body);
      const same = typed.current === sent; // text typed during the write is the person's next note: it stays
      if (kept) {
        if (same) type('');
      } else {
        setSaid(
          same
            ? 'تعذّر حفظ الملاحظة على هذا الجهاز، والنص باقٍ في الحقل. يمكن الإضافة ثانيةً.'
            : 'تعذّر حفظ الملاحظة السابقة على هذا الجهاز، وهي في القائمة: «إزالة من الجهاز» تزيلها.',
        );
      }
    } finally {
      adding.current = false;
      setBusy(false);
    }
  };

  const deleted = (id: string): void => {
    const at = notes.findIndex((n) => n.id === id);
    const next = notes[at + 1] ?? notes[at - 1];
    afterDelete.current = { gone: id, next: next?.id ?? waiting[0]?.id ?? null };
  };

  const kept = thread.data !== undefined;
  const failed = thread.state === 'offline' || thread.state === 'error';
  return (
    <Card title="الملاحظات" class="notes-thread">
      <div ref={card}>
        <PinnedNotes notes={pinned} />
        {thread.state === 'loading' && !kept && <p class="notes-quiet">تُقرأ الملاحظات…</p>}
        {failed && (
          <div class="notes-quiet notes-failed">
            <p>
              {thread.state === 'error'
                ? 'تعذّرت قراءة الملاحظات.'
                : kept
                  ? `${OFFLINE_NOTE}: المعروض آخر ما حُفظ.`
                  : `${OFFLINE_NOTE}: لا نسخة محفوظة من ملاحظات هذا العنصر على الجهاز.`}
            </p>
            <Button onClick={reload}>إعادة قراءة الملاحظات</Button>
          </div>
        )}
        {thread.state === 'ready' && notes.length === 0 && waiting.length === 0 && <p class="notes-quiet">لا ملاحظات بعد.</p>}
        {(notes.length > 0 || waiting.length > 0) && (
          <ol class="notes-list">
            {notes.map((note) => (
              <NoteRow key={note.id} note={note} onChanged={reload} onDeleted={deleted} />
            ))}
            {waiting.map((note) => (
              <PendingRow key={note.id} note={note} />
            ))}
          </ol>
        )}
        <form class="notes-new" onSubmit={(event) => void add(event)} noValidate>
          <Field label="ملاحظة جديدة في السلسلة" multiline value={text} maxLength={NOTE_MAX} error={said} onInput={type} />
          <Button type="submit" disabled={busy}>
            إضافة الملاحظة
          </Button>
        </form>
      </div>
    </Card>
  );
}
