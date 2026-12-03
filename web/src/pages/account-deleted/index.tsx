import { LOGIN_PATH } from '../../auth/paths';
import './account-deleted.css';

/** What each outcome says, and under which heading. Only `done` and `pending_identity` are known to have
 *  deleted the data, and only they say so; `pending_data` says it began, and `unknown` (and anything the
 *  address does not name) says it could not be confirmed. */
const CONTENT: Record<string, { title: string; text: string }> = {
  done: {
    title: 'تم حذف الحساب',
    text: 'حُذف الحساب وكل بياناته من الخادم، وأُزيل ما كان محفوظاً على هذا المتصفح.',
  },
  pending_identity: {
    title: 'تم حذف بيانات الحساب',
    text: 'حُذفت بيانات الحساب وأُزيل ما كان على هذا المتصفح. تبقى خطوة أخيرة هي إغلاق هوية الدخول، وتكتمل دون حاجة إلى أي إجراء آخر.',
  },
  pending_data: {
    title: 'بدأ حذف الحساب',
    text: 'بدأ حذف الحساب وسيكتمل، وأُزيل ما كان على هذا المتصفح. لا يمكن الدخول بهذا الحساب في هذه الأثناء.',
  },
  unknown: {
    title: 'حذف الحساب',
    text: 'تعذّر التأكد من نتيجة الحذف بعد انتهاء الجلسة، وأُزيل ما كان على هذا المتصفح. إن لم يعد الدخول بهذا الحساب ممكناً فقد بدأ حذفه، وتكتمل بقية الخطوات دون حاجة إلى إجراء آخر.',
  },
};

/** Where the address names no known outcome: nothing is stated as done. */
const UNSTATED = {
  title: 'حذف الحساب',
  text: 'هذه الصفحة تظهر بعد طلب حذف الحساب، ولا تذكر نتيجته. إن لم يعد الدخول بهذا الحساب ممكناً فقد بدأ حذفه، وتكتمل بقية الخطوات دون حاجة إلى إجراء آخر.',
};

/** /account-deleted: where an account lands once it is deleted. A page without a session: no
 *  navigation, one plain statement and one way on. The outcome comes from the address (`s`), and only
 *  one of the four known words is ever read, so nothing of the address is drawn. Without one of them the
 *  page does not state a deletion. */
export default function AccountDeletedPage() {
  const outcome = new URLSearchParams(location.search).get('s') ?? '';
  const { title, text } = (Object.hasOwn(CONTENT, outcome) ? CONTENT[outcome] : undefined) ?? UNSTATED;
  return (
    <div class="deleted-page">
      <section class="card deleted-card" aria-labelledby="deleted-title">
        <h1 id="deleted-title">{title}</h1>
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
