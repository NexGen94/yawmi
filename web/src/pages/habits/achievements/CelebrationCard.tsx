import { useEffect, useState } from 'preact/hooks';

import { takeCelebration } from '../../../settings/celebrations';
import { Button } from '../../../ui/Button';
import { Card } from '../../../ui/Card';
import { Icon } from '../../../ui/Icon';
import { x } from '../../../ui/page-icons';
import { LinkButton } from '../../home/LinkButton';
import { celebrationWord, milestoneName, type AchievementsOut } from './data';

export interface CelebrationCardProps {
  out: AchievementsOut;
  /** Offer «عرض الإنجازات» (every surface but «إنجازاتي» itself). */
  link?: boolean;
  /** The habit's own reason (its identity sentence): shown when it has one. `null`: it has none, so the card
   *  offers «كتابة السبب». Left out: not known here, so neither is shown. */
  reason?: string | null;
}

/** One calm celebration card (REWARDS §4, V3-08): a milestone kept yesterday, at most once a day on this
 *  device and never while celebrations are switched off in «العرض». Its title is the milestone itself
 *  («7 أيام متصلة», not «معلم جديد», DESIGN-designer.md:131); it says the habit, its reason or «كتابة السبب»,
 *  and offers «متابعة», «عرض الإنجازات» away from that page, and a named close button. Never a modal: no
 *  sound, no motion, no exclamation mark, no address. It speaks once (a polite status) and does not take the
 *  focus; the milestone stays in «إنجازاتي» whatever happens to this card. */
export function CelebrationCard({ out, link = false, reason }: CelebrationCardProps) {
  const celebration = out.celebrate;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    let alive = true;
    if (celebration) {
      void takeCelebration(out.today).then((take) => {
        if (alive) setShown(take);
      });
    }
    return () => {
      alive = false;
    };
  }, [celebration?.code, celebration?.kind, out.today]);

  if (!celebration || !shown) return null;
  const unit = out.habits.find((h) => h.code === celebration.code)?.unit ?? 'day';
  const name = milestoneName(celebration.kind, unit);
  return (
    <Card title={name} class="ach-celebration">
      <button type="button" class="icon-btn ach-celebration-close" aria-label={`إغلاق بطاقة «${name}»`} onClick={() => setShown(false)}>
        <Icon icon={x} />
      </button>
      <p class="ach-celebration-text" role="status">
        {celebrationWord(celebration, unit)}
      </p>
      {typeof reason === 'string' && reason.trim() !== '' && <p class="ach-celebration-reason">{reason}</p>}
      {reason === null && (
        <p class="ach-note">
          <a class="link-inline ach-reason-link" href={`/habits/${encodeURIComponent(celebration.code)}/edit`}>
            كتابة السبب
          </a>
        </p>
      )}
      <p class="ach-note">يبقى في «إنجازاتي» ولا يُسحب.</p>
      <div class="ach-actions">
        <Button onClick={() => setShown(false)}>متابعة</Button>
        {link && <LinkButton href="/habits/achievements">عرض الإنجازات</LinkButton>}
      </div>
    </Card>
  );
}
