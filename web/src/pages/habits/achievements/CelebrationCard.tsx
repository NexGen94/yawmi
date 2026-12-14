import { useEffect, useState } from 'preact/hooks';

import { takeCelebration } from '../../../settings/celebrations';
import { Card } from '../../../ui/Card';
import { celebrationWord, type AchievementsOut } from './data';

/** One calm celebration card (REWARDS §3): a milestone earned today or yesterday, at most once a day on this
 *  device and never while celebrations are switched off in «العرض». No motion, no exclamation mark, no address:
 *  the moment is a sentence, and the milestone stays in the list whatever happens to this card. */
export function CelebrationCard({ out }: { out: AchievementsOut }) {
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
    </Card>
  );
}
