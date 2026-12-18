import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';

import { Ring } from '../../charts/Ring';
import type { Day, WeekStart } from '../../domain/types';
import { fmt } from '../../lib/format';
import { Icon, type IconShape } from '../../ui/Icon';
import { check, repeat, smile, timer, wind } from '../../ui/icons';
import type { TaskCounts } from './rates';
import { useMindfulWeek, useMoodToday } from './useStripData';

/** What the habits read says about the person's health today. Only the sleep is read so far (kept for the day the
 *  strip has a health tile again, after Apple Health). */
export interface HealthToday {
  data_quality: 'missing' | 'low' | 'ok';
  sleep_minutes: number | null;
}

export interface IndicatorStripProps {
  day: Day;
  weekStart: WeekStart;
  /** The tasks of today; undefined while they are not read, or when they cannot be. */
  tasks: TaskCounts | undefined;
  /** The first read of the tasks is on its way: an undefined `tasks` is a wait, not a failure. */
  tasksLoading?: boolean;
  done: number;
  due: number;
  /** The habits of today are read: until then the tile shows a dash, and once read with none due, 0. */
  habitsRead: boolean;
  /** Habits due today that the ring does not count (abstain habits). */
  others: number;
  /** «7 أيام: 74%»: the share of the last seven days; null when there is no such day; undefined while unread. */
  habitsWeek: number | null | undefined;
  /** Today's focus minutes against the target; undefined while they are not read. */
  focus: { minutes: number; target: number | null } | undefined;
  /** Yesterday's focus score (0 to 100); null: none can be said. */
  focusYesterday: number | null;
  /** `breath_weekly_target_min`: the weekly target of the six breathing styles, as the breathing page counts it. */
  breathTarget: number | null;
}

const DASH = '—';

/** «7 س 30 د». */
export function sleepWords(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  const parts = [hours > 0 ? `${fmt.num(hours)} س` : '', rest > 0 || hours === 0 ? `${fmt.num(rest)} د` : ''];
  return parts.filter(Boolean).join(' ');
}

/** The ring of the mood: five parts, as many filled as the score. Decoration: the link says the score. */
function MoodRing({ score }: { score: number | null }) {
  const parts = 5;
  const r = 21;
  const c = 26;
  const length = (2 * Math.PI * r) / parts;
  const gap = 3;
  return (
    <svg class="chart ring mood-ring" width="52" height="52" viewBox="0 0 52 52" aria-hidden="true" focusable="false">
      {Array.from({ length: parts }, (_, i) => (
        <circle
          key={i}
          class={score !== null && i < score ? 'ring-arc ring-arc-on' : 'ring-track'}
          cx={c}
          cy={c}
          r={r}
          fill="none"
          stroke-width="4.5"
          stroke-dasharray={`${length - gap} ${2 * Math.PI * r}`}
          transform={`rotate(${-90 + (i * 360) / parts} ${c} ${c})`}
        />
      ))}
    </svg>
  );
}

interface KpiProps {
  /** The visible name («المهام»), and the start of the link's name. */
  label: string;
  href: string;
  icon: IconShape;
  /** The ring, or nothing (the tile draws an empty track). */
  ring: ComponentChildren;
  /** The big number («3 من 6»). */
  figure: string;
  /** The unit beside the figure («د»). */
  unit?: string;
  sub: string;
  /** Words for the ear only, read after what the tile shows («بالدقائق هذا الأسبوع»). */
  tail?: string;
  wide?: boolean;
}

/** One tile: a link named with what it shows, in the order it shows it («المهام: 0 من 2، 2 متبقية · 1 متأخرة»), so the
 *  name a voice user speaks is the one on the screen (the visible words are separated by spaces, which is how a check
 *  of the name against the screen reads them). Words for the ear only come last. */
function Kpi({ label, href, icon, ring, figure, unit, sub, tail, wide = false }: KpiProps) {
  const shown = unit ? `${figure} ${unit}` : figure;
  const name = [`${label}: ${shown}`, sub, tail].filter(Boolean).join('، ');
  return (
    <li class={wide ? 'kpi kpi-wide' : 'kpi'}>
      <a class="kpi-in" href={href} aria-label={name}>
        <span class="kpi-ring">
          {ring ?? (
            <svg class="chart ring" width="52" height="52" viewBox="0 0 52 52" aria-hidden="true" focusable="false">
              <circle class="ring-track" cx="26" cy="26" r="21" fill="none" stroke-width="4.5" />
            </svg>
          )}
          <span class="kpi-icon">
            <Icon icon={icon} size={20} />
          </span>
        </span>
        <span class="kpi-text">
          <span class="kpi-label">{label}</span>{' '}
          {/* the unit in the same text as the number: a one-letter text of its own («د») is read as an icon by the check
              of the name against the screen, which then finds the screen and the name apart */}
          <span class="kpi-figure">
            <bdi>{shown}</bdi>
          </span>{' '}
          <span class="kpi-sub" title={sub}>
            {sub}
          </span>
        </span>
      </a>
    </li>
  );
}

/** «3 من 6» with the part after «من» kept apart, so a phone can hide it and show the unit instead. */
const ofWords = (value: number, total: number | null): string => (total === null ? fmt.num(value) : `${fmt.num(value)} من ${fmt.num(total)}`);

/** The strip at the head of the board (the first core card, the prototype): five indicators, each a link to its page
 *  with a ring and one number. A read that fails leaves a dash on its tile, never a number it does not have. Health
 *  waits for Apple Health in a later plan: the tasks hold its place (§8). */
export function IndicatorStrip(props: IndicatorStripProps) {
  const { day, weekStart, tasks, tasksLoading = false, done, due, habitsRead, others, habitsWeek, focus, focusYesterday, breathTarget } = props;
  const titleId = useId();
  const mindful = useMindfulWeek(day, weekStart);
  const mood = useMoodToday(day);
  const minutes = mindful.data;
  const score = mood.data;

  const tasksFigure = tasks === undefined ? DASH : `${fmt.num(tasks.done)} من ${fmt.num(tasks.total)}`;
  const tasksSub =
    tasks === undefined ? (tasksLoading ? 'مهام اليوم' : 'تعذّرت قراءة المهام') : tasks.total === 0 ? 'لا مهام لليوم' : `${fmt.num(tasks.left)} متبقية · ${fmt.num(tasks.late)} متأخرة`;

  const habitsFigure = !habitsRead ? DASH : due > 0 ? `${fmt.num(done)} من ${fmt.num(due)}` : fmt.num(0);
  const habitsSub = !habitsRead
    ? `7 أيام: ${DASH}`
    : due === 0 && others > 0
      ? 'عادات اليوم كلها امتناع'
      : due === 0
        ? 'لا عادات اليوم'
        : `7 أيام: ${habitsWeek === undefined || habitsWeek === null ? DASH : fmt.pct(habitsWeek)}`;

  const focusFigure = focus === undefined ? DASH : focus.target ? ofWords(Math.round(focus.minutes), focus.target) : fmt.num(Math.round(focus.minutes));
  const focusSub = focusYesterday === null ? 'دقائق اليوم' : `درجة أمس ${fmt.num(focusYesterday)}`;

  const breath = minutes === undefined ? undefined : Math.round(minutes.breath);
  const breathFigure = breath === undefined ? DASH : ofWords(breath, breathTarget);
  const meditationSub = minutes === undefined ? 'هذا الأسبوع' : `تأمل ${fmt.num(Math.round(minutes.meditation))} د`;
  return (
    <section class="card home-strip" aria-labelledby={titleId}>
      <h2 id={titleId} class="visually-hidden">
        المؤشرات
      </h2>
      <ul class="kpis" aria-label="المؤشرات">
        <Kpi
          label="المهام"
          href="/tasks"
          icon={check}
          ring={tasks && tasks.total > 0 ? <Ring value={tasks.done / tasks.total} label="مهام اليوم" size={52} figure={false} /> : null}
          figure={tasksFigure}
          sub={tasksSub}
        />
        <Kpi
          label="العادات"
          href="/habits"
          icon={repeat}
          ring={due > 0 ? <Ring value={done / due} label="إنجاز اليوم" size={52} figure={false} /> : null}
          figure={habitsFigure}
          sub={habitsSub}
        />
        <Kpi
          label="التركيز"
          href="/focus"
          icon={timer}
          ring={focus && focus.target ? <Ring value={focus.minutes / focus.target} label="تركيز اليوم" size={52} figure={false} /> : null}
          figure={focusFigure}
          unit="د"
          sub={focusSub}
        />
        <Kpi
          label="المزاج"
          href="/review?tab=mood"
          icon={smile}
          ring={<MoodRing score={typeof score === 'number' ? score : null} />}
          figure={typeof score === 'number' ? `${fmt.num(score)} من 5` : DASH}
          sub={score === null ? 'لم يُسجَّل اليوم' : score === undefined ? 'مزاج اليوم' : 'سُجّل اليوم'}
        />
        <Kpi
          wide
          label="التنفّس والتأمل"
          href="/breath"
          icon={wind}
          ring={breath !== undefined && breathTarget ? <Ring value={breath / breathTarget} label="التنفّس هذا الأسبوع" size={52} figure={false} /> : null}
          figure={breathFigure}
          unit="د"
          sub={meditationSub}
          tail={breathTarget === null ? 'بالدقائق هذا الأسبوع' : 'بالدقائق هذا الأسبوع، مقابل هدف التنفّس'}
        />
      </ul>
    </section>
  );
}
