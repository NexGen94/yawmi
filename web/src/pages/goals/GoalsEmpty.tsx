/** The empty state of the goals page: a short, neutral line that points at the two buttons of the page head
 *  (no templates and no advice: the explanation for a brand-new account is a later one-hunk change here).
 *  One component so that change stays small. */
export function GoalsEmpty() {
  return <p class="goals-empty-note">تُضاف الأهداف بأسمائها من «بطاقة جديدة» أو «محطة جديدة»، وتظهر هنا مع محطاتها وتقدّمها.</p>;
}
