import { useEffect, useState } from 'preact/hooks';

import { clockText } from '../focus/timer';
import { Icon, type IconName } from '../ui/Icon';
import { onOwnPage, resumeSession, SESSION_HREF, SESSION_TITLE, secondsLeft, type SessionKind, useActiveSession } from './session';

const KIND_ICON: Record<SessionKind, IconName> = { focus: 'timer', breath: 'wind', meditate: 'leaf' };

/** The one bar for a session that runs (D-171 #13): focus, breath and meditation look alike. A floating pill
 *  over the page with the kind, the time left and «العودة إلى الجلسة». It shows on every page but the
 *  session's own (and on its own too while the person has put it aside), and it follows a hand-over from one
 *  kind to another. The state is the shell's (shell/session.ts), so a navigation never loses it. */
export function SessionBar({ path }: { path: string }) {
  const { session, minimised } = useActiveSession(path);
  const [now, setNow] = useState(() => Date.now());
  const visible = session !== null && (minimised || !onOwnPage(session.kind, path));

  useEffect(() => {
    if (!visible) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [visible, session?.kind, session?.startedAt]);

  useEffect(() => {
    document.documentElement.classList.toggle('has-sess', visible);
    return () => document.documentElement.classList.remove('has-sess');
  }, [visible]);

  if (!visible || session === null) return null;
  const left = secondsLeft(session, now);
  return (
    <section class="sess-bar" aria-label="جلسة جارية" data-kind={session.kind}>
      <span class="sess-ic">
        <Icon name={KIND_ICON[session.kind]} />
      </span>
      <span class="sess-text">
        <span class="sess-title">{SESSION_TITLE[session.kind]}</span>
        {left !== null && <span class="sess-left">{`متبقٍ ${clockText(left)}`}</span>}
      </span>
      <a class="sess-back" href={SESSION_HREF[session.kind]} onClick={resumeSession}>
        العودة إلى الجلسة
      </a>
    </section>
  );
}
