import type { ComponentChildren } from 'preact';

import { HABIT_TEMPLATES } from './templates';
import './empty-start.css';

/** The template «ابدأ صغيراً» opens: one tap a day, a minute at most. W10's first-habit path is the
 *  habit editor already filled from a template (`/habits/new?template=<id>`); there is no separate
 *  wizard, so this opens the editor with the smallest template. */
export const START_SMALL = 'screens';

export interface EmptyStartProps {
  /** One sentence: what the page is for. */
  purpose: ComponentChildren;
  /** How many templates to list (all of them by default); a «كل القوالب» link follows a short list. */
  templates?: number;
  /** Draw «عادة جديدة» (default). A page that already has that action beside it turns it off, and
   *  «ابدأ صغيراً» becomes the main one. */
  create?: boolean;
}

/** What a brand-new account sees where its habits would be: what the page is for, «ابدأ صغيراً» and
 *  «عادة جديدة», and the generic templates (W1, W10). Every link only opens the editor; nothing is
 *  created, and nothing here comes from anyone's data. Mounted by home and habits; goals and the day
 *  mount it in their own tasks (a follow-up Issue). */
export function EmptyStart({ purpose, templates, create = true }: EmptyStartProps) {
  const shown = templates === undefined ? HABIT_TEMPLATES : HABIT_TEMPLATES.slice(0, templates);
  return (
    <div class="empty-start">
      <p class="empty-start-purpose">{purpose}</p>
      <div class="empty-start-actions">
        {create && (
          <a class="btn btn-primary" href="/habits/new">
            عادة جديدة
          </a>
        )}
        <a class={create ? 'btn btn-quiet' : 'btn btn-primary'} href={`/habits/new?template=${START_SMALL}`}>
          ابدأ صغيراً
        </a>
      </div>
      <div class="habit-templates">
        <p class="habit-templates-title">قوالب للبداية، وكلها قابلة للتعديل:</p>
        <ul class="habit-templates-list" aria-label="قوالب عادات">
          {shown.map((t) => (
            <li key={t.id}>
              <a class="btn btn-quiet" href={`/habits/new?template=${t.id}`}>
                {t.title_ar}
              </a>
            </li>
          ))}
        </ul>
        {templates !== undefined && templates < HABIT_TEMPLATES.length && (
          <a class="btn btn-quiet" href="/habits?library=1">
            كل القوالب
          </a>
        )}
      </div>
    </div>
  );
}
