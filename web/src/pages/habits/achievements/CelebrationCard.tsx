import { useEffect, useState } from 'preact/hooks';

import { takeCelebration } from '../../../settings/celebrations';
import { Button } from '../../../ui/Button';
import { Card } from '../../../ui/Card';
import { LinkButton } from '../../home/LinkButton';
import { celebrationWord, type AchievementsOut } from './data';

/** One calm celebration card (REWARDS §4, mock `Celebration.tsx`): a milestone kept yesterday, at most once a
 *  day on this device and never while celebrations are switched off in «العرض». Short and closable, never a
 *  modal: no sound, no motion, no exclamation mark, no address. It speaks once (a polite status) and does not
 *  take the focus; the milestone stays in «إنجازاتي» whatever happens to this card. */
export function CelebrationCard({ out, link = false }: { out: AchievementsOut; link?: boolean }) {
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
  return (
    <Card title="معلم جديد" class="ach-celebration">
      <p class="ach-celebration-text" role="status">
        {celebrationWord(celebration, unit)}
      </p>
      <p class="ach-note">يبقى في «إنجازاتي» ولا يُسحب.</p>
      <div class="ach-actions">
        <Button onClick={() => setShown(false)}>متابعة</Button>
        {link && <LinkButton href="/habits/achievements">عرض الإنجازات</LinkButton>}
      </div>
    </Card>
  );
}
