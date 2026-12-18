import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { plus } from '../../ui/icons';

/** The empty state of the goals page: a short, neutral line that points at «جديد» in the page head, and the first
 *  step itself, a big goal (3.7). No templates and no advice: the explanation for a brand-new account is a later
 *  one-hunk change here. One component so that change stays small. */
export function GoalsEmpty({ onNewGoal }: { onNewGoal?(): void }) {
  return (
    <>
      <p class="goals-empty-note">تُضاف الأهداف بأسمائها من «جديد»: هدف كبير أو بطاقة أو محطة، وتظهر هنا مع محطاتها وتقدّمها.</p>
      {onNewGoal !== undefined && (
        <Button variant="primary" aria-haspopup="dialog" onClick={onNewGoal}>
          <Icon icon={plus} size={16} />
          إضافة هدف كبير
        </Button>
      )}
    </>
  );
}
