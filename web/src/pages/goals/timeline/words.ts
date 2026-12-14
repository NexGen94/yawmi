// The sentences of «الخارطة»: what a bar says to a screen reader, what its row of the table holds, and the note under
// the board. Kept apart from the drawing so the board and the table say the same thing.

import { fmt } from '../../../lib/format';
import { ratioPct } from '../../../charts/scale';
import type { DotState, GoalRow, Roadmap, RoadmapDot, RoadmapGoal, RoadmapRow } from '../../../goals/timeline';

export const STATE_WORDS: Record<DotState, string> = { done: 'منجزة', open: 'مفتوحة', late: 'متأخرة' };

export const ENDS_EARLY = 'ينتهي قبل بداية الخطة';

/** «بلا محطات»، «محطة واحدة»، «محطتان»، «5 محطات». */
export function milestonesText(n: number): string {
  if (n === 0) return 'بلا محطات';
  return n === 1 ? 'محطة واحدة' : fmt.count(n, 'milestone');
}

/** The days a bar spans, as words. */
export function spanText(row: GoalRow): string {
  return row.inverted ? `${ENDS_EARLY}، موعده ${fmt.day(row.target)}` : `من ${fmt.day(row.start)} إلى ${fmt.day(row.target)}`;
}

/** The progress of a goal, or nothing when it has none to measure. */
export function progressText(progress: number | null): string | null {
  return progress === null ? null : `${fmt.ltr(ratioPct(progress))} منجز`;
}

/** What a bar is called: its goal, its category, its days, its progress and its milestones. */
export function barName(row: GoalRow, category: string): string {
  return [row.title, `الفئة: ${category}`, spanText(row), progressText(row.progress), milestonesText(row.milestones.length)].filter((part) => part !== null).join('، ');
}

/** The milestones of a row as one line: «فحص (مفتوحة، الخميس، 12 نوفمبر 2026)؛ ...». */
export function milestonesLine(row: GoalRow): string {
  if (row.milestones.length === 0) return 'بلا محطات';
  return row.milestones.map((m) => `${m.title} (${STATE_WORDS[m.state]}، ${fmt.day(m.due)})`).join('؛ ');
}

/** The note under the board: the goals with no day, by name, and how many milestones are not on it. */
export function hiddenNote(undated: readonly RoadmapGoal[], hiddenMilestones: number): string[] {
  const out: string[] = [];
  if (undated.length > 0) out.push(`بلا موعد فلا يظهر على الخارطة: ${undated.map((g) => g.title).join('، ')}.`);
  if (hiddenMilestones > 0) out.push(`${notShown(hiddenMilestones)} على الخارطة: بلا موعد، أو هدفها لا يظهر عليها.`);
  return out;
}

/** «محطة واحدة لا تظهر»، «محطتان لا تظهران»، «5 محطات لا تظهر». */
function notShown(n: number): string {
  if (n === 1) return 'محطة واحدة لا تظهر';
  if (n === 2) return 'محطتان لا تظهران';
  return `${fmt.count(n, 'milestone')} لا تظهر`;
}

/** The category each goal row sits under: the label of the last band above it. */
export function categoriesOf(rows: readonly RoadmapRow[]): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  let current = '';
  for (const row of rows) {
    if (row.kind === 'group') current = row.label;
    else out.set(row.id, current);
  }
  return out;
}

/** «بلا دورات»، «دورة واحدة»، «دورتان»، «21 دورة». */
export function cyclesText(n: number): string {
  if (n === 0) return 'بلا دورات';
  return n === 1 ? 'دورة واحدة' : fmt.count(n, 'cycle');
}

/** «بلا محطات»، or how many of all the milestones are done. */
function doneText(done: number, total: number): string {
  return total === 0 ? 'بلا محطات' : `${fmt.num(done)} من ${fmt.num(total)} محطة منجزة`;
}

/** The board's name: the cycles drawn on it, the milestones done of all, today, and that it scrolls. */
export function boardName(map: Roadmap, today: string): string {
  return `الخارطة: ${cyclesText(map.cycles.length)}، ${doneText(map.doneMilestones, map.totalMilestones)}، اليوم ${fmt.day(today)}. تتمرّر أفقياً`;
}

/** A point's title: the milestone, its goal by the title given, its state and its day. */
export function pointTitle(dot: RoadmapDot, goal: string): string {
  return [dot.title, goal, STATE_WORDS[dot.state], fmt.day(dot.due)].join(' · ');
}
