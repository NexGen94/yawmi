import { fmt } from '../../lib/format';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';

export interface RestDayDialogProps {
  open: boolean;
  /** How many habits become rest today. */
  count: number;
  onConfirm(): void;
  onClose(): void;
}

const habitsWord = (n: number): string => (n === 1 ? 'عادة واحدة' : fmt.countAfter(n, 'habit'));

/** «يوم راحة»: one gentle, free, unlimited choice for today. No reason is asked and nothing is owed. */
export function RestDayDialog({ open, count, onConfirm, onClose }: RestDayDialogProps) {
  return (
    <Dialog
      open={open}
      title="يوم راحة"
      onClose={onClose}
      actions={
        <>
          <Button variant="primary" disabled={count === 0} onClick={onConfirm}>
            تأكيد يوم الراحة
          </Button>
          <Button onClick={onClose}>لاحقاً</Button>
        </>
      }
    >
      <p class="rest-lead">لا يُحتسب شيء، والسلسلة محفوظة.</p>
      {count > 0 ? (
        <p>{`يصير اليوم «يوم راحة» في ${habitsWord(count)}: المجدولة اليوم ولم يُسجَّل فيها شيء.`}</p>
      ) : (
        <p>لا عادة مجدولة اليوم بلا تسجيل.</p>
      )}
      <p class="rest-note">العادات التي سُجّل فيها شيء اليوم تبقى كما هي. يمكن التراجع من الإشعار ما دام التسجيل غير مُرسل، وتسجيل العادة لاحقاً اليوم يستبدل يوم الراحة.</p>
    </Dialog>
  );
}
