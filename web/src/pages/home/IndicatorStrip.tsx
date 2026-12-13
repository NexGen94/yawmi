import { useId } from 'preact/hooks';

import { Ring } from '../../charts/Ring';
import type { Day, WeekStart } from '../../domain/types';
import { fmt } from '../../lib/format';
import { Badge } from '../../ui/Badge';
import { TodayHero } from './TodayHero';
import { useMindfulWeek, useMoodToday } from './useStripData';

/** What the habits read says about the person's health today. Only the sleep is read so far. */
export interface HealthToday {
  data_quality: 'missing' | 'low' | 'ok';
  sleep_minutes: number | null;
}

export interface IndicatorStripProps {
  day: Day;
  weekStart: WeekStart;
  done: number;
  due: number;
  others: number;
  /** Today's focus minutes against the target; undefined while they are not read. */
  focus: { minutes: number; target: number | null } | undefined;
  /** The weekly target of breathing and meditation, in minutes; null: none set. */
  mindfulTarget: number | null;
  health: HealthToday | undefined;
}

const DASH = '—';

/** «7 س 30 د». */
export function sleepWords(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  const parts = [hours > 0 ? `${fmt.num(hours)} س` : '', rest > 0 || hours === 0 ? `${fmt.num(rest)} د` : ''];
  return parts.filter(Boolean).join(' ');
}

function Tile(props: { name: string; label: string; href: string; ring?: number | null; figure: string; sub: string }) {
  const { name, label, href, ring, figure, sub } = props;
  return (
    <div class="strip-tile" role="group" aria-label={name}>
      <p class="tile-label" aria-hidden="true">
        {label}
      </p>
      <a class="tile-body tile-link" href={href}>
        {ring !== undefined && ring !== null && <Ring value={ring} label={name} size={44} figure={false} />}
        <span class="tile-figures">
          <span class="tile-figure">{figure}</span>
          <span class="tile-sub">{sub}</span>
        </span>
      </a>
    </div>
  );
}

/** The strip at the head of the board (the first core card): five indicators in a row, from the start:
 *  habits, focus, breathing and meditation, mood, health. Each tile that cannot be read says a dash, not a
 *  number it does not have. Health is a place kept for what the app will read later, so it says «قريباً». */
export function IndicatorStrip({ day, weekStart, done, due, others, focus, mindfulTarget, health }: IndicatorStripProps) {
  const titleId = useId();
  const mindful = useMindfulWeek(day, weekStart);
  const mood = useMoodToday(day);
  const sleep = health && health.data_quality !== 'missing' && health.sleep_minutes !== null ? sleepWords(health.sleep_minutes) : DASH;
  const minutes = mindful.data;
  const score = mood.data;
  return (
    <section class="card home-strip" aria-labelledby={titleId}>
      <h2 id={titleId} class="visually-hidden">
        المؤشرات
      </h2>
      <div class="strip-tiles">
        <TodayHero done={done} due={due} others={others} />
        <Tile
          name="التركيز"
          label="التركيز"
          href="/focus"
          ring={focus && focus.target ? focus.minutes / focus.target : null}
          figure={focus ? `${fmt.num(Math.round(focus.minutes))} د` : DASH}
          sub={focus && focus.target ? `من ${fmt.num(focus.target)} د` : 'دقائق اليوم'}
        />
        <Tile
          name="التنفس والتأمل"
          label="التنفس والتأمل"
          href="/breath"
          ring={minutes !== undefined && mindfulTarget ? minutes / mindfulTarget : null}
          figure={minutes === undefined ? DASH : `${fmt.num(minutes)} د`}
          sub={mindfulTarget ? `من ${fmt.num(mindfulTarget)} د هذا الأسبوع` : 'هذا الأسبوع'}
        />
        <Tile
          name="المزاج"
          label="المزاج"
          href="/review"
          figure={score === undefined || score === null ? DASH : `${fmt.num(score)} من 5`}
          sub={score === null ? 'لم يُسجَّل اليوم' : 'مزاج اليوم'}
        />
        <div class="strip-tile strip-health" role="group" aria-label="الصحة">
          <p class="tile-label">
            <span aria-hidden="true">الصحة</span> <Badge>قريباً</Badge>
          </p>
          <dl class="health-slots">
            <div>
              <dt>النوم</dt>
              <dd>{sleep}</dd>
            </div>
            <div>
              <dt>نبض الراحة</dt>
              <dd>{DASH}</dd>
            </div>
            <div>
              <dt>الخطوات</dt>
              <dd>{DASH}</dd>
            </div>
          </dl>
        </div>
      </div>
    </section>
  );
}
