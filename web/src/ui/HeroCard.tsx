import { CardBase, type CardProps } from './Card';

/** The one tinted card at the head of a page, holding a ring or a big number (Sunny Beach Day: a
 *  light teal surface with a teal border, not an ink one). Its controls keep the light-surface colours. */
export function HeroCard(props: CardProps) {
  return <CardBase {...props} base="hero-card" />;
}
