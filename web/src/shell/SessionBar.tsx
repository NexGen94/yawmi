import { useEffect, useState } from 'preact/hooks';

import { clockText } from '../focus/timer';
import { Icon, type IconShape } from '../ui/Icon';
import { leaf, pause, play, timer, wind } from '../ui/icons';
import { liveDetail, onOwnPage, pauseSession, resumeRun, resumeSession, SESSION_HREF, SESSION_TITLE, secondsLeft, type SessionKind, useActiveSession } from './session';

const KIND_ICON: Record<SessionKind, IconShape> = { focus: timer, breath: wind, meditate: leaf };

/** The one bar for a session that runs (D-171 #13): focus, breath and meditation look alike. A floating pill
 *  over the page with the kind, the time left, «إيقاف مؤقت» and «العودة إلى الجلسة». It shows on every page but
 *  the session's own (and on its own too while the person has put it aside), and it follows a hand-over from one
 *  kind to another. The state is the shell's (shell/session.ts), so a navigation never loses it. */
export function SessionBar({ path }: { path: string }) {
  const { session, minimised } = useActiveSession(path);
  const [now, setNow] = useState(() => Date.now());
  const visible = session !== null && (minimised || !onOwnPage(session.kind, path));
  const paused = session?.pausedAt != null;

  useEffect(() => {
    if (!visible || paused) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [visible, paused, session?.kind, session?.startedAt]);

  useEffect(() => {
    document.documentElement.classList.toggle('has-sess', visible);
    return () => document.documentElement.classList.remove('has-sess');
  }, [visible]);

  if (!visible || session === null) return null;
  const left = secondsLeft(session, now);
  // a breath says which phase it is in and how far, from the controller that paces it (no page needs to be open)
  const detail = liveDetail(now);
  // Past the planned time there is no time to say (never a negative, never a blame).
  const timeText = left !== null && left > 0 ? `متبقٍ ${clockText(left)}` : null;
  return (
    <section class="sess-bar" aria-label="جلسة جارية" data-kind={session.kind} data-paused={paused ? '' : undefined}>
      <span class="sess-ic">
        <Icon icon={KIND_ICON[session.kind]} />
      </span>
      <span class="sess-text">
        <span class="sess-title">{SESSION_TITLE[session.kind]}</span>
        {paused ? <span class="sess-left">متوقفة مؤقتاً</span> : timeText !== null && <span class="sess-left">{timeText}</span>}
        {detail !== null && (
          <span class="sess-phase">
            <span class="sess-phase-word">{detail.text}</span>
            <span class="sess-phase-track" aria-hidden="true">
              <span class="sess-phase-fill" style={{ '--p': detail.progress.toFixed(2) }} />
            </span>
          </span>
        )}
      </span>
      <button
        type="button"
        class="sess-pause"
        aria-label={paused ? 'استئناف الجلسة' : 'إيقاف الجلسة مؤقتاً'}
        title={paused ? 'استئناف الجلسة' : 'إيقاف الجلسة مؤقتاً'}
        onClick={() => void (paused ? resumeRun() : pauseSession())}
      >
        <Icon icon={paused ? play : pause} />
      </button>
      <a class="sess-back" href={SESSION_HREF[session.kind]} onClick={resumeSession}>
        العودة إلى الجلسة
      </a>
    </section>
  );
}
