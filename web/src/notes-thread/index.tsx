// The mount point of the notes thread: one line in the task form and one in the habit page. The thread itself
// is its own chunk, fetched when the page draws it; a chunk that cannot be fetched says so with a retry, and a
// failed fetch is forgotten so the retry asks again.

import type { AnyComponent } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { Button } from '../ui/Button';
import type { NotesThreadProps } from './NotesThread';
import './notes-thread.css';

type Thread = AnyComponent<NotesThreadProps>;

let loaded: Thread | undefined;
let pending: Promise<Thread> | null = null;

function load(): Promise<Thread> {
  pending ??= import('./NotesThread').then(
    (module) => (loaded = module.NotesThread),
    (error: unknown) => {
      pending = null;
      throw error;
    },
  );
  return pending;
}

export function NotesThreadMount(props: NotesThreadProps) {
  const [thread, setThread] = useState<Thread | undefined>(() => loaded);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (thread !== undefined) return undefined;
    let live = true;
    load().then(
      (module) => live && setThread(() => module),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [thread, attempt]);

  if (thread !== undefined) {
    const Thread = thread;
    return <Thread {...props} />;
  }
  if (!failed) return <p class="notes-quiet">تُقرأ الملاحظات…</p>;
  return (
    <div class="notes-quiet" role="alert">
      <p>تعذّر تحميل الملاحظات.</p>
      <Button
        onClick={() => {
          setFailed(false);
          setAttempt((n) => n + 1);
        }}
      >
        إعادة المحاولة
      </Button>
    </div>
  );
}
