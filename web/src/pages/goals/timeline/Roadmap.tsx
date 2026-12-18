// «الخارطة» of the goals page (V2-P6, D-158 item 5): the goals on one time axis, grouped by category, on a scale the
// person picks and keeps in ?scale=. The panel (Board.tsx) draws them; under it are the key, a note of what has no
// place on the axis, and a table of the same data for a screen reader.

import './roadmap.css';
import { useLocation } from 'preact-iso';
import { useMemo, useRef } from 'preact/hooks';

import type { Day } from '../../../domain/types';
import { buildRoadmap, parseScale, type Scale, SCALES } from '../../../goals/timeline';
import type { GoalsOut } from '../../../goals/types';
import { Segmented } from '../../../ui/Segmented';
import { Board } from './Board';
import { usePlotRoom } from './scroll';
import { RoadmapKey } from './parts';
import { RoadmapTable } from './RoadmapTable';
import { hiddenNote } from './words';

export interface RoadmapProps {
  goals: GoalsOut;
  today: Day;
}

export function Roadmap({ goals, today }: RoadmapProps) {
  const location = useLocation();
  const scale = parseScale(location.query?.scale);
  const panel = useRef<HTMLElement>(null);
  const side = useRef<HTMLDivElement>(null);
  // The plot at the scale's own width, stretched to the panel when the panel is wider.
  const base = useMemo(() => buildRoadmap(goals, today, scale), [goals, today, scale]);
  const drawn = base.rows.length > 0;
  const room = usePlotRoom(panel, side, drawn);
  const map = useMemo(() => (room > base.width ? buildRoadmap(goals, today, scale, room) : base), [base, goals, today, scale, room]);
  const notes = hiddenNote(map.undated, map.hiddenMilestones);
  // The view is written again, and «الجارية» (`active=1`) kept: a change of scale never drops the filter.
  const choose = (next: Scale): void =>
    location.route(`/goals?view=timeline&scale=${next}${location.query?.active === '1' ? '&active=1' : ''}`, true);

  return (
    <div class="rm">
      <div class="rm-controls">
        <Segmented label="المقياس" tabEach options={SCALES} value={scale} onChange={choose} />
      </div>
      {drawn ? <Board map={map} today={today} scale={scale} panel={panel} side={side} /> : <p class="rm-empty">لا أهداف لها موعد تظهر به على الخارطة بعد.</p>}
      {drawn && <RoadmapKey />}
      {notes.length > 0 && (
        <p class="rm-note">
          {notes.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </p>
      )}
      <RoadmapTable map={map} today={today} />
    </div>
  );
}
