// The roadmap as a table, hidden from the eye and read by a screen reader: every goal, the drawn and the undated,
// with its category, its days, its progress and its milestones. Plain text only: a link here would be a keyboard
// stop nobody can see.

import { fmt } from '../../../lib/format';
import type { GoalRow, Roadmap } from '../../../goals/timeline';
import { milestonesLine, progressText, spanText } from './words';

export function RoadmapTable({ map, today }: { map: Roadmap; today: string }) {
  let category = '';
  const drawn: { row: GoalRow; category: string }[] = [];
  for (const row of map.rows) {
    if (row.kind === 'group') category = row.label;
    else drawn.push({ row, category });
  }
  return (
    <div class="visually-hidden">
      <table>
        <caption>الخارطة جدولاً</caption>
        <thead>
          <tr>
            <th scope="col">الهدف</th>
            <th scope="col">الفئة</th>
            <th scope="col">المدة</th>
            <th scope="col">الإنجاز</th>
            <th scope="col">المحطات</th>
          </tr>
        </thead>
        <tbody>
          {drawn.map(({ row, category: label }) => (
            <tr key={row.id}>
              <th scope="row">{row.title}</th>
              <td>{label}</td>
              <td>{spanText(row)}</td>
              <td>{progressText(row.progress) ?? '—'}</td>
              <td>{milestonesLine(row)}</td>
            </tr>
          ))}
          {map.undated.map((goal) => (
            <tr key={goal.id}>
              <th scope="row">{goal.title}</th>
              <td>{goal.track === '' ? 'بلا فئة' : goal.track}</td>
              <td>بلا موعد</td>
              <td>—</td>
              <td>—</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>{`اليوم ${fmt.day(today)}`}</p>
    </div>
  );
}

