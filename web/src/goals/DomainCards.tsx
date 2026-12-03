import { ProgressBar } from '../charts/ProgressBar';
import { Card } from '../ui/Card';
import { buildDomainCards, type DomainMeasure, type DomainSource } from './domains';
import { pctOrDash } from './format';
import { Iso } from './Iso';
import './DomainCards.css';

export type DomainOutcome = DomainSource;

export interface DomainCardsProps {
  /** `GoalsOut.outcomes` or `OverviewOut.outcomes`: only the code, the title and the completion are read. */
  outcomes: readonly DomainOutcome[];
  /** `aggregate` shows the roll-up of the small goals (the goals page); the default is the milestone ratio (home). */
  measure?: DomainMeasure;
}

/** The domains (design A8): one card for each big goal of the user, under the name the user gave it,
 *  with how far it has come. With no big goal there is nothing to draw. */
export function DomainCards({ outcomes, measure }: DomainCardsProps) {
  const cards = buildDomainCards(outcomes, measure);
  if (cards.length === 0) return null;
  return (
    <div class="domain-grid">
      {cards.map((card) => (
        <Card key={card.key} title={<Iso text={card.title} />} headingLevel={3} class="domain-card">
          <p class="domain-figure">
            <span class="num-lg">{pctOrDash(card.completion)}</span>
            <span class="domain-figure-note">إنجاز الهدف</span>
          </p>
          <ProgressBar value={card.completion ?? Number.NaN} label={card.title} />
        </Card>
      ))}
    </div>
  );
}
