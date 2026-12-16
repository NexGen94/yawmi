import { Ring } from '../../charts/Ring';
import { fmt } from '../../lib/format';
import { LinkButton } from './LinkButton';

export interface TodayHeroProps {
  done: number;
  due: number;
  /** Habits due today that the ring does not count (abstain habits). */
  others?: number;
}

/** The first indicator of the strip: today's habits done, as a small ring and as «3 من 6». With no
 *  habit due it says so and offers the action that fills the page. */
export function TodayHero({ done, due, others = 0 }: TodayHeroProps) {
  return (
    <div class="strip-tile today-hero" role="group" aria-label="عادات اليوم">
      <p class="tile-label" aria-hidden="true">
        العادات
      </p>
      {due > 0 ? (
        <div class="tile-body">
          <Ring value={done / due} label="إنجاز اليوم" size={44} figure={false} />
          <div class="tile-figures">
            <p class="hero-count tile-figure">{`${fmt.num(done)} من ${fmt.num(due)}`}</p>
            <p class="hero-note tile-sub">عادات منجزة اليوم</p>
          </div>
        </div>
      ) : others > 0 ? (
        // Only abstain habits are due: there is something today, just nothing the ring counts
        // (R-handover m-8: it said «لا عادات مستحقة اليوم»).
        <p class="state-text tile-sub">عادات اليوم كلها امتناع، ولا تُعدّ في الحلقة.</p>
      ) : (
        <div class="tile-empty">
          <p class="state-text tile-sub">لا عادات مستحقة اليوم</p>
          <LinkButton href="/habits/new">عادة جديدة</LinkButton>
        </div>
      )}
    </div>
  );
}
