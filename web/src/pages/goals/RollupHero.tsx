import { Ring } from '../../charts/Ring';
import { fmt } from '../../lib/format';
import { pctOrDash } from '../../goals/format';
import { headline, headlineText, RollupFacts, rollupOf } from '../../goals/rollup';
import type { CardFull, GoalOutcome } from '../../goals/types';
import { HeroCard } from '../../ui/HeroCard';

/** A small goal the plan does not list (a card that was moved or is not in this copy): a neutral name, no link. */
const UNKNOWN_CHILD = 'هدف صغير';

/** The hero of a big goal's page: the server's roll-up of its small goals as the one big number with a ring,
 *  the facts under it (the milestones, how many small goals are measured, the weights), and the small goals
 *  in the order the server sent them, each with its own number and its weight when it is not 1. The number is
 *  the server's: nothing here works a percentage out of the children. */
export function RollupHero({ outcome, cards }: { outcome: GoalOutcome; cards: readonly CardFull[] }) {
  const rollup = rollupOf(outcome);
  const children = rollup?.children ?? [];
  return (
    <HeroCard title="تقدّم الهدف" class="gd-hero">
      <div class="gd-hero-main">
        <Ring value={headline(outcome) ?? Number.NaN} label={outcome.title} size={96} figure={false} />
        <p class="gd-hero-figure">
          <span class="num-lg num">{headlineText(outcome)}</span>
          <span class="gd-hero-note">من الأهداف الصغيرة المقيسة</span>
        </p>
      </div>
      <RollupFacts outcome={outcome} />
      {children.length > 0 && (
        <ul class="gd-children" aria-label="الأهداف الصغيرة">
          {children.map((child) => {
            const found = cards.find((c) => c.page_id === child.child_ref);
            return (
              <li key={child.child_ref} class="gd-child" data-child={child.child_ref}>
                {found === undefined ? (
                  <span class="gd-child-title">{UNKNOWN_CHILD}</span>
                ) : (
                  <a class="gd-child-title" href={`/goals/${encodeURIComponent(child.child_ref)}`}>
                    {found.title}
                  </a>
                )}
                <span class="gd-child-meta">
                  {child.weight !== 1 && <span>{`الوزن ${fmt.num(child.weight)}`}</span>}
                  <span class="gd-child-pct num">{pctOrDash(child.completion)}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </HeroCard>
  );
}
