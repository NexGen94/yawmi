import { useEffect, useRef, useState } from 'preact/hooks';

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
  type PendingNote,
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
}

/** How often the notes not sent yet are tried again while the thread is on screen. */
const RETRY_MS = 5000;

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
          <p class="notes-meta">ملاحظة الإكمال · {dayLabel(note.day)}</p>
          <p class="notes-body">{note.text}</p>
        </li>
      ))}
    </ol>
  );
}

function NoteRow({ note, onChanged }: { note: Note; onChanged(): void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note.body);
  const [confirming, setConfirming] = useState(false);
  const [said, setSaid] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const editable = Date.parse(note.editable_until) > Date.now();

  const run = async (change: () => Promise<ChangeResult>): Promise<void> => {
    setBusy(true);
    const result = await change();
    setBusy(false);
    if (result.ok) {
      setEditing(false);
      setConfirming(false);
      setSaid(undefined);
      onChanged();
    } else setSaid(REASONS[result.reason]);
  };

  const save = (): void => {
    const checked = checkNote(draft);
    if ('error' in checked) setSaid(checked.error);
    else void run(() => editNote(note.id, checked.body));
  };

  return (
    <li class="notes-item">
      <p class="notes-meta">
        <time dateTime={note.created_at}>{stamp(note.created_at)}</time>
        {note.edited_at && <span> · عُدّلت</span>}
      </p>
      {editing ? (
        <div class="notes-edit">
          <Field label="نص الملاحظة" multiline value={draft} maxLength={NOTE_MAX} onInput={setDraft} />
          <div class="notes-actions">
            <Button disabled={busy} onClick={save}>
              حفظ التعديل
            </Button>
            <Button onClick={() => setEditing(false)}>إلغاء</Button>
          </div>
        </div>
      ) : (
        <p class="notes-body">{note.body}</p>
      )}
      {!editing && (
        <div class="notes-actions">
          {editable && (
            <Button
              onClick={() => {
                setDraft(note.body);
                setEditing(true);
              }}
            >
              تعديل
            </Button>
          )}
          {confirming ? (
            <Button disabled={busy} onClick={() => void run(() => deleteNote(note.id))}>
              تأكيد الحذف
            </Button>
          ) : (
            <Button onClick={() => setConfirming(true)}>حذف</Button>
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

function PendingRow({ note }: { note: PendingNote }) {
  return (
    <li class="notes-item notes-pending">
      <p class="notes-meta">
        <time dateTime={note.at}>{stamp(note.at)}</time>
        <span> · {note.refused ? 'لم يقبلها الخادم' : 'تُرسل عند الاتصال'}</span>
      </p>
      <p class="notes-body">{note.body}</p>
      {note.refused && (
        <div class="notes-actions">
          <Button onClick={() => forgetNote(note.id)}>إزالة من الجهاز</Button>
        </div>
      )}
    </li>
  );
}

/** The thread of one item: its notes oldest first, the notes not sent yet after them, and a field for a new one.
 *  A new note is kept on this device first and sent when it can; an edit (24 hours) and a delete need the network. */
export function NotesThread({ kind, item, pinned = [] }: NotesThreadProps) {
  const thread = useQuery<Note[]>(`notes/${kind}/${item}`, (signal) => fetchThread(kind, item, signal));
  const waiting = usePending(kind, item);
  const [text, setText] = useState('');
  const [said, setSaid] = useState<string | undefined>();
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
    void flushNotes();
    const online = (): void => void flushNotes();
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, []);

  // a note on an item the server does not have yet (a task still in the outbox) is tried again while it waits
  const retrying = waiting.some((note) => !note.refused);
  useEffect(() => {
    if (!retrying) return undefined;
    const timer = setInterval(() => void flushNotes(), RETRY_MS);
    return () => clearInterval(timer);
  }, [retrying]);

  const add = (event: Event): void => {
    event.preventDefault();
    const checked = checkNote(text);
    if ('error' in checked) {
      setSaid(checked.error);
      return;
    }
    addNote(kind, item, checked.body);
    setText('');
    setSaid(undefined);
  };

  const empty = notes.length === 0 && waiting.length === 0;
  return (
    <Card title="الملاحظات" class="notes-thread">
      <PinnedNotes notes={pinned} />
      {thread.state === 'loading' && thread.data === undefined ? (
        <p class="notes-quiet">تُقرأ الملاحظات…</p>
      ) : (
        <>
          {thread.state === 'offline' && <p class="notes-quiet">{OFFLINE_NOTE}: المعروض آخر ما حُفظ.</p>}
          {thread.state === 'error' && <p class="notes-quiet">تعذّرت قراءة الملاحظات.</p>}
          {empty ? (
            <p class="notes-quiet">لا ملاحظات بعد.</p>
          ) : (
            <ol class="notes-list">
              {notes.map((note) => (
                <NoteRow key={note.id} note={note} onChanged={reload} />
              ))}
              {waiting.map((note) => (
                <PendingRow key={note.id} note={note} />
              ))}
            </ol>
          )}
        </>
      )}
      <form class="notes-new" onSubmit={add} noValidate>
        <Field
          label="ملاحظة جديدة"
          multiline
          value={text}
          maxLength={NOTE_MAX}
          error={said}
          onInput={(value) => {
            setText(value);
            setSaid(undefined);
          }}
        />
        <Button type="submit">
          إضافة الملاحظة
        </Button>
      </form>
    </Card>
  );
}
