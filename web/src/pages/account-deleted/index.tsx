import { LOGIN_PATH } from '../../auth/paths';
import './account-deleted.css';

const TEXT: Record<string, string> = {
  done: 'حُذف الحساب وكل بياناته من الخادم، وأُزيل ما كان محفوظاً على هذا المتصفح.',
  pending_identity:
    'حُذفت بيانات الحساب وأُزيل ما كان على هذا المتصفح. تبقى خطوة أخيرة هي إغلاق هوية الدخول، وتكتمل دون أي إجراء من جهتك.',
  pending_data: 'بدأ حذف الحساب وسيكتمل، وأُزيل ما كان على هذا المتصفح. لا يمكن الدخول بهذا الحساب في هذه الأثناء.',
  unknown:
    'تعذّر التأكد من نتيجة الحذف بعد انتهاء الجلسة، وأُزيل ما كان على هذا المتصفح. إن لم يعد الدخول بهذا الحساب ممكناً فقد بدأ حذفه، وتكتمل بقية الخطوات دون حاجة إلى إجراء آخر.',
};

/** /account-deleted: where an account lands once it is deleted. A page without a session: no
 *  navigation, one plain statement and one way on. The outcome comes from the address (`s`), and only
 *  one of the four known words is ever read, so nothing of the address is drawn. */
export default function AccountDeletedPage() {
  const outcome = new URLSearchParams(location.search).get('s') ?? 'done';
  const text = TEXT[outcome] ?? TEXT.done;
  return (
    <div class="deleted-page">
      <section class="card deleted-card" aria-labelledby="deleted-title">
        <h1 id="deleted-title">تم حذف الحساب</h1>
        <p role="status">{text}</p>
        <p class="deleted-note">قد تبقى نسخة مما حُذف في النسخ الاحتياطية للخادم مدةً محدودة ثم تزول معها.</p>
        <p>
          <a class="deleted-link" href={LOGIN_PATH}>
            الانتقال إلى صفحة الدخول
          </a>
        </p>
      </section>
    </div>
  );
}
