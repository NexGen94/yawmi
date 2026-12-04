/// <reference types="vite/client" />
// (for the stylesheet import below: the test tsconfig does not load vite client types itself)

import { useLocation } from 'preact-iso';
import { useEffect, useState } from 'preact/hooks';

import { peekPlan } from '../../meditate/local';
import { useDigits } from '../../settings/digits';
import { MeditateIdle } from './Idle';
import { MeditateSession } from './Session';
import './meditate.css';

/** The session opens only from «بدء التأمل», which hands it the choice. Opened any other way (a reload, a
 *  link, the forward button) there is no choice: it goes back to the start and writes nothing. */
function SessionRoute() {
  const location = useLocation();
  const [plan] = useState(peekPlan);
  useEffect(() => {
    if (plan === null) location.route('/meditate', true);
  }, [plan]);
  if (plan === null) return null;
  return (
    <div class="med-page">
      <h1>التأمل</h1>
      <MeditateSession plan={plan} />
    </div>
  );
}

/** `/meditate` (the length, the bell, the week) and `/meditate/session` (the settle, the minutes, the
 *  question): one lazy page for both, so the chunk is `page-meditate-*`. */
export default function MeditatePage() {
  useDigits();
  const { path } = useLocation();
  const session = path.replace(/\/+$/, '') === '/meditate/session';
  return session ? <SessionRoute /> : <MeditateIdle />;
}
