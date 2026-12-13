import type { ComponentChildren } from 'preact';

import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Skeleton } from '../../ui/Skeleton';

export interface MissionCardProps {
  mission: string;
  vision: string;
  /** The settings are still being read. */
  loading?: boolean;
  /** The settings could not be read, and no saved copy exists: offline, or refused. */
  unavailable?: 'offline' | 'error';
  /** Reads the settings again (R-handover m-8: the card was a dead end when only it failed). */
  onRetry?(): void;
}

function Piece({ name, text }: { name: string; text: string }) {
  return (
    <div class="mission-piece">
      <h3 class="mission-name">{name}</h3>
      {/* the person's own words, as written: line breaks and spaces kept, nothing added or changed */}
      {text === '' ? <p class="mission-empty">لم تُكتب بعد</p> : <p class="mission-text">{text}</p>}
    </div>
  );
}

/** «رسالتي» and «رؤيتي»: shown exactly as the person wrote them in the settings, or a plain «لم تُكتب بعد»
 *  with the way to write them. Nothing here is generated, suggested or reworded. */
export function MissionCard({ mission, vision, loading = false, unavailable, onRetry }: MissionCardProps) {
  const empty = mission === '' || vision === '';
  let body: ComponentChildren;
  if (loading) {
    body = (
      <>
        <Skeleton />
        <Skeleton inlineSize="70%" />
      </>
    );
  } else if (unavailable !== undefined) {
    body = (
      <>
        <p class="mission-empty">{unavailable === 'offline' ? 'لا نسخة محفوظة بعد' : 'تعذّرت القراءة الآن.'}</p>
        {onRetry && <Button onClick={onRetry}>إعادة المحاولة</Button>}
      </>
    );
  } else {
    body = (
      <>
        <div class="mission-pieces">
          <Piece name="رسالتي" text={mission} />
          <Piece name="رؤيتي" text={vision} />
        </div>
        <div class="mission-links">
          {empty && (
            <a class="mission-link" href="/settings">
              كتابتهما من الإعدادات
            </a>
          )}
          {/* the page of the mission and the vision, where they are read whole */}
          <a class="mission-link" href="/mission">
            عرض
          </a>
        </div>
      </>
    );
  }
  return (
    <Card title="رسالتي ورؤيتي" class="mission-card">
      {body}
    </Card>
  );
}
