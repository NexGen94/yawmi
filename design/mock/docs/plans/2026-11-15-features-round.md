# Features round on the «بلّور الليل» mock — implementation plan

> **Spec:** `C:/Users/Lenovo/OneDrive - INSIGHTO/سطح المكتب/مشروع الخطة و الرويئة/docs/superpowers/specs/2026-11-15-yawmi-features-round-prompt.md` (§3 rulings R1–R16, §4 the governing prompt with requirements N1–N6, G1–G5 and the "never" list).
> **Goal:** add six features and close five gaps in the interactive mock at `design/mock/app`, verified, then rebuild `dist/mock.html`.
> **Tech:** React 19 + TypeScript + Tailwind 4 single-file Vite build; shared code in `src/ui`, `src/shell`, `src/data`, `src/tokens.css`; pages in `src/pages/<group>/`; contract `design/mock/docs/04-contract.md`.

## Global Constraints

- Work only under `design/mock/`. Never edit `web/`, `api/`, `openapi/`, `contracts/`. No push.
- Read first: `design/mock/docs/04-contract.md`, `04-system.md`, the approved board `design/mock/docs/03-directions/d.html`, and the research file(s) named in the task. Research files are the source of every value, label and order; do not invent a value the research states.
- All user-visible text is Arabic, with no second-person or gendered address (no ـك to the reader, no imperatives except the feature name «اسأل»), no prayer-anchored phrases, no therapeutic or medical promise («قد يساعد على…» only where the research file supports it), fake data only.
- No colour outside `src/tokens.css`. Glass only on the floating navigation/control layer (tab bar, round buttons, side panel, sheets, save docks), never on content cards. Exactly one prominent primary action per screen. No component duplicating one in `src/ui`.
- Every new page or state works at 390, 768 and 1440, dark and light, with the five page states (normal, empty, loading, error, offline), by keyboard, and under reduced motion. Touch targets ≥ 44px at 390. No text under 12px. Text contrast ≥ 4.5:1 on its real surface.
- Western digits. Outcome codes render with the code style so O7 never reads as 07. Counted nouns go through the shared `countWord` helper.
- Verification before reporting (run from `C:/dev/yawmi`): `cd design/mock/app && npx tsc -b && npm run build`; `node design/mock/tools/mockcheck.mjs --all` all passing; `node design/mock/tools/mocksweep.mjs --routes <the task's routes> --full` with 0 failures; look at the task's screens at 390 and 1440 in dark and light.
- Commit each task on branch `task/29-redesign-mock` with a Conventional Commits message in English (`feat(mock): …`). Do not commit `dist-*`, `shots/` or `node_modules`.

### Task 1: Shared foundation — data model, link store, navigation, domain names

**Model:** opus. **Research:** `docs/research/habits-tasks-goals.md` (data delta and the static-read defect), `docs/research/meditation.md` (§ navigation and session kind), `docs/research/feature-coverage.md` (A8 domain names).

**Files:** `src/data/mock.ts`, `src/data/store.ts`, new `src/data/tasks.ts`, new `src/data/links.ts`, `src/shell/*` (nav keys, section switch, session bar), `src/router/*` if needed, new placeholder routes `src/pages/tasks/routes.tsx` and meditation routes inside `src/pages/sessions/routes.tsx`, `docs/04-contract.md`.

- [ ] Add `Task { id, title, due?: ISO date, estimateMin?, goalRef?, note?, done, doneAt?, createdIso, pending? }` and a task store in `src/data/tasks.ts` with actions add, edit, toggle done, move date, bulk move overdue to today, delete with undo, and selectors today / upcoming / no date / done / overdue / by goal. Seed it with fake tasks covering every section, some linked to goals and some free, at least two overdue. Migrate the six existing goal tasks into it (one source; the goal page reads the store).
- [ ] Add `src/data/links.ts`: habit↔goal link store (one goal per habit), pinned goals, `habitsOfGoal(ref)`, `tasksOfGoal(ref)`, link / unlink / change. Fix the defect: the goal page and QuickLog read live habits (created habits included), not the static `HABITS` array. A habit created from a goal appears under that goal immediately.
- [ ] Add `HabitEntry { habit, iso, state, value?, note?, at? }` history for the last 60 days for every habit (consistent with the existing week strings, streaks and percentages), `Habit.cue?`, and actions to add or edit an entry for a past day (last 7 days only) and to attach a note.
- [ ] Add `activeGoals()` selector: not done or stopped, in a started outcome, and (pinned, or has a linked habit, or has a milestone or dated task due within 14 days); ordered pinned first then nearest due.
- [ ] Session kind becomes `'focus' | 'breath' | 'meditate'` in the store and `SessionBar` (icon: the new seated-figure icon, link `meditate/session`). Add a shared `addMinutes(habitCode, n)` action generalising the existing step action.
- [ ] Navigation: «التقدّم» section switch gets «المهام» between «العادات» and «الأهداف» (route `tasks`, shortcut G T at 768/1440); «الجلسات» switch gets «التأمل» as the third segment (routes `meditate`, `meditate/session` immersive). Register placeholder pages for the three routes so navigation, the tab bar active state, the 768 rail and the 1440 panel work end to end. Verify the four-segment switch at 390 and at 320 wide (no clipping, targets ≥ 44px).
- [ ] Domain names (G1): the four domains are «المهني», «الصحي», «النفسي», «العلمي» everywhere they appear (home, goals tree, review, mission, gallery); map the twelve outcomes onto them sensibly and keep every count consistent.
- [ ] Add the seated-figure icon and any icons the later tasks need to the shared icon set (`tasks`, `link`, `unlink`, `pin`, `bell`, `note`, `info`), each a 24px line icon in the existing style.
- [ ] Update `docs/04-contract.md` (new stores, types, actions, selectors, routes, icons) so later tasks can build from it.

**Acceptance:** `tsc -b` clean; `mockcheck --all` passes including the three new routes; the goal page shows a habit created from that goal; no page lost data (home, habits, goals, review counts still agree); switch works at 320.

### Task 2: Breathing — four fixed methods (N5)

**Model:** sonnet. **Research:** `docs/research/breathing.md` (the four methods table, the Arabic copy for each, "what fixed pace means for the UI", cautions).

**Files:** `src/pages/sessions/BreathPage.tsx`, `BreathSession.tsx`, `mock-extra.ts`, `session-store.ts`, `parts.tsx`, `sessions.css`; `src/data/mock.ts` breathing data.

- [ ] Replace the six styles with exactly four, in this order, using the names, when-to-use line, two-line explanation, pace line and safety line from the research file: 4-0-6-0 (6 breaths/min), 4-0-8-0 (5/min), 4-4-4-4 (3.75/min), 4-7-8-0 (about 3.2/min).
- [ ] Each method's session length is fixed at five minutes rounded to whole cycles (30, 25, 19 and 16 cycles) so a session never ends mid-phase; show the resulting duration and cycle count.
- [ ] Remove the rate chips, the 1–10 minute control, and any ratio or custom-pattern control. Keep: choosing a method, one primary «بدء», stop always visible during the session, the sound on/off toggle (off by default), the after-session check-in, the week ring, the exhale and hold tests (R5).
- [ ] The orb follows the four phases with their real seconds, including the hold phases (the orb rests, a phase word and a seconds counter show); under reduced motion the orb is still and the phase word and counter remain.
- [ ] Methods 3 and 4 carry the breath-hold caution line from the research on their card and before starting (R3). The full safety sentence stays under the start button. No sleep, anxiety or treatment promise in any name or line.
- [ ] Each method card shows: name, «متى يُستعمل», the pace line, breaths per minute, and an evidence note in plain words taken from the research (قوي / متوسط / ضعيف) — honest, short.

**Acceptance:** exactly four methods; no pace, length or ratio control anywhere; a session of each method ends on a cycle boundary; routes `breath`, `breath/session` and their demo sub-states pass the sweep; reduced motion verified.

### Task 3: Meditation page (N6)

**Model:** opus. **Research:** `docs/research/meditation.md` (page structure, the six explainer steps and their inline SVG in §4.3, copy, durations, habit link, shell and home effects, R12–R14 in the spec).

**Files:** new `src/pages/sessions/MeditatePage.tsx`, `MeditateSession.tsx`, `MeditateGuide.tsx`, additions to `routes.tsx`, `sessions.css`, `session-store.ts`; `src/pages/home/*` for the chip.

- [ ] Idle screen `meditate`: large rounded numeral of the chosen minutes (no orb, no ring), duration chips 5 · 10 · 15 · 20 with 10 selected, «مدة أخرى» slider 1–30, interval bell choice (بلا / عند المنتصف / كل 5 دقائق), the line linking to the meditation habit, one primary «بدء التأمل 10 دقائق» reflecting the chosen length, a short safety line, and the week card (minutes, sessions, streak with the pill bars).
- [ ] «كيف أتأمل؟» button (info icon and text) in the page header opens a sheet at 390 and a dialog at 768+ with the six illustrated steps using the SVG from the research, the «أخطاء شائعة» card, the safety line and a collapsed sources list. Focus moves in and returns to the button.
- [ ] Running session `meditate/session` (immersive): a ten-second settling phase with the posture line, then the remaining time as a huge numeral with elapsed time below, a thin line filling right to left with bell tick marks, one ripple ring only when a bell rings, the fixed cue line, an end button. No orb, no inhale/exhale words, no pause. A short real bell tone generated with Web Audio at start, at intervals and at the end, with a mute toggle; started from the user's click.
- [ ] After the session: one question «كيف كان الذهن في هذه الجلسة؟» with the three answers from the research; the third shows the calm safety note. Then the minutes are added to the meditation habit through `addMinutes` (ticks it at the target with an undo toast); ending early adds only elapsed whole minutes, under one minute logs nothing.
- [ ] Demo entries for the sweep: `meditate?demo=fresh` (habit due so the auto-tick is visible), `meditate/session?demo=run`, `?demo=settle`, `?demo=checkin`. Register them in the index.
- [ ] Home: the meditation habit row gets a start link to `meditate`; the running-session bar shows a meditation session with the seated-figure icon. The home next-step button is unchanged.
- [ ] Meditation must look different from breathing at a glance (compare the two idle screens side by side at 390).

**Acceptance:** all meditation routes and demo states pass the sweep at three sizes and two themes; the explainer opens by keyboard and returns focus; finishing a ten-minute demo session ticks the habit; the bell can be muted; reduced motion verified.

### Task 4: Tasks page (N3)

**Model:** opus. **Research:** `docs/research/habits-tasks-goals.md` (section (c): scopes, quick add, row, sheet fields, overdue, home effect, what is left out).

**Files:** `src/pages/tasks/*` (TasksPage, TaskRow, TaskForm, routes, css), `src/pages/home/*` for the «مهام اليوم» card and late list.

- [ ] Route `tasks` under «التقدّم». Header with counts; scope switch اليوم · القادمة · بلا موعد · المنجزة (in the URL as `?scope=`); a «تجميع بالهدف» toggle.
- [ ] Overdue tasks in their own section at the top of «اليوم» with «نقل الكل إلى اليوم».
- [ ] Quick add: an inline field with date chips (اليوم، غداً، هذا الأسبوع، بلا موعد); Enter adds; the new task appears in its section with a toast and undo.
- [ ] `TaskRow`: round check (shared check mark), title, due date in words, estimate, the linked goal as a chip that opens the goal, note indicator; tap opens the form. Done tasks move to «المنجزة» with undo.
- [ ] Create/edit form: sheet at 390, dialog at 768+; fields title, date, estimate (minutes), goal (optional, searchable list of goals), note; delete with undo (R9). One primary «مهمة جديدة» on the page.
- [ ] States: empty per scope with what will appear, loading, error, offline (adding and ticking still work and show «بانتظار الإرسال»).
- [ ] Home: overdue tasks join the existing late list as a third kind; a «مهام اليوم» card appears only when a task is due today (after the active-goals card on 1440, after the late list on 390) and never pushes the six current habit rows off the first 390×844 screen.

**Acceptance:** add, edit, tick, undo, move date, bulk move, delete, link to goal all work; `tasks` and its scope sub-states pass the sweep; the home first screen at 390 still shows six habit rows.

### Task 5: Habit detail enrichment (N2)

**Model:** opus. **Research:** `docs/research/habits-tasks-goals.md` (section (b): the three new cards, the three extended ones, the order at 390 and 1440).

**Files:** `src/pages/habits/HabitDetail.tsx` and new parts, `HabitsList.tsx`, `habits.css`; `src/ui` habit row only if the whole-row tap needs a shared change (then document it).

- [ ] Tapping a habit row anywhere (home, habits list, goal page, quick log excluded) opens its detail: the whole row is the target except its action buttons, by pointer and keyboard, with an accessible name that says it opens the details.
- [ ] «الخطة» card: the target sentence, schedule, cue («بعد…»), reminders, the linked goal with «تغيير» and «فكّ الربط» (link store), start and end dates.
- [ ] «السجل» card: entries newest first with state, value, time and note; add or edit a note; «تسجيل يوم فائت» for the last 7 days through a sheet/dialog (R10).
- [ ] «الأنماط» card: completion rate for 7 days, 30 days and the cycle with a period switch; weekday bars (which days are strongest); counts of skipped, vacation and missed days.
- [ ] Extend the existing cards as the research specifies (period switch, target line on the chart for measurable habits, the counts).
- [ ] 390 layout: under the «اليوم» card, three tabs نظرة · السجل · الخطة. 1440 layout: the log in one column, patterns and plan in the other.
- [ ] Keep one primary action per state as today.

**Acceptance:** from home and from the goal page a row tap opens the right habit; a back-filled day changes the streak and rates consistently; unlinking and relinking a goal reflects on the goal page; habit detail routes pass the sweep.

### Task 6: Under a goal (N4) and the next-step column (G2)

**Model:** opus. **Research:** `docs/research/habits-tasks-goals.md` (section (d): the single card, filter, add flow with three choices, edit toggle).

**Files:** `src/pages/goals/GoalDetail.tsx`, `detail-parts.tsx`, `TableView.tsx`, `TreeView.tsx`, `goals.css`.

- [ ] Replace the two cards with one «تحت هذا الهدف»: filter الكل / عادات / مهام with counts, habits as shared habit rows (loggable from here), tasks as `TaskRow`, a derived steps line that does not overwrite the plan's own number.
- [ ] One «إضافة» button opening three choices: «ربط عادة قائمة» (search, checklist, footer count, a «عادة جديدة» row), «عادة جديدة» (opens the habit editor pre-linked and returns to this goal after saving), «مهمة» (the task form with this goal pre-set).
- [ ] An edit toggle reveals «فكّ الربط» on habits and delete on tasks, each with undo.
- [ ] The goals tree shows each goal's task count beside its habit count.
- [ ] G2: the goals table gets a «الخطوة التالية» column (nearest open milestone or task), included in the column chooser and in the 390 row cards.

**Acceptance:** a habit created from the goal appears under it immediately and in the habits list; linking and unlinking update both pages; goal routes pass the sweep.

### Task 7: Home active goals (N1) and remaining gaps (G3, G4, G5)

**Model:** opus. **Research:** `docs/research/habits-tasks-goals.md` (section (a)), `docs/research/feature-coverage.md` (items B09, B13, feature 20).

**Files:** `src/pages/home/*`, `src/pages/review-ask-settings/settings-sections.tsx`, `src/pages/day/EveningForm.tsx` or closure parts.

- [ ] «أهدافي الجارية» card from `activeGoals()`: 3 rows at 390, 4 at 1440, each with a ring and percentage, goal title, status word, next step; «عرض الكل (n)» to the goals page; a pin toggle reachable from the goal detail. First card of the side column at 1440; at 390 after the current habit group and the late list. The first 390×844 screen still shows six habit rows.
- [ ] G5: the home day summary shows the two AI lines with the «تقدير» label and sources, gated by the shared consent.
- [ ] G4: after closing the day, the «أسئلة أعمق» follow-up appears as in the real app.
- [ ] G3: settings notifications section gets the «إيقاف الإشعارات» control with its confirmation and state.

**Acceptance:** home passes the sweep at three times of day; the fold check at 390 shows six rows; the three gaps are visible and work.

### Task 8: Documentation, full sweep and build

**Model:** sonnet.

**Files:** `docs/04-contract.md`, `docs/02-ia.md` (add N1–N6 to the access inventory and the click table rows for the new tasks), `docs/00-tools-ledger.md`, `docs/06-review.md`.

- [ ] Update the contract and IA for every new route, component and store; add the new journeys (add a task and link it to a goal; start a meditation; open habit details from home) with measured click counts.
- [ ] Append a dated «جولة المزايا» section to the tools ledger: research tools (PubMed/Europe PMC, Mobbin, web search), prompt library (prompts.chat «Product Planner Agent Role»), `prompt-architect`, superpowers subagent-driven-development, and each task's skills.
- [ ] Run `mockcheck --all` and the full `mocksweep` with `--full` on all routes (three sizes, two themes, five states) and record totals; rebuild `dist/mock.html` and record its size.

**Acceptance:** both tools clean on the final build; docs describe what exists.
