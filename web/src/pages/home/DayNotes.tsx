// The two cards of the board that show on their day only (HOME.md §5): the weekly review, and the closed day. Small and
// in the first load: the closed card carries the way back to the evening entry.

import { Card } from '../../ui/Card';
import { LinkButton } from './LinkButton';

/** «مراجعة الأسبوع»: on the day of the weekly review, while the review is on. */
export function ReviewCard() {
  return (
    <Card title="مراجعة الأسبوع" class="home-review">
      <p class="state-text">اليوم يوم المراجعة الأسبوعية: نظرة على الأسبوع وما بعده.</p>
      <LinkButton href="/review">بدء المراجعة</LinkButton>
    </Card>
  );
}

/** «أُغلق اليوم»: the day's closing is saved, with the way back to it. */
export function ClosedCard() {
  return (
    <Card title="أُغلق اليوم" class="next-step next-step-closed">
      <p class="next-step-note">سُجّل إغلاق اليوم.</p>
      <LinkButton href="/day/evening">تعديل الإغلاق</LinkButton>
    </Card>
  );
}
