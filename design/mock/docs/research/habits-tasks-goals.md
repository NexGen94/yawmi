# Research · habit details, one-time tasks, items under a goal, «أهدافي الجارية» on home

> 2026-11-15 · research only, no code changed · for the mock in `design/mock/app` (React 19, hash router, visual language «بلّور الليل») · read with `04-contract.md`.
> Four owner requests: (a) goals I am working on now, on home · (b) tap a habit, see its details (research the most prominent ones) · (c) a dedicated page for one-time tasks, linkable to a goal · (d) place habits or tasks under each goal and browse them.
> Evidence tags: **[M]** = a Mobbin screenshot I looked at (linked) · **[W]** = a web page I opened · **[S]** = a search snippet only, not opened (treat as unverified). Everything in the «what exists» section is read from the code, with file and line.

---

## 0. What I could and could not verify

- Searched Mobbin **by name** for **Productive, Strides, Griply**: no screens of those apps came back (other apps did). **Way of Life** and **HabitKit** were not searched in Mobbin; I opened their own sites instead. So these five carry [W] or [S], never [M]. **Productive**: nothing verifiable beyond comparison pages that call it «resources and challenges»; I do not list any Productive-specific detail.
- Verified in a screenshot [M]: Streaks, Habitify, Atoms, Fabulous, Structured, TickTick, Todoist (iOS and web), Things 3, Amie, Finch, Joi, Me+, Noom, Duolingo, Asana, plus finance and fitness apps used for chart and goal patterns.
- Opened as web pages [W]: Habitify help (single habit progress), Loop README, HabitKit site, Streaks site, Strides site, Things features, Todoist due-dates help. Way of Life's page is marketing only (diary of triggers, trend charts).
- «Apple Reminders» and «Notion goals» were not opened (Notion: search snippets about relation + rollup only).

---

## 1. What exists today (read from the code)

### 1.1 Habit detail · `pages/habits/HabitDetail.tsx` (route `habits/:code`)

A habit row's title is already a link to this page (`HabitRow linkTitle`; its `::after` makes the whole text column the target). So «tap a habit shows details» **works today**; what is thin is the content. The page, card by card:

| Card | What it shows | Source |
|---|---|---|
| Header | title · group · schedule · outcome code + name (`<Code>O3</Code> …`); action «تعديل» | `HabitDetail.tsx:69-77` |
| اليوم (`TodayCard`) | ring (today's figure), state line, identity sentence (`h.identity`) or challenge line, **the one primary «تأشير اليوم»**, «+n», «تخطي اليوم», «إجازة», undo, archived/pending/vacation states | `:152-215` |
| المؤشر (`IndicatorCard` + dialog `?ind=open`) | a customisable measure: completion / total / avg 7d / avg 30d / strength, period, target, display | `Indicator.tsx`, `hb-store.ts:9-12` |
| درجة القوة | strength dial 0-100 with a sentence that separates it from the indicator; **current streak, best streak, adherence in the cycle** | `:218-230` |
| الأيام | week strip or **month calendar** for this one habit (tap a day: a sentence), weekly habits: result per week | `:244-291` |
| آخر 8 فترات / الأسابيع | `PillBars` of completion **%** per period (not the logged values) | `:294-308` |
| إجمالي التكرارات | total since start, streak, «today/this week» figure, adherence, challenge (n of N), duration/end date | `:311-337` |
| المرسى والتذكيرات | the habit's **group** (بعد الاستيقاظ / خلال اليوم / قبل النوم) and its reminders (max 3), «إضافة تذكير» | `:340-361` |

**Layouts:** 1440 = two columns (`today + days + periods` | `indicator, strength, totals, anchor`); 768 = today then a 2-col grid; 390 = one column in the order `today, indicator, strength, days, totals, periods, anchor`.

**What the detail does NOT have:** the habit's **goal** (only the outcome code in the header meta; `HabitDetail` never reads `goalRef`) · any **note** · a **log of entries** (no list of past days with value, no edit of a past day, no back-filling) · **weekday pattern** · completion **rate for 7 / 30 days** (only «الالتزام في الدورة») · **counts of skipped / vacation / missed days** · chart of **values** (average minutes, a target line) or a period switch · the **target as a sentence** («30 دقيقة يومياً») in one place · a free-text **cue** («بعد…»).

### 1.2 How habits link to goals and outcomes

- `Habit.goalRef?: string` (ONE goal) and `Habit.outcome?: string` (an outcome code) in `data/mock.ts:59-86`. 14 of the 16 habits have both; `visualize` (O11) and `no-soda` (O1) have **an outcome only**.
- `Goal.habits: string[]` is built **once** from the static `HABITS` array (`mock.ts:316`). `habitsOfGoal(g)` and `habitsOfOutcome(code)` filter the static `HABITS` (`goals/model.ts:72-73`).
- Creating or changing the link: only the habit editor, source «من هدف» (`HabitEditor.tsx`, `GoalPicker`, one draft per outcome from `GOAL_CHOICES`), reachable from the goal page as `habits/new?source=goal&goal=<ref>`. **No way to link an existing habit to a goal, change its goal, or unlink.**
- **Data-flow defect to fix inside this work:** a habit created or edited in the editor lives in `pages/habits/hb-store.ts` (`created`, `edits`), but the goal page reads the static `HABITS`. So a habit created «من هذا الهدف» **never appears in that goal's «العادات المرتبطة»**, and `LinkedHabitsCard` ticks with `actions.tickHabit(h.code)` without passing the habit (a created habit would not tick). The same static read is in `shell/QuickLog.tsx`.

### 1.3 Tasks today

- `Task { id, title, done, dueLabel? }` (`mock.ts:282`). `dueLabel` is a display string («اليوم»، «غداً»، «20 نوفمبر»): **it cannot be sorted, grouped or judged overdue**.
- Tasks exist **only under a goal**: 3 on `g-o4-1` (in `mock.ts`), 2 on `g-o6-1` and 1 on `g-o3-1` (`goals/mock-extra.ts` `EXTRA_TASKS`), kept in the goals store (`tasks: Record<goalRef, Task[]>`, `goals/model.ts:119`). Three places hold them.
- UI: `TasksCard` in the goal detail (list with `CheckMark`, an inline «مهمة جديدة» field, «إضافة مهمة»; the tick works offline with «بانتظار الإرسال»; adding needs a connection). `IndicatorCard` can use tasks as its source; `TableView` has a «المهام المنجزة» column.
- **No page, no route, no nav item, no home surface, no quick-log entry, no task without a goal, no due date field, no estimate, no note, no edit, no delete.** Actions: `goalActions.toggleTask`, `addTask(goal, title)` only.

### 1.4 Goal detail · `pages/goals/GoalDetail.tsx`

Order (phone): hero (ring of `current/target`, status, editable status) → pace → **المحطات** (editable) → أهداف المخرج (outcome only) → **العادات المرتبطة** → **المهام** → المؤشر → سجل التعديلات. The header's one primary is «عادة من هذا الهدف» (+ «بدء تركيز»). Habits and tasks are two separate cards; there is no filter, no «link existing», no per-item unlink.

### 1.5 Home · `pages/home/HomePage.tsx`

- **390:** `RingTrio dense` card → next step (one primary) → *(morning: late list)* → **current habit group** (6 rows in the day; `HabitRow dense shortTitle`) → weekly review card → late list → other two groups → entries → mission → domains → favourites → summary. `04-contract.md §10`: the first screen at 390×844 holds **six rows**, measured with `tools/review/fold.mjs`. That is the constraint for (a).
- **1440:** left: hero (rings + next step) + «عادات اليوم» in two columns; right: درجة التركيز, week bar, المتأخر, review, entries, mission, domains, favourites, summary.
- Goals appear on home only as the **domains card** (counts per domain) and the **late list** (`LATE_ITEMS`: 2 milestones + 1 habit). Nothing shows «the goals I am working on».

### 1.6 Navigation · `shell/Shell.tsx`, `router/router.tsx`

Phone tab bar: الرئيسية، اليوم، **التقدّم**، الجلسات (4 tabs + the round button). Inside «التقدّم» a link `Segmented` (`SectionSwitch`): **العادات · الأهداف · المراجعة**. 768 rail and 1440 side panel: groups يومي / الجلسات / التقدّم (3 items). `Segmented` is specified for 2–5 options. Shortcuts `G H/D/A/O` are taken (`Shell.tsx:252`).

---

## 2. Research

### 2.1 Habit detail in the leading trackers

**Method.** Counted a detail across the apps I could see (≈16): Streaks, Habitify, Loop, HabitKit, Way of Life, TickTick, Strides, Atoms, Fabulous, Finch, Joi, Me+, Liven, Deepstash, Duolingo, Noom, Speak, Strava. «Common» = ●●● (most of them) · ●● (several) · ● (one or two). «Useful» is my judgement for a personal, Arabic, long-horizon (2026-2031) tracker with a strength score already in place.

| # | Detail | Seen in | Common | Useful | Yawmi now | Decision |
|---|---|---|---|---|---|---|
| 1 | **Current streak** | all of them; [Joi][mb-joi-best], [Liven][mb-liven], [Deepstash][mb-deepstash], [Duolingo][mb-duo], [Noom][mb-noom-streak] | ●●● | high | yes (strength card, totals) | keep |
| 2 | **Calendar / history grid** | [Habitify][mb-habitify-cal], [Liven][mb-liven], [Deepstash][mb-deepstash], [Duolingo][mb-duo]; HabitKit's whole identity is a year grid [W] | ●●● | high | month calendar yes; no long view | add a 12-week heatmap on tablet/desk (the `Heatmap` + `habitHistory()` exist) |
| 3 | **Best / longest streak** | [Deepstash][mb-deepstash], [Joi][mb-joi-best], [Me+][mb-me-stats], [Streaks][mb-streaks-all]; Habitify highlights the longest [S] | ●●● | high | yes | keep |
| 4 | **Total completions** | [Streaks «11 COMPLETIONS»][mb-streaks-all], [Joi «Total check-ins»][mb-joi-sheet], [Me+ «Completed»][mb-me-stats], HabitKit [W] | ●●● | medium | yes («إجمالي التكرارات») | keep |
| 5 | **Completion rate over a period** (all-time, month, 7/30 days) | [Streaks «100% ALL TIME / OCTOBER»][mb-streaks-month], [Me+ «Rate»][mb-me-stats], [Oura «Activity goal completion»][mb-oura], Habitify monthly summary [W], HabitKit month-by-month [W] | ●●● | high | partial: only «الالتزام في الدورة» | **add** a period switch 7 أيام / 30 يوماً / الدورة with the change from the previous period |
| 6 | **Chart of value over time with a period switch and a goal line** | [Habitify daily average + D/W/M][mb-habitify-chart] (and the red dashed goal line [W]), [Garmin 1d/7d/4w/1y][mb-garmin], [WHOOP W/M/6M with «▲ vs prior»][mb-whoop], Strides progress charts [W] | ●●● | high for count/duration habits | partial: last 8 periods as % only | **extend** `PeriodsCard`: switch أيام/أسابيع/أشهر, average value, target line |
| 7 | **Target + unit + schedule as one readable block** | [Habitify edit: Repeat · Goal · Time of day · Reminders · Start date][mb-habitify-edit], HabitKit goal chips [W], [Fabulous: Alarm · Duration][mb-fabulous-routine] | ●●● | high | scattered (header meta, ring caption, editor) | **add** the «الخطة» card |
| 8 | **Reminders** | Habitify, Loop, Finch, Streaks [W/M] | ●●● | medium | yes | keep (moves into «الخطة») |
| 9 | **Note per entry (day)** | [Habitify «Notes» tab][mb-habitify-notes], Streaks «a daily note for any task» [W], Way of Life diary of triggers [W], [Flo notes][mb-flo-entries] | ●● | high (reflection; Yawmi is a journal app) | no | **add** |
| 10 | **Entries log with edit and back-fill** | Habitify «Log Progress» for any date [W], Strides back-log [W], [Flo: each entry has edit and delete][mb-flo-entries] | ●● | high (forgetting to tick is the commonest failure) | no (today only) | **add** |
| 11 | **Skip / vacation / freeze, and their counts** | Loop skips (v2.1) [S], [Duolingo «Freezes used»][mb-duo], [Noom «Streak Freeze»][mb-noom-streak], Habitify summary «Completed · Failed · Skipped» [W] | ●● | medium | actions yes, counts no | **add counts** (متخطاة · إجازة · فائتة) |
| 12 | **Pattern by weekday** | [Streaks «COMPLETIONS» S M T W T F S][mb-streaks-all] | ● | medium-high (shows which days fail) | no | **add** (7 bars, with a spoken «أقوى يوم / أضعف يوم») |
| 13 | **Pattern by time of day** | [Streaks (6AM–6PM curve)][mb-streaks-all], Habitify time blocks [S] | ●● | medium | no; needs a time per entry (only today's `at` exists) | **defer**; capture an optional time in the entry sheet now |
| 14 | **Strength / score** | Loop: a score every repetition raises and every miss lowers [W]; Yawmi already has it | ● | high | yes | keep |
| 15 | **Start / end date** | Habitify «Start date» [M], Finch «Ended …» [M] | ●● | low-medium | yes (totals) | keep; show in «الخطة» |
| 16 | **Linked goal** | [Me+ «Goal» row][mb-me-task], Griply links habits to goals [S], Finch «Add to an area» [M] | ●● | **high for Yawmi** | outcome code only | **add** (a row with a link, change, unlink) |
| 17 | **Cue / identity sentence** | [Atoms: «I will walk for 15 mins, every weekday at 6pm so that I can become…»][mb-atoms-cue], [Deepstash][mb-deepstash] | ● | medium | identity yes; the group is the anchor; no free-text cue | **optional field** `cue` («بعد…»), shown in «الخطة» |
| 18 | Mood / difficulty per entry | rare (Way of Life trigger diary [W]) | ○ | low | mood is in the day entries | **skip** |
| 19 | Badges / milestones | [Atoms][mb-atoms-progress] (repetitions), Speak records [M] | ● | low (not Yawmi's tone) | challenge line exists | **skip** |

Other lessons: **Speak** separates a *daily* streak from a *weekly* streak («Your Records») → Yawmi already has «السلسلة بالأسابيع» for weekly habits, keep it. **Streaks** shows an abstain habit with «MISSES» instead of completions → Yawmi's abstain habit must say «انزلاقات» and «أيام نظيفة», never a completion rate.

**Recommended set to add, in value order:** goal link + plan block → entries log with notes and back-fill → period rate + weekday pattern → value chart with period switch and target line → skip/vacation/missed counts → (optional) cue, heatmap, time-of-day.

### 2.2 One-time tasks

| Field | Things 3 | Todoist | TickTick | Structured / Tiimo | Amie / Sunsama | Decision for Yawmi |
|---|---|---|---|---|---|---|
| Title | yes | yes | yes | yes | yes | required |
| Date | «When» + separate «Deadline» ([detail][mb-things-detail]) [W] | one date, red if overdue; separate deadline is paid [W] | date + time, priority bar ([Today][mb-ticktick-today]) | date + time ([Tiimo][mb-tiimo]) | date; «No date» group ([Amie][mb-amie-web]) | **one `due` day**, no time, no separate deadline |
| Time estimate | no | no | no | **Duration** ([Tiimo][mb-tiimo], [Structured][mb-structured]) | **60m** ([Amie][mb-amie-web]); Sunsama estimates | **optional `estimateMin`** |
| Goal link | project / area ([«No Project» in quick entry][mb-things-quick]) | project | list | — | Amie lists with counts ([iOS][mb-amie-ios-lists]); Sunsama «objective» link [S]; [Me+ «Goal» row][mb-me-task] | **`goalRef`**, optional |
| Priority | none | P1–P4 colours ([iOS][mb-todoist-ios]) | flag + colour bar | none | none | **skip** (colour-only cue; competes with due date; owner did not ask) |
| Note | yes | description | description | notes ([Tiimo][mb-tiimo]) | — | **`note`**, optional |
| Sub-tasks / checklist | yes | yes | yes | yes | yes ([Amie web][mb-amie-web]) | **skip**: a task here is one small step (current `TasksCard` copy says so) |
| Repeat | yes | yes | yes | yes | yes | **skip**: what repeats is a habit |
| Reminder, tags | yes | yes | yes | — | — | skip in the mock (open question) |
| Done | circle; Logbook | Completed | **Completed, dimmed, collapsed** ([TickTick][mb-ticktick-done]) | circle | «Completed» group | `done` + `doneAt` |

**List organisation.** Things: Inbox · Today · Upcoming · Anytime · Someday · Logbook [W]. Todoist: Inbox · Today · Upcoming, with an **Overdue** section on top of Today and a red «Reschedule» ([web][mb-todoist-web]; colours red/green/brown/purple by distance [W]). TickTick: Today = **Overdue card with «Postpone»**, then Today, then Completed ([Today][mb-ticktick-today]). Amie: **No date**, dated, Completed ([web][mb-amie-web]). Structured: an Inbox for undated tasks beside the timeline ([Structured][mb-structured]). → Scopes **اليوم · القادمة · بلا موعد · المنجزة**.

**Group by goal.** Todoist/Things group by project; Amie by list with counts (**Inbox 0 · Today 6 · Work 4 …**, [iOS][mb-amie-ios-lists]); Things shows a progress pie per project [W]. → a «حسب الهدف» grouping, and on desktop a facet list of goals with counts.

**Quick add.** [Evernote chips «Due today · Due tomorrow · Repeat»][mb-evernote-quick]; [TickTick sheet with a date chip][mb-ticktick-add]; [Things quick entry: title, notes, when, deadline, «No Project», Save][mb-things-quick]; [Asana: name, assignee, due date][mb-asana-quick]. → inline field + date chips, a goal chip in the sheet. No natural-language parsing in the mock.

**Overdue.** Never silently rolled over (Things/Todoist keep them; Sunsama rolls tasks but not objectives [S]). Show a section on top, a one-tap bulk move («نقل المتأخرة إلى اليوم»), and per-row date change. The word «متأخرة 3 أيام» carries the state (the existing `relative()` in `goals/model.ts`), colour only reinforces.

**Tasks beside habits.** [Me+ Today][mb-me-today] draws habit cards, then a separate «My Task» section, tasks carrying «Goal: 0/20 minutes». [Numo][mb-numo] mixes them in one list. → Yawmi keeps them **separate**, tasks below habits.

### 2.3 Goals that contain habits and tasks

- **Griply** (own FAQ) [S]: habits and tasks both link to a goal; finished tasks/habits count toward it; sub-goals are the milestone layer. **Notion** [S]: a relation from the tasks/habits database to the goal, a rollup «percent checked» on the goal, a formula bar; rollups cannot reference rollups. **Asana** [M]: goal completion %, status «On track», a progress chart against a target line, «**2 connected subgoals**» with weights ([web][mb-asana-goal-web], [iOS][mb-asana-goal-ios]). **15Five** [M]: objective card with a bar and «Key results (1) ▾» ([15Five][mb-15five]). **Employment Hero** [M]: the goal card on top, its key results listed under it, each with its own ring and a «+» ([EH][mb-emphero]).
- **Children of one kind or several, one add entry:** [TheyDo: a bar «+ Opportunity · + Solution · Import from…»][mb-theydo]; [ClickUp: Subtasks, Checklists, Relationships, each with its own «+ Add»][mb-clickup-rel]. → one card, one «إضافة» that offers the kinds.
- **Adding an existing item vs creating:** [Jomo «All habits»: search, rows with a select circle, a dashed «Create your own», footer «Add 1 habit»][mb-jomo-flow]; [Fabulous «Add Habit»: search or add new, ADD / REMOVE per row, «2 habits · 15 min» live total][mb-fabulous-add]; web dialogs [Square «Add items» (first row «+ Create new items», «0 selected»)][mb-square] and [Wix «Add products» (search, filter, «selected: 0 of 8», Cancel / Add)][mb-wix]. → sheet on phone, dialog on desktop, same body.
- **Roll-up.** Apps that compute it do so from checked items (Notion, Griply). Yawmi's goal number (`current/target`, pace lines) is **the plan's number** and the contract says one source per number; do not overwrite it. Instead: a separate «الخطوات» line under the card header (المحطات, المهام, العادات) and the existing indicator gets a combined source.
- **Browsing.** A filter inside the card (الكل / عادات / مهام) with counts; [Deel's «Your active goals» tab and status counts][mb-deel] confirm a filter tab is the normal way.

### 2.4 «Goals I am working on now» on a dashboard

- [Noom «Challenges» card][mb-noom-today]: a titled card, three rows (title + five-step progress + one trailing action), «See 1 more ⌄», a header pill. **Closest to what we need.**
- [timespent «Arcs»][mb-timespent]: one row per arc: icon, name, **«3 days active»**, and a **week strip under it**.
- [Rocket Money «My goals»][mb-rocket]: the first goal expanded, the rest compact rows; [Finch][mb-finch-home]: a counter «8 goals left for today!» above the list.
- Pace: Asana's status word + target line [M]; [Garmin lists weeks with «15% of Goal»][mb-garmin]; [Deel counts goals by status][mb-deel].
- Lesson: **3 rows + a «see all» with a count**, progress as a number AND a ring, the next step in words, status in words.

---

## 3. Recommendations

### 3.1 (b) Habit detail: what to add and where

**Keep:** the page, the order of what exists, the one primary «تأشير اليوم». **Add four cards and extend three.**

| New / extended | Contents |
|---|---|
| **الخطة** (new; absorbs «المرسى والتذكيرات») | `الهدف`: a sentence from kind + unit + target + period («30 دقيقة يومياً»، «3 جلسات في الأسبوع»، «بلا مشروبات غازية: نظيف كل يوم») · `الجدول` (every day / weekdays / every n days) · `الإشارة`: the group, then the optional **cue «بعد: …»** · `التذكيرات` (as now) · `المدة` (from … to …, moved here from totals) · **`الهدف المرتبط`**: `<Code>O3</Code>` + the goal title as a link to `goals/<ref>`, «تغيير» (opens the picker), «فك الربط»; with no goal: «غير مرتبطة بهدف» + «ربط بهدف» |
| **السجل** (new) | newest first, 8 rows then «عرض أقدم»: date tile · state word (منجزة / جزء من الهدف / تُخطّيت / إجازة / فائتة / انزلاق) · value with unit · first line of the note · «تعديل». **«تسجيل ليوم سابق»** (a quiet button, never primary) opens the entry sheet. The entry sheet: state (`Segmented`), value (count/duration only), **ملاحظة** (`TextArea`, 300), optional time. Past days only, back to the habit's start; a future day is disabled with a `Why`. |
| **الأنماط** (new) | `Segmented` **7 أيام · 30 يوماً · الدورة** → one big figure «معدل الإنجاز 86%», «12 من 14 يوماً»، the change from the previous period (LTR-isolated, «+4») · then **days of the week**: 7 `PillBars` (the existing component), spoken line «أقوى يوم الثلاثاء، وأضعفه الجمعة». An abstain habit shows «الأيام النظيفة» and «الانزلاقات», never a rate of completion. |
| **آخر الفترات** (extend `PeriodsCard`) | a `Segmented` أيام · أسابيع · أشهر; for count/duration habits the **average value** and a **target line**; weekly habits keep their own labels. |
| **إجمالي التكرارات** (extend) | one line: «منجزة 12 · متخطاة 1 · إجازة 1 · فائتة 2» (Habitify's monthly summary). |
| **اليوم** (extend) | a quiet «إضافة ملاحظة» next to «إجازة» opens the same entry sheet for today. No second primary. |
| Heatmap (optional, tablet/desk) | a 12-week heatmap under «الأيام»: `Heatmap` + `habitHistory(12)`; cells before the cycle start are «خارج الدورة». |

**Order at 1440** (today + days + periods | indicator, strength, totals, anchor, as now):
- left (main): اليوم → الأيام (+ heatmap) → آخر الفترات (extended) → **السجل**
- right (side): المؤشر → درجة القوة → **الأنماط** → إجمالي التكرارات (+counts) → **الخطة**

**Order at 390: add three tabs under «اليوم»** (`Segmented`, 3 options, `?tab=` in the URL as 02-ia §2.6 requires; tabs on phone only): **نظرة · السجل · الخطة**. The page is already 7 cards at 390 (height not measured); three more cards would make it a long scroll.
- نظرة: المؤشر → درجة القوة → الأيام → **الأنماط** → آخر الفترات → إجمالي التكرارات
- السجل: **السجل**
- الخطة: **الخطة**
768 keeps the current 2-column grid, no tabs.

**Header:** meta stays one line at 390 (group · schedule · outcome code and name). The goal link lives in «الخطة»; do not lengthen the meta.

**States** (existing `StateFrame`): empty (no log yet): the existing empty card plus «الخطة» (the plan exists without logs); loading skeleton per card; error/offline: logging works, editing an entry past today and changing the goal need a connection (`Why`: «تعديل السجل وتغيير الهدف يحتاجان اتصالاً»); an archived habit: the log is read-only («مؤرشفة · لا تُسجَّل»); a system habit (`system: true`): the goal link is locked like the rest of the editor's locks.

**Copy** (Arabic, no gendered or second-person address)

| Place | Text |
|---|---|
| tabs | نظرة · السجل · الخطة |
| log empty | لا تسجيلات بعد. تظهر هنا الأيام مع قيمها وملاحظاتها. |
| log add | تسجيل ليوم سابق |
| entry sheet title / fields | تسجيل يوم 12 نوفمبر · الحالة · القيمة · ملاحظة اليوم · الوقت (اختياري) |
| entry save | حفظ السجل |
| entry saved toast | حُفظ السجل: 12 نوفمبر · تراجع |
| entry hint | الأيام السابقة فقط، منذ بداية العادة. |
| patterns | الأنماط · معدل الإنجاز · أيام الأسبوع · أقوى يوم الثلاثاء، وأضعفه الجمعة |
| totals counts | منجزة 12 · متخطاة 1 · إجازة 1 · فائتة 2 |
| plan rows | الهدف · الجدول · الإشارة · بعد… · التذكيرات · المدة · الهدف المرتبط |
| goal row | غير مرتبطة بهدف · ربط بهدف · تغيير · فك الربط |
| unlink toast | أُزيلت العادة من الهدف: إنهاء المستوى الرابع · تراجع |

### 3.2 (c) The tasks page

**Route and registration:** `tasks`, group `tasks`, `nav: 'tasks'`, title «المهام», new folder `pages/tasks/` with prefix `tk-`. Deep links in `#index`: `tasks`, `tasks?scope=upcoming`, `tasks?scope=nodate`, `tasks?scope=done`, `tasks?group=goal`, `tasks?goal=g-o4-1` (filter), `tasks?new=1` (sheet open), `tasks?task=t-2` (edit sheet; a sheet adds a history step so Back closes it).

**Navigation: a fourth segment under «التقدّم», placed after العادات**: **العادات · المهام · الأهداف · المراجعة.**
- Why: the tab bar stays at four tabs (a fifth would leave roughly 58 px per tab beside the round button, my estimate from 390 − gutters − the round button, with labels at the 12 px floor); «التقدّم» is the question «هل أتقدّم؟» and a task is a step toward a goal; tasks sit next to habits because both are the daily doing, while goals and review are weekly (02-ia §2.1).
- Effect at 390: the section switch goes from 3 to 4 equal columns, ≈ 85 px each at 390 (the widest label «المراجعة» ≈ 52 px). **Verify at 320** with `mockshot`; if a label touches, use `layout="wrap"` as the goals views do. The tab bar, the round button and the rest are unchanged; `tabOf('tasks')` returns `'progress'`.
- At 768/1440: a fourth item in the التقدّم group, icon `list`, shortcut **G T** (add `KeyT` in the map at `Shell.tsx:252` and a row in the settings shortcuts list). The contract reserves G H/D/A/O only.
- Also: a row «مهمة جديدة» in the quick-log sheet (`QuickLog.tsx`) beside «عادة من هدف».

**Screen structure**
- Header: title «المهام», meta «5 مهام مفتوحة · 2 متأخرتان» (counted nouns; **`مهمة` must be added to `NOUNS`**). At 1440 the primary is in the header actions.
- Filters (same recipe as the habits list): `Segmented` scope **اليوم · القادمة · بلا موعد · المنجزة**, each with a count; under it a `Segmented fit` **حسب الموعد · حسب الهدف**. At 390 the one primary «مهمة جديدة» sits in that filters row (as «عادة جديدة» does).
- Quick add: an inline field «مهمة جديدة: عنوان قصير» + a tonal «إضافة»; Enter adds; date chips «اليوم · غداً · بلا موعد» appear on focus. The new task inherits the context: scope اليوم → due today; بلا موعد/الكل → no date; `?goal=` → that goal.
- Body by scope:
  - **اليوم**: «متأخرة 2» (late hue, a quiet «نقل المتأخرة إلى اليوم») then «اليوم 3». A task just ticked stays in place until the scope changes (the habits list rule).
  - **القادمة**: grouped by day, «غداً · 16 نوفمبر»، «الثلاثاء 17 نوفمبر» … then «لاحقاً».
  - **بلا موعد**: a flat list.
  - **المنجزة**: grouped by day done, newest first, last 30 days; ticking reopens.
  - **حسب الهدف** (any scope): a section per goal, `<Code>O4</Code>` + goal title + count, a last section «بلا هدف»; within a goal, by date.
- **Task row** (new `TaskRow`, built from `CheckMark` + the `.hrow` rhythm): start: `CheckMark` (44 px target, name fixed «إنجاز: …», state in `aria-pressed`); text: title (1-2 lines), sub-line `التاريخ · 30 د · الهدف` as words («اليوم»، «متأخرة 3 أيام»، «بعد 4 أيام»؛ goal chip linking to the goal); `بانتظار الإرسال` with the cloud when offline; a note mark if `note`. Tap the text opens the sheet. 60-68 px high like a habit row.
- **Create / edit** (`TaskSheet`): `BottomSheet` at 390, `Dialog` at 768/1440 (the `IndicatorLayer` pattern). Fields: العنوان (required, 200) · الموعد (date + chips اليوم / غداً / نهاية الأسبوع / بلا موعد) · المدة المقدّرة (chips 15 · 30 · 60 · 90 · 120 د · بلا) · الهدف (`Select` with an `<optgroup>` per outcome «O4 · شهادة تحليل البيانات», first option «بلا هدف») · ملاحظة (`TextArea`, 500). Footer: «حفظ المهمة» (primary) · «إلغاء» · in edit mode «حذف المهمة» (a quiet danger button; deletion is reversible with the toast «تراجع», so no confirm dialog). Hint under the title: «ما يتكرر يُضاف عادة، لا مهمة.»
- **1440:** two columns: main = filters + list in one card; side = «ملخص» (مفتوحة، متأخرة، أُنجزت هذا الأسبوع) and «الأهداف» (a facet list of goals that have tasks, with counts; a tap sets `?goal=`, the Amie lists pattern).
- **States:** normal · empty overall (icon `list`, «لا مهام بعد»، «المهمة عمل يُنجَز مرة واحدة، وتُربط بهدف إن كانت خطوة نحوه. وما يتكرر يُضاف عادة.»، «مهمة جديدة») · empty scope (اليوم: «يوم بلا مهام. تُضاف من الحقل أعلاه، أو تُنقل من «القادمة».») · loading rows · error (stale list, adding may fail) · offline (ticking is kept on the device with «بانتظار الإرسال»; adding and editing wait: `Why` «إضافة المهام وتعديلها تحتاج اتصالاً. التأشير يُحفظ على هذا الجهاز.», the same rule the goal card already states).
- **The single primary:** «مهمة جديدة» (`Button variant="primary" icon="plus"`). The inline «إضافة» is tonal.
- **Home effect:** (1) **overdue tasks join the existing «المتأخر» list** as a fourth `LateKind` `'task'` (a row linking to `tasks?scope=today`); (2) a compact card **«مهام اليوم»**: ≤ 3 rows with their `CheckMark`, «عرض الكل (n)» → `tasks`; **hidden when nothing is due today** (no empty card). At 390 it sits after «أهدافي الجارية»; at 1440 it sits in the left column under «عادات اليوم» so neither column's first screen changes.

**Seed suggestion** (`TASKS` in `mock.ts`, neutral text, dates from 2026-11-15): 2 overdue (one linked to `g-o3-3`, one free), 3 today (one is `t-2` on `g-o4-1` with 45 د), 1 tomorrow (`g-o6-1`), 2 this week (`g-o8-1`, `g-o3-1`), 2 no date (one is `t-3`), 3 done (`t-1` on 12 Nov, `t-o6-1` on 13 Nov, one today). The three existing goal-linked sets migrate into it with ISO dates.

### 3.3 (d) «تحت هذا الهدف» in the goal detail

**One card replaces «العادات المرتبطة» + «المهام»** (position unchanged: after المحطات on phone; left column on desk).

```
[list] تحت هذا الهدف              3 عادات · 4 مهام        [ إضافة ]
الخطوات: المحطات 2 من 3 · المهام 1 من 4 · العادات: متوسط القوة 71%
( الكل 7 | عادات 3 | مهام 4 )                        [edit ▢]
 العادات                                  ← group title, only in «الكل»
  [HabitRow … the existing row, ticking works here]
 المهام
  [TaskRow …]  [TaskRow …]
  المنجزة 1 ⌄  (Disclosure, collapsed)
[ مهمة جديدة: عنوان قصير ]  [إضافة مهمة]  ← the existing inline quick add, kept
```
- **Browse:** the `Segmented` filter with counts; «الكل» shows habits then tasks (never interleaved: they mean different things); a `Disclosure` for done tasks. An outcome page (`goals/O4`) shows the same card over all its goals, with a goal chip on each row.
- **Roll-up:** the header line is **derived**, separate from the plan's number (hero ring stays `current/target`). The indicator dialog gets a fourth source «كل ما تحت الهدف» = (done milestones + done tasks) ÷ (milestones + tasks); habits are never «done», so they stay a strength average on that line. Default indicator unchanged.
- **Add flow** (`إضافة` = `Button variant="tonal" icon="plus" size="m"`; the page's one primary stays «عادة من هذا الهدف»): opens a sheet (390) / dialog (768+) titled **إضافة تحت هذا الهدف** with three list rows (`Tile` + title + sub-line):
  1. **ربط عادة موجودة** · «من العادات الحالية» → step 2 in the same layer: search «بحث في العادات», sections **غير مرتبطة بهدف** (e.g. `visualize`, `no-soda`) then **مرتبطة بهدف آخر** (each with its goal name), rows with a select circle, a dashed first row **«+ عادة جديدة»** (Jomo/Square), footer **«ربط عادتين»** (count word; disabled with `Why` «تُختار عادة واحدة على الأقل.»). A habit serves one goal, so a row of another goal says «تنتقل من «…» إلى هذا الهدف».
  2. **عادة جديدة** · «تُنشأ مرتبطة بهذا الهدف» → the existing `habits/new?source=goal&goal=<ref>`; **after saving, return to the goal** (`?return=goals/<ref>` read by the editor) with the toast «أُضيفت العادة تحت الهدف: … · تراجع». Today it lands on the new habit's page.
  3. **مهمة جديدة** · «خطوة واحدة لهذا الهدف» → `TaskSheet` with the goal field filled and shown as a chip (changeable).
- **Unlink / remove:** the edit toggle in the card header (the `MilestoneLine` pattern: `IconButton` edit/x) reveals a quiet «فك الربط» per habit and «إزالة من الهدف» per task (the task becomes free; it is not deleted). Toast with «تراجع». These are **app edits, not plan edits**, so no «معلّق · ينتظر Notion» tag.
- **Habit side of the link:** «الهدف المرتبط» in the habit's «الخطة» card (see 3.1) uses the **same** link store, so a change in either place shows in both.
- **Empty:** «لا شيء تحت هذا الهدف بعد. العادات للتكرار، والمهام لخطوة واحدة.» with «إضافة».
- **States:** offline: ticking works; linking, adding and unlinking wait (`Why` as in the goals page: «تعديل الارتباطات يحتاج اتصالاً»). Error: last known list. Loading: 3 row skeletons.

**Copy**

| Place | Text |
|---|---|
| card | تحت هذا الهدف · 3 عادات · 4 مهام · الكل · عادات · مهام · إضافة |
| roll-up | الخطوات: المحطات 2 من 3 · المهام 1 من 4 · العادات: متوسط القوة 71% |
| add sheet | إضافة تحت هذا الهدف · ربط عادة موجودة · عادة جديدة · مهمة جديدة |
| link sheet | ربط عادات بهذا الهدف · بحث في العادات · غير مرتبطة بهدف · مرتبطة بهدف آخر · ربط عادتين |
| toasts | رُبطت العادة بالهدف: … · أُزيلت من الهدف: … · أُضيفت مهمة: … |

### 3.4 (a) «أهدافي الجارية» on home

**Which goals qualify.** A goal is *current* when ALL hold: its status word is not «منجز» or «متوقف» (`goalStatus`), its outcome has started in this cycle (not `not-started`), and **one of**: it is **pinned**, it has **≥ 1 non-archived linked habit**, or it has **an open milestone or dated open task due within 14 days (overdue counts)**. On the current mock this is **14 of 26** goals (counted by hand from `mock.ts` and `goals/mock-extra.ts`; re-count in code), too many for home, so the card **ranks and cuts**:
1. pinned goals, in pin order (the goal detail gets a `Switch` «أعمل عليه الآن», max 5, with a `Why` when full);
2. then by the next open item's date (earliest first, late items included);
3. then behind-pace first, then more linked habits due today.
The late list stays item-level; this card is goal-level, so a goal may appear in both (accepted; see Q2).

**How many.** **3 rows on phone and tablet, 4 at 1440**, then **«عرض الكل (14)»** → `goals?active=1` (the goals page gets an `active` filter: a `Chip` «الجارية فقط» that works over every view; `GoalsPage.tsx`, `TreeView.tsx`). Nothing is collapsed beyond that (no folded group, the app's rule).

**Each row** (a link to `goals/<ref>`, 72 px, the `.hrow` rhythm):
- start: a **ring 44-48 px** with the % inside (`Ring`, value = `current/target`, hue by status; `role="img"`, spoken sentence);
- line 1: the goal title (1 line at 390, 2 at 1440);
- line 2: **status word with its dot** (على الوتيرة / متأخر / متقدّم) · the **next step** in words: «التالي: الوحدة الرابعة، 29 نوفمبر» (a milestone or a dated task), or when none «عادتان اليوم: 1 من 2» · for the overdue «اختبار تحديد المستوى، متأخر يوماً»;
- no outcome code here (the rule «code beside its name» would make the row too long); the code shows on the goal page.

**Card.** `Card` + `CardHeader icon="target" hue="foc" title="أهدافي الجارية" sub="3 من 14" end={عرض الكل}` level 2. No button inside, so the page's one primary is untouched. Spoken name of the card: «أهدافي الجارية: 3 من 14».

**Where it sits**
- **1440:** the **first card of the right column**, above «درجة التركيز» (≈ 380 px tall: 4 × 72 + header 52 + padding 40). Both columns' first screens are otherwise unchanged (the habits card keeps its 10 rows).
- **768:** first item of the `side-grid`, after the habits card.
- **390:** **after the current habit group and the late list, before the other two groups.** The first screen (ring card, next step, six rows) does not change; by my estimate the card starts below the fold (after six rows plus the review and late cards) and is ~300 px tall (3 × 76 + header 48 + padding 28). Measure with `fold.mjs` once built. **Never above the habits.** A horizontal carousel was rejected: it would need to sit higher to be seen, and swiping hides the third item.
- Order on phone: ring card → next step → *(morning: late)* → current group → review card → late list → **أهدافي الجارية** → **مهام اليوم** → other groups → entries → mission → domains → …

**States:** loading: 3 row skeletons · empty (`pageState` empty or none qualify): «لا أهداف جارية بعد. تظهر هنا الأهداف التي فيها عادات أو خطوات قريبة.» + `Button quiet to="goals"` «الأهداف» · offline/error: the card is static data, no banner of its own (the page says it once).

**Acceptance checks:** `tools/review/fold.mjs` still reports `.hrow` **6/6** at 390×844 in the day, light and dark, in «+» mode; the new card's top ≥ the fold; `contrastFailures` 0; `textUnder12` empty; the sweep (`mocksweep.mjs`) has no horizontal overflow at 320/390.

---

## 4. Data model delta (TypeScript, for the mock)

```ts
// data/mock.ts  (controller)
export interface Task {
  id: string
  title: string
  /** ISO day «2026-11-15». Undefined = «بلا موعد». Replaces the display string `dueLabel`. */
  due?: string
  /** minutes, 5-480; the sheet offers 15/30/60/90/120 */
  estimateMin?: number
  /** the goal it is a step toward; undefined = a free task */
  goalRef?: string
  note?: string
  done: boolean
  /** ISO day or datetime when it was ticked; cleared when reopened */
  doneAt?: string
  createdIso: string
  /** ticked offline, waiting to be sent (as the goal card already shows) */
  pending?: boolean
}
export const TASKS: Task[] = [ /* seed above; EXTRA_TASKS and Goal.tasks migrate here */ ]

export type LateKind = 'milestone' | 'goal_pace' | 'habit' | 'task'   // + 'task'

export interface Habit {
  /* … unchanged … */
  goalRef?: string          // the ONE goal it serves (kept; outcome becomes derived from it)
  outcome?: string          // derived: goalOf(goalRef).outcome when goalRef is set; kept for outcome-only habits
  cue?: string              // «بعد…», optional free text
}
// Goal.tasks and Goal.habits: removed as stored fields, replaced by the selectors below.

// habit log (pages/habits/mock-extra.ts, then hb-store)
export type EntryState = 'done' | 'partial' | 'skipped' | 'vacation' | 'missed' | 'slip'
export interface HabitEntry {
  habit: string
  iso: string               // the day
  state: EntryState
  value?: number            // count/duration habits, in the habit's unit
  note?: string             // ≤ 300
  at?: string               // «HH:mm», optional (feeds a later time-of-day chart)
}
// seeded for 1-15 Nov per habit from the same deterministic rule `marksOf()` uses; TODAY'S row is read
// from the shared store (`habitToday`), never duplicated.

// data/links.ts  (new, controller) — ONE source for habit↔goal and goal focus
export interface LinksState {
  habitGoal: Record<string, string | null>   // overrides over Habit.goalRef; null = unlinked
  focusGoals: string[]                        // pinned «أعمل عليه الآن», max 5
}
export const linkActions: {
  linkHabit(code: string, goalRef: string): void     // toast with undo
  unlinkHabit(code: string): void
  pinGoal(ref: string, on: boolean): void
}
export function useLinks<T>(select: (s: LinksState) => T): T
export function habitsOfGoal(ref: string): Habit[]   // reads hb-store's created/edited habits too (fixes §1.2)
export function goalOfHabit(code: string): Goal | undefined

// data/tasks.ts  (new, controller) — replaces goals/model.ts `tasks`
export const taskActions: {
  add(t: Pick<Task, 'title'> & Partial<Task>): string          // returns id
  update(id: string, patch: Partial<Task>): void
  toggle(id: string): void                                       // sets/clears doneAt; offline → pending
  setGoal(id: string, goalRef?: string): void
  moveLateToToday(): number                                      // returns how many moved
  remove(id: string): void                                       // toast with «تراجع»
}
export function useTasks<T>(select: (s: { tasks: Task[] }) => T): T
export const tasksOfGoal = (ref: string) => Task[]
export const taskBuckets = (tasks: Task[], todayIso: string) => ({ late: Task[], today: Task[], upcoming: Task[], nodate: Task[], done: Task[] })

// the home card (data/links.ts or pages/goals/model.ts)
export interface ActiveGoal {
  goal: Goal; outcome: Outcome; pct: number; status: PaceStatus
  pinned: boolean
  next?: { kind: 'milestone' | 'task'; id: string; title: string; dueIso: string }
  habits: { due: number; done: number }
  tasksOpen: number
}
export function activeGoals(todayIso: string): ActiveGoal[]   // qualify + rank as in §3.4; the card slices 3/4
```

Notes: (1) one habit ↔ one goal keeps the roll-up free of double counting; many-to-many is Q3. (2) `outcome` stays only for the two outcome-only habits. (3) Link edits do not go through `goalActions.edit`: they are not plan fields. (4) The mock does not persist; a reload resets, as the rest of the store.

---

## 5. Files likely to change

**Controller-owned** (the contract forbids page agents there; each is a request):

| File | Change |
|---|---|
| `src/data/mock.ts` | `Task` shape, `TASKS`, `LateKind += 'task'`, `LATE_ITEMS` +1 overdue task, `Habit.cue`, drop `Goal.tasks`/`Goal.habits` as stored fields |
| `src/data/links.ts` (new), `src/data/tasks.ts` (new) | the stores and selectors in §4; the toasts with undo |
| `src/data/store.ts` | only if the controller prefers these inside the one store |
| `src/router/types.ts` | `NavKey += 'tasks'`, `PageGroup += 'tasks'` |
| `src/router/router.tsx` | `NAV_GROUPS` «التقدّم»: + `{ key:'tasks', label:'المهام', icon:'list', to:'tasks', kbd:'G T' }` after العادات |
| `src/shell/Shell.tsx` | `tabOf`: `'tasks'` → `'progress'`; `SectionSwitch`: 4th option; `KeyT` in the G-map (`:252`) |
| `src/shell/QuickLog.tsx` | row «مهمة جديدة»; read habits from the live list, not static `HABITS` |
| `src/ui/words.ts` | `NOUNS['مهمة']` = `N('مهمة واحدة','مهمتان','مهمتين','مهام','مهمة')` |
| `src/ui/ui.css`, `src/tokens.css` | none expected (hue `foc` for tasks, existing); a `TaskRow`/`ProgressRow` may be promoted to `@/ui` later |
| `docs/04-contract.md`, `docs/02-ia.md` | the new route, nav item, `Task`, link store, the shared-component additions |

**New `pages/tasks/`** (prefix `tk-`): `routes.tsx` · `TasksPage.tsx` · `TaskRow.tsx` · `TaskSheet.tsx` (create/edit, sheet or dialog) · `tk-format.ts` (buckets, relative words, estimate words) · `tasks.css`.

**Habits** (`pages/habits/`): `HabitDetail.tsx` (tabs at 390, new cards, header untouched) · new `HabitLog.tsx` (list + entry sheet) · new `HabitPatterns.tsx` · new `HabitPlan.tsx` (replaces `AnchorCard`) · `hb-store.ts` (entries: `setEntry`, `addEntry`; `habitsOfGoal` from `links`) · `mock-extra.ts` (`HABIT_LOG`, weekday bins) · `hb-format.ts` (`targetSentence`) · `HabitEditor.tsx` (`cue` field, `?return=`) · `habits.css`.

**Goals** (`pages/goals/`): `detail-parts.tsx` (`LinkedHabitsCard` + `TasksCard` → `UnderGoalCard`, `LinkHabitsLayer`) · `GoalDetail.tsx` (swap the two cards, pin `Switch`, outcome page uses the same card) · `model.ts` (remove `tasks` state; `habitsOfGoal` → links; `underGoal()` roll-up; indicator source `'all'`) · `mock-extra.ts` (`EXTRA_TASKS` → `TASKS`) · `TableView.tsx` (task column from the new store) · `DueView.tsx` (optionally dated tasks) · `GoalsPage.tsx` + `TreeView.tsx` (`?active=1`) · `goals.css`.

**Home** (`pages/home/`): `HomePage.tsx` (`ActiveGoalsCard`, `TodayTasksCard`, the late row kind `task`, placements in §3.4) · `home.css` · `Gallery.tsx` (the new pieces in `#gallery`).

**Tests/tools:** add the new routes and deep links to `index` entries (`mockcheck --all`, `mocksweep`), extend `tools/review/fold.mjs` to assert `.hrow` 6/6 with the new card present.

**Suggested build order:** (1) data (`TASKS`, `links`, fix the static-HABITS read) → (2) tasks page + nav → (3) goal card + link layer → (4) habit detail → (5) home. Each step shippable alone.

---

## 6. Open questions for the owner

1. **«الجارية»: automatic or chosen?** The rule finds 14 of 26 goals; the card shows 3-4. Recommended: automatic ranking **plus** a «أعمل عليه الآن» switch on the goal (max 5) that wins. Or automatic only (no control), or pins only.
2. **Overlap with «المتأخر».** A late goal can show in both the goal card and the late list. Accept (goal-level vs item-level), or hide late goals from the card?
3. **One goal per habit, or several?** Recommended one (no double counting; the editor already picks one). Several makes progress roll-up and unlink more complex.
4. **Does linking a habit or task to a goal touch the plan (Notion)?** The mock treats it as an app-side link with no «معلّق · ينتظر Notion» tag. Confirm.
5. **Task fields:** is «بلا أولوية، بلا تكرار، بلا خطوات فرعية، بلا تذكير» right for v1? Priority and reminder are the two most requested in other apps.
6. **Should tasks appear in the day's morning priorities** («اقتراح أولويات») and the focus plans? Not designed here.
7. **Habit log:** is back-filling any past day since the habit's start acceptable, or only the last 7 days (stops rewriting history)? And should a note be allowed on a skipped/vacation day (recommended yes: it says why).
8. **Time-of-day pattern:** worth capturing a completion time now (optional field in the entry sheet) for a later chart?
9. **Delete a task:** reversible delete with undo (recommended) or «أرشفة» only, as the plan's «لا حذف» rule does for Notion?
10. **Where do focus sessions go?** Focus plans already carry `goal`; a «جلسات» filter under the goal is possible but was not asked.

---

## 7. Reference index

### Mobbin (each cited above as a link; lesson in one line)
- Habit stats: [Joi sheet: Total check-ins, This month, Best month, Average per week][mb-joi-sheet] · [Joi: Best / Current / Total, month «0 of 31», Edit / Remove][mb-joi-best] · [Liven: current streak + next goal over a month calendar][mb-liven] · [Deepstash: longest and current beside a description and a calendar][mb-deepstash] · [Noom: streak + «Streak Freeze»][mb-noom-streak] · [Duolingo: days practised, freezes used, streak goal bar][mb-duo] · [Speak: daily and weekly records][mb-speak] · [Strava: weekly streak strip][mb-strava] · [Me+ habit stats: Completed · Rate · Best streak, a bar per habit][mb-me-stats]
- Habitify: [Progress tab: daily average, D/W/M switch][mb-habitify-chart] · [calendar + current streak card][mb-habitify-cal] · [Notes tab: dated notes with a composer][mb-habitify-notes] · [edit: Repeat, Goal, Time of day, Reminders, Start date, Archive][mb-habitify-edit]
- Streaks: [all-time: best streak, %, completions, by weekday, by time of day][mb-streaks-all] · [a month, with a 31-day line][mb-streaks-month] · [an abstain habit: «MISSES»][mb-streaks-abstain]
- Atoms: [habit with a full cue sentence, snooze][mb-atoms-cue] · [progress with repetition milestones][mb-atoms-progress] · Flo: [entries with edit and delete, notes][mb-flo-entries] · Fabulous: [routine with alarm and duration][mb-fabulous-routine]
- Period charts: [Garmin][mb-garmin] · [WHOOP][mb-whoop] · [Oura][mb-oura]
- Tasks: [Todoist iOS][mb-todoist-ios] · [Todoist web, Overdue + Reschedule][mb-todoist-web] · [TickTick Today][mb-ticktick-today] · [TickTick Completed][mb-ticktick-done] · [TickTick quick add][mb-ticktick-add] · [Things detail][mb-things-detail] · [Things expanded card][mb-things-card] · [Things quick entry][mb-things-quick] · [Me+ task form with «Goal»][mb-me-task] · [Me+ Today][mb-me-today] · [Evernote quick add][mb-evernote-quick] · [Evernote task, priority][mb-evernote-task] · [Asana quick add][mb-asana-quick] · [Tiimo][mb-tiimo] · [Amie web][mb-amie-web] · [Amie iOS lists with counts][mb-amie-ios-lists] · [Structured][mb-structured] · [Fabric «1 related item»][mb-fabric] · [Numo][mb-numo]
- Goals: [Asana goal web][mb-asana-goal-web] · [Asana goal iOS][mb-asana-goal-ios] · [15Five][mb-15five] · [Employment Hero][mb-emphero] · [Deel][mb-deel] · [TheyDo][mb-theydo] · [ClickUp relationships][mb-clickup-rel] · flows [Jomo «Creating a habit»][mb-jomo-flow] and [Finch «Goals»][mb-finch-goals-flow] · [Finch edit][mb-finch-edit] · [Fabulous «Add Habit»][mb-fabulous-add] · [Square «Add items»][mb-square] · [Wix «Add products»][mb-wix]
- Home: [Noom Today «Challenges»][mb-noom-today] · [timespent «Arcs»][mb-timespent] · [Rocket Money «My goals»][mb-rocket] · [Finch home][mb-finch-home]

### Web
- [W] Habitify, single habit progress: https://intercom.help/habitify-app/en/articles/11203360-view-the-progress-of-a-habit-on-website-desktop-app
- [W] Loop Habit Tracker README: https://cdn.jsdelivr.net/gh/isoron/uhabits@dev/README.md
- [W] HabitKit: https://www.habitkit.app/ · Streaks: https://streaks.app/ · Strides: https://www.stridesapp.com/ · Way of Life: https://wayoflifeapp.com/
- [W] Things features: https://www.culturedcode.com/things/features/ · Todoist due dates: https://www.todoist.com/help/articles/introduction-to-due-dates-and-due-times-q7VobO
- [S] (snippets only) Habitify progress views https://intercom.help/habitify-app/en/articles/14717723-progress-screen-the-good-habits-report-mobile-app · Griply https://griply.app/faq/habit-tracker-vs-task-manager · Sunsama https://help.sunsama.com/docs/weekly-objectives · Structured https://help.structured.app/en/articles/380546 · Notion https://www.notion.com/help/guides/the-only-notion-setup-you-need-for-keeping-new-years-resolutions · TickTick https://blog.ticktick.com/2020/05/22/a-healthier-life-with-ticktick-habit/

---

**Your Mobbin AI usage is high this month**

Usage is unlimited during beta. If your usage stays at this level, you may need to purchase more credits once limits take effect. [View usage and plan options](https://mobbin.com/settings/billing-and-usage?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp)

---

[mb-joi-sheet]: https://mobbin.com/screens/8d527726-be12-47a1-9739-cce99e09961d?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-joi-best]: https://mobbin.com/screens/e4925686-010d-4c6f-9c5d-58fd525a3ce3?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-liven]: https://mobbin.com/screens/aa65235f-6b03-491f-bfda-8329766fb3a8?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-deepstash]: https://mobbin.com/screens/ff0d8d82-6b8a-469b-9db5-b05bc55a202e?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-noom-streak]: https://mobbin.com/screens/5c506133-1cc8-470f-b791-468980acda12?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-duo]: https://mobbin.com/screens/736a41b0-0984-4010-b7da-33a2c922d0b9?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-speak]: https://mobbin.com/screens/c224e632-0ac2-4909-9f6f-f065eb9712af?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-strava]: https://mobbin.com/screens/02f8ff4a-0d9d-492b-8be8-08fb9e9fe486?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-me-stats]: https://mobbin.com/screens/5a3bc4c2-6365-4d55-8567-dddcdf90c8e7?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-habitify-chart]: https://mobbin.com/screens/ed2d861c-0c8d-4f88-8c15-6ab09d86da0e?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-habitify-edit]: https://mobbin.com/screens/30b4cd3e-8aea-475d-9bf8-ff0f5ee81c53?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-habitify-cal]: https://mobbin.com/screens/b197a313-1c85-475e-9fd9-8a6bc91f1ccc?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-habitify-notes]: https://mobbin.com/screens/dac4c312-78b0-4773-84f3-9b88f9028128?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-streaks-all]: https://mobbin.com/screens/d900f537-9a31-4f00-9c2f-a6772582f762?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-streaks-month]: https://mobbin.com/screens/73697343-4828-4397-8abe-af8936088c23?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-streaks-abstain]: https://mobbin.com/screens/39704ae7-5679-46fc-96c6-63cb65c3a2cf?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-atoms-cue]: https://mobbin.com/screens/e578192e-ab22-42f8-9531-5236b0cb8148?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-atoms-progress]: https://mobbin.com/screens/35c534be-70d1-4000-8ac6-65391a765881?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-flo-entries]: https://mobbin.com/screens/129329ed-d141-4a94-b894-152a38b6e726?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-fabulous-routine]: https://mobbin.com/screens/bfc57274-1d11-43c7-a1e7-6dbf57d5b733?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-fabulous-add]: https://mobbin.com/screens/63b73ecb-7dc3-4d78-bb18-914a28a45e76?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-garmin]: https://mobbin.com/screens/ea11133b-fd2c-4d39-a12b-a2d4723c68b3?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-whoop]: https://mobbin.com/screens/e2217a0e-7bb4-4aac-9edb-20a890bd9788?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-oura]: https://mobbin.com/screens/ad161af2-69f4-4c28-b620-f7e291bbf23d?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-todoist-ios]: https://mobbin.com/screens/faabd19c-2bbf-42fc-8e16-404c4ce5fb41?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-todoist-web]: https://mobbin.com/screens/858c686b-66b3-4283-8f26-4a6f82b45b7b?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-ticktick-today]: https://mobbin.com/screens/f5a31490-a933-426d-98d2-00db05c9f458?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-ticktick-done]: https://mobbin.com/screens/af514981-8bf5-407b-aa30-776b2e1adf08?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-ticktick-add]: https://mobbin.com/screens/f3c7932a-50b3-4fc2-b8a7-fd6981479aa2?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-things-detail]: https://mobbin.com/screens/51f70501-d253-40a6-a322-7ca7b5c72af8?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-things-card]: https://mobbin.com/screens/18b05379-2af1-41ab-afef-0ca4870933c1?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-things-quick]: https://mobbin.com/screens/07cc7ad2-a6ee-410b-a8a0-16cc5786ae65?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-me-task]: https://mobbin.com/screens/91470e45-4c88-4d57-8391-7bca3c65247b?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-me-today]: https://mobbin.com/screens/4f0d3199-a686-467f-b80a-db4c317fe8ee?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-evernote-quick]: https://mobbin.com/screens/ecec3dd6-7f30-4a30-87da-2ca3b2c848ae?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-evernote-task]: https://mobbin.com/screens/7ac768f2-343b-4ea4-9945-fa66e5f3b7a8?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-asana-quick]: https://mobbin.com/screens/9dce34a0-f3e3-416a-a302-ae50113dff56?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-tiimo]: https://mobbin.com/screens/eeda77c3-d3cd-4f8c-bb61-c6a7a93644f0?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-amie-web]: https://mobbin.com/screens/e292d4a2-aeb7-467f-95b2-ca058a730de4?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-amie-ios-lists]: https://mobbin.com/screens/4d20bc11-ac7c-4b82-88b6-b26b957f77bf?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-structured]: https://mobbin.com/screens/574482d9-3640-4553-805e-944f11f27428?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-fabric]: https://mobbin.com/screens/dab965b5-afd9-4605-8243-9bea5738e981?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-numo]: https://mobbin.com/screens/56b83c22-8c1d-434f-af72-541afb702b46?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-asana-goal-web]: https://mobbin.com/screens/4fde2d7e-251b-43b3-a69a-00d55ae1ee43?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-asana-goal-ios]: https://mobbin.com/screens/8d858b4a-9f60-465b-9419-87407c782feb?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-15five]: https://mobbin.com/screens/6c13ff84-2e39-45eb-aa76-51b87435486b?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-emphero]: https://mobbin.com/screens/e41ec450-54bc-471d-a01e-239f13b440f4?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-deel]: https://mobbin.com/screens/b08f4852-a89c-45e4-9db0-2c19fdd12aa8?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-theydo]: https://mobbin.com/screens/7a5ace0d-5da1-4099-af7f-65a9a160b713?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-clickup-rel]: https://mobbin.com/screens/0028f90e-e371-48d8-a668-482bd7974bc7?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-jomo-flow]: https://mobbin.com/flows/b890a2b7-956c-42d1-92da-1cd7e1e95442?tab=screens&utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-finch-goals-flow]: https://mobbin.com/flows/cdf24f0f-8bb9-422c-9060-48b6d7f0dc5d?tab=screens&utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-finch-edit]: https://mobbin.com/screens/9ad764f7-a51e-499c-add7-ee6cfad947b6?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-square]: https://mobbin.com/screens/e51ec3ef-d0eb-4d7f-b067-483d069a6b27?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-wix]: https://mobbin.com/screens/70c03680-e613-4b4e-a8a3-c122a0df3f19?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-noom-today]: https://mobbin.com/screens/cbe9bbf1-a668-4913-8bfd-06bd6f6864b4?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-timespent]: https://mobbin.com/screens/9cc7a829-7e52-4fba-a224-d18fba39c85e?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-rocket]: https://mobbin.com/screens/1ec5b4d3-3a0c-4c35-b5e5-d2faf18383c4?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
[mb-finch-home]: https://mobbin.com/screens/6a1c4b19-d870-48d7-9150-affb06a5d869?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp
