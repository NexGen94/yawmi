import { timesPerWeek } from '../../habits/rhythm';
import { HABIT_TEMPLATES, type HabitTemplate } from '../../habits/templates';
import { fmt } from '../../lib/format';

/** How often and how long, in two short phrases: «كل يوم · 5 دقائق». */
function metaOf(t: HabitTemplate): string {
  const rhythm = t.period === 'week' && t.kind === 'boolean' ? timesPerWeek(t.target_per_period) : t.period === 'week' ? 'كل أسبوع' : 'كل يوم';
  const effort = t.minutes <= 1 ? 'نقرة واحدة' : fmt.count(t.minutes, 'minute');
  return `${rhythm} · ${effort}`;
}

/** The habit library: small generic habits, each opening the editor already filled. Nothing is saved until
 *  the person saves it there, and no reminder is set. */
export function TemplateLibrary() {
  return (
    <>
      <div class="habits-head">
        <h1>مكتبة القوالب</h1>
        <a class="btn btn-quiet" href="/habits">
          العادات
        </a>
      </div>
      <p class="habits-scope-note">قوالب عامة صغيرة، كل منها قابل للتعديل قبل الحفظ، ولا شيء يُحفظ قبل ذلك.</p>
      <ul class="template-library" aria-label="قوالب عادات">
        {HABIT_TEMPLATES.map((t) => (
          <li key={t.id}>
            <a class="template-card" href={`/habits/new?template=${t.id}`}>
              <span class="template-title">{t.title_ar}</span>
              <span class="template-meta">{metaOf(t)}</span>
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}
