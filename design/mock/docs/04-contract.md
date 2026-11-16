# 04 · Contract for page agents (Phase 5)

> Phase 4 output · 2026-11-15 · branch `task/29-redesign-mock` · read with `04-system.md` (Arabic, the design system) and the home page code (`app/src/pages/home/`), which is the reference every page is measured against.
> Open `#gallery` in the built mock to see every shared component live, and `#index` for every registered screen.
> **Updated 2026-11-15 by the integration (Phase 5 merge):** the shared APIs changed here are marked «(دمج)». See `00-tools-ledger.md` § «الدمج».
> **Updated 2026-11-15 by the features round, Task 1 (shared foundation):** the new stores, types, routes, navigation and icons are in **§12**; lines changed elsewhere are marked «(مزايا)».
> **تحديث 2026-11-16 (المهمة 8، ختام جولة المزايا):** فُحص هذا الملف على الكود في commit `607991c` (وعلى `dist/mock.html` الموافق له)، وأي تعديل في `app/` بعده غير مغطّى هنا والصحيح الكود. صُحّحت السطور القديمة التي لم تعد صحيحة وعُلّمت «(تحقق 8)»، وأُضيف **§13** وهو وصف ما هو موجود الآن: المسارات وحالاتها الفرعية، والمخازن، والمكوّنات والخصائص التي أُضيفت في الجولة، والأيقونات، وأساليب التنفّس الأربعة، وواجهة جرس التأمل، ومرشّح الأهداف `active=1`. إن تعارض نص أقدم مع §13 فالصحيح §13.

## 0. The stack

| | Version | Notes |
|---|---|---|
| Vite | 8.3 | `app/vite.config.ts`, builds ONE file with `vite-plugin-singlefile` 2.3 to `design/mock/dist/mock.html` |
| React | 19.3 | `StrictMode` |
| TypeScript | 7.0 (native) | `strict`, `noUnusedLocals`, `verbatimModuleSyntax` (type imports must be `import type` / `type X`) |
| Tailwind CSS | 4.3 (`@tailwindcss/vite`) | the default palette is removed; only token colours exist |
| shadcn | CLI 4.23, style `radix-nova`, `rtl: true` | `radix-ui` 1.8 primitives; `tw-animate-css` |
| motion | 12.43 | `MotionConfig reducedMotion="user"` wraps the app |
| Fonts | Google Fonts only | Readex Pro (text), Nunito trimmed to digits (numbers). No other external request |

## 1. Folders: what you may touch

```
design/mock/app/src/
  tokens.css            ✗ controller only — every colour, size, radius, motion token
  index.css             ✗ controller only — Tailwind ↔ tokens mapping, base
  ui/                   ✗ controller only — the shared components (import from '@/ui')
  shell/                ✗ controller only — tab bar, rail, side panel, PageHeader, session bar, layers
  router/  mock/  App.tsx  main.tsx  components/   ✗ controller only
  data/mock.ts          ✗ controller only — ALL mock data (read it; do not edit)
  data/store.ts         ✗ controller only — live state + actions shared by every page
  pages/<your-group>/   ✓ YOURS: routes.tsx, your pages, your components, your CSS, mock-extra.ts
```

Groups and folders: `day` · `habits` · `tasks` (مزايا) · `goals` · `sessions` · `review-ask-settings`. (`home` is Phase 4's.)
Never edit another group's folder. If you need a change outside your folder (a new token, a fix in `src/ui`, a new icon, new mock data in `mock.ts`, a shell behaviour), **write it as a request in your report**; do not do it.

## 2. Registering a page and its sub-routes

Each group has `src/pages/<group>/routes.tsx`. The router finds every `routes.tsx` by glob (`import.meta.glob`), so nothing else needs editing. A placeholder for each of your pages is already registered; replace the `component` and keep the `id`/`path` unless you have a reason.

```tsx
// src/pages/habits/routes.tsx
import type { PageDef } from '@/router/types'
import HabitsList from './HabitsList'
import HabitDetail from './HabitDetail'

export const routes: PageDef[] = [
  { id: 'habits', path: 'habits', title: 'العادات', group: 'habits', nav: 'habits', order: 1, component: HabitsList,
    index: [ { label: 'العادات', to: 'habits' }, { label: 'العادات · المتأخرة', to: 'habits?status=late' } ] },
  { id: 'habits/detail', path: 'habits/:code', title: 'تفاصيل العادة', group: 'habits', nav: 'habits', order: 2,
    component: HabitDetail, index: [{ label: 'تفاصيل العادة', to: 'habits/read-20' }] },
]
```

`PageDef` (in `router/types.ts`):

| field | meaning |
|---|---|
| `id` | unique id |
| `path` | hash pattern without `#`: `habits`, `habits/:code`, `day/morning`. Static segments beat `:params` |
| `title` | Arabic title (document title, index) |
| `group` | your group |
| `nav` | which nav item is active: `home` `day` `focus` `breath` `meditate` `habits` `tasks` `goals` `review` `ask` `settings` or `null`. The phone tab follows: habits/tasks/goals/review → «التقدّم», focus/breath/meditate → «الجلسات» (مزايا) |
| `chrome` | `'full'` (default) · `'bare'` (name + connection only: the pairing page) · `'immersive'` (no tab bar/rail/side: a running session or breathing that owns the screen) |
| `aurora` | `'time'` (default, follows the time of day) · `'breath'` (the teal aurora of the breath board) · `'none'` |
| `hideAsk` | hide the «اسأل» capsule (the ask page) |
| `index` | entries in `#index` (each sub-state worth showing: `goals?view=timeline`) |
| `order` | order in the index |

**Routing rules.** Hash only: `#habits/read-20`, `#goals?view=table`. Never `location.pathname`, never `location.search`.
- Links: `<a href={hrefOf('habits/read-20')}>` or `<Link to="habits/read-20">` (from `@/router/router`), or `Button to="…"`.
- Code: `navigate('day/evening')`.
- Page state that belongs in the URL (02-ia §2.6: view, tab, filter, plan): read `query` and write with `setQuery({ view: 'tree' })` (no new history step).
- Your component gets `PageProps`: `{ params, query, setQuery }`.
- The day tab goes to `#day`; your `day` page decides (by time) whether to show morning or evening.
- Not found (دمج): any hash without a page renders the day group's designed page (`pages/day/NotFoundPage.tsx`, also at `#not-found`). It shows the asked hash, the way home (the primary) and three places.

**The «اسأل» layer** (review-ask-settings group): export `layers` from your `routes.tsx` — `export const layers = { ask: AskBody }` — where `AskBody({ onClose, mode: 'sheet' | 'drawer' })` is the content. The shell opens it from the header capsule (390: the round glass «اسأل» in the connection capsule, since «+» is the round button's default, §14.4; the round button itself in the toolbar's «اسأل» mode), `Ctrl+K` and `/`, as a full-height sheet (390) or a drawer from the end side (768, 1440). Same component on the `#ask` page.

## 3. Reading the mock's state

```tsx
import { useMock } from '@/mock/state'      // theme, size, pageState, time, round, glass, session, update
import { useLayout } from '@/mock/layout'   // 'phone' | 'tablet' | 'desk'
import { useDay } from '@/mock/day'         // time, clock '1:20', clockLong '1:20 مساءً', morningSaved, dayClosed, next
import { useStore, actions } from '@/data/store'
```

| You need | Use |
|---|---|
| The size class (structure: one column or two) | `useLayout()`. In CSS: `.app[data-layout="phone"] .hb-list { … }`. Never use viewport media queries for layout: in a 390 device frame inside a wide window the viewport is wide |
| Page state (normal / empty / loading / error / offline) | wrap areas in `<StateFrame skeleton={…} empty={…} offlineText="…">`; for branching, `useMock().pageState` |
| Time of day (morning 7:40, day 1:20, evening 9:10, Sunday 15 Nov 2026) | `useDay()` (`useMock().time` for the raw value) |
| Habits today (ticks, skips, values) | `useStore((s) => s.habitToday)` + `actions.tickHabit / untickHabit / addStep / skipHabit / unskipHabit / slipHabit / vacationHabit (code, habit?)`, and (مزايا) `actions.addMinutes(code, n, opts?)` (§12.5). (مزايا) A created habit no longer needs the `habit` argument: the store finds it in the live list (`data/habits.ts`). (دمج) Each takes an optional `habit` for one that is not in `mock.ts` (created in the editor). `untickHabit` restores what the row held before the tick (a partial «10 دقيقة» stays 10) and its «تراجع» re-ticks. `vacationHabit` marks «إجازة اليوم» with undo |
| Morning saved / day closed / mood | `useStore((s) => s.morningSaved)`, `actions.saveMorning(opts?)`, `actions.closeDay(mood?, opts?)`, `actions.setMood(n)`. (دمج) `opts = { text?, undo?, silent? }`: ONE toast per save with the page's words, its «تراجع» restores the store and then runs `undo`; `silent` saves without a toast (a deep link) |
| AI consent (دمج) | ONE source for the day's «اقتراح أولويات», the review, «اسأل» and the settings: `useStore((s) => s.aiConsent)` / `s.aiPersonal`, `actions.grantConsent(personal?)`, `actions.withdrawConsent()`, `actions.setConsentPersonal(b)`. Starts NOT given (`SETTINGS.ai.consented: false`), so the first AI request anywhere shows the consent once; then it is remembered for the session (the time-of-day reset keeps it) |
| A running session (shell bar) | `actions.startSession('focus' \| 'breath' \| 'meditate', title, plannedMinutes, { startedAt? })` (مزايا: `SessionKind`; a meditation past its time says «انتهت», never «+m:ss»), `actions.stopSession()`, `useStore((s) => s.session)` → `{ kind, title, startedAt, minutes, endsAt }`. (دمج) Past `endsAt` the bar counts the overflow up («+m:ss») and its link opens `#focus/session` / `#breath/session`; it never stops a session itself. The shell's own sync with the toolbar runs in layout effects, BEFORE any page effect, so a page may start a session or close the day at mount without a timeout |
| A toast with undo | `actions.toast('سُجّلت: …', { undo: () => … })` (the shell shows it above the tab bar or under the content) |
| Open ask / quick log | `actions.openAsk()`, `actions.openQuickLog()` |

Changing the time of day in the toolbar **resets** the day (`resetDay`) to that moment's data (it keeps the running session and the AI consent). Local UI state (the open view, the typed text) stays in your components with `useState`.
`window.__mock.routes()` (دمج) lists every registered page with its `chrome` and `index` entries; `tools/mockcheck.mjs --all` and `tools/mocksweep.mjs` iterate it.

## 4. Mock data

All data is in `src/data/mock.ts` (typed, exported). It already has: today and the cycle; 16 habits (+1 archived) with 3 groups, 4 kinds (`HabitKind`), periods day/week/month (دمج: `'month'` added), week strings, strength, streaks, their short names (`HABIT_SHORT`, دمج) and their state at each of the 3 moments; 12 outcomes O1–O12 with pace, sparkline and pace-line series; 26 goals with milestones, pending edits and edit log (مزايا: the tasks are `TASKS`, the extra milestones `MORE_MILESTONES`, the 60-day habit log is in `data/habits.ts`; §12); `CYCLE_PACE` (دمج: derived from the outcomes' lines, 18% against 19%); late items; due-soon; focus plans, the real app's TWO templates, durations, today, score, depth, hours, sessions, blocks (دمج: no paused sessions, the app has no pause); breath (تحقق 8: تغيّر في الجولة): خمسة أساليب ثابتة (`BREATH_METHODS`، وتفصيلها في §13.4، والخامس «التنهّد الدوري» في §14.1)، بلا `BREATH_RATES` ولا `BREATH_MINUTES` (حُذفا)، ونغمة واحدة (`BREATH_SOUND`)، والاختباران (`BREATH_TESTS`)، وعبارتا الأمان بنصهما الكامل لا يُختصران (`BREATH_SAFETY` و`BREATH_SAFETY_HOLD`)، و`BREATH_EVIDENCE_NOTE`، والفحص بعد الجلسة، والأسبوع; the WEEKLY breathing target `SETTINGS.targets.breathWeeklyMin` (دمج); mood words, today, week, 30 days, feelings; morning and evening entries (planned minutes 30/60/90/120/175), day context, «في مثل هذا اليوم», yesterday's draft, closed-day summary; review week and the journal days `JOURNAL_DAYS` (دمج, moods agree with `MOOD_30`); ask suggestions, scopes, answer with sources and days, consent, memory; settings (11 sections in 4 groups, targets, reminders, AI, device, shortcuts); sync; pairing; `habitHistory()` for heatmaps; `NOVEMBER_MARKS` for the calendar.
Group-only data stays in `pages/<group>/mock-extra.ts`; where a group's file names a shared fact (sessions' `BREATH_PATTERNS`, review's `TARGETS`, day's `PLANNED_MINUTES`), it is now DERIVED from `mock.ts`, never a second copy.

**If you need data that is not there:** put it in `src/pages/<group>/mock-extra.ts`, derived from or shaped like `mock.ts`, fake and neutral, and list it in your report so the controller folds it into `mock.ts`. Rules for any data: no real journals, health measures, names or plan codes; no prayer times or phrases tied to them (times are clock hours); western digits; the deep «why», mission and vision are placeholders in brackets, never invented words for the owner.

## 5. Tokens (names you will use)

Colours (Tailwind class or `var(--…)`): `bg` `surface` `surface-2` `surface-3` `hair` `ink` `ink-2` `ink-3` `line` `accent` `on-accent` `accent-soft` `hab` `hab-soft` `foc` `foc-soft` `moo` `moo-soft` `bre` `bre-soft` `late` `late-soft` `on-hue` `ring` `glass-pill`. Data hue on a container: the classes `t-hab` `t-foc` `t-moo` `t-bre` `t-late` `t-ink` set `--h` / `--hs` for everything inside (or the `hue` prop).
Type: `--fs-title` 26 / `--fs-title-desk` 32 / `--fs-h2` 22 / `--fs-h3` 17 / `--fs-card-h` 16 / `--fs-body` 15 / `--fs-label` 13 / `--fs-small` 12 (the floor) · numbers `--num-xl` 56 `--num-hero` 48 `--num-l` 34 `--num-m` 28 `--num-s` 20, class `.n` (Nunito, tabular) · outcome codes `<Code>` (Readex, LTR-isolated).
Space `--sp-1…12`, `--gutter` 16, `--gap-stack` 14 · radii `--r-card` 26 `--r-row` 20 `--r-field` 18 `--r-tile` 10 `--r-sheet` 34 `--r-panel` 30 `--r-pill` · `--hit` 44 · motion `--dur-1/2/3`, `--ease-out` · z `--z-*`.
Full list with values: `04-system.md` §1.

## 6. Components (`import { … } from '@/ui'`)

Every component is RTL: time runs right (oldest) to left (today) in every figure; back arrows point right; media icons are never mirrored. Text never takes a series colour.

| Component | Props (main) | Example |
|---|---|---|
| `Card` | `children, pad?: 'normal'\|'tight'\|'flush', hue?, to?, as?, className` | `<Card to="focus" hue="foc">…</Card>` |
| `CardHeader` | `title, sub?, icon?, hue?, level?: 2\|3\|4, chevron?, end?` | `<CardHeader icon="pulse" hue="foc" title="درجة التركيز" sub="أمس · تقدير" chevron />` |
| `Tile` | `icon, hue?, round?` | `<Tile icon="cal" hue="late" />` |
| `Button` | `variant: 'primary'\|'tonal'\|'quiet'\|'danger', size?: 'l'\|'m', icon?, wide?, loading?, to?, disabled` | `<Button variant="primary" icon="moon" to="day/evening" wide>إغلاق اليوم</Button>` — ONE primary per screen |
| `Why` | children: the reason a control is disabled, said once | `<Why>«حفظ» معطّل حتى يُكتب نص.</Why>` |
| `IconButton` | `icon, label (required), onClick?, to?, disabled?` | `<IconButton icon="back" label="الأسبوع السابق" onClick={prev} />` |
| `Badge` · `Kbd` · `Code` · `Num` · `NowTag` · `Dot` | small labels | `<Badge tone="late">3</Badge>` `<Code>O4</Code>` |
| `GroupHeader` | `title, level?, id?, children` | `<GroupHeader title="خلال اليوم"><NowTag/></GroupHeader>` |
| `Chips` + `Chip` | `label`; `on, onClick, disabled` | `<Chips label="المشاعر"><Chip on>رضا</Chip></Chips>` |
| `TextArea` · `TextField` | `label, hint?, error?` + native props | `<TextArea label="إنجاز اليوم" value={v} onChange={…} />` |
| `Disclosure` | `summary, note?, defaultOpen?` | `<Disclosure summary="دقيقة واحدة" note="اختياري">…</Disclosure>` |
| `Steps` | `total, done, label?` | `<Steps total={3} done={1} />` |
| `Banner` | `tone: 'err'\|'off'\|'info', action?` | `<Banner tone="err" action={<Button variant="quiet" icon="refresh">إعادة المحاولة</Button>}>…</Banner>` |
| `Skeleton` | `w?, h?, round?, card?` | `<Skeleton h={68} style={{ borderRadius: 20 }} />` |
| `StatNumber` · `Stats` | `value, unit?, label, hue?, decimals?, animate?, align?, size?` | `<Stats><StatNumber value={74} unit="%" label="نسبة الإنجاز" hue="hab" /></Stats>` (counts up once: Magic UI number-ticker) |
| `RingTrio` | `items: { key, label, hue, value 0–100\|null, figure, unit, spoken, to? }[]`, `big?` | home |
| `Ring` · `BigRing` · `DuoItem` | `value, hue, size?` · `figure, caption, spoken, children` | `<BigRing value={72} hue="hab" figure="72%" caption="معدّل نوفمبر" spoken="…"><DuoItem …/></BigRing>` |
| `Dial` · `Trip` | `value, max?, big?, label, unit?` · `items, column?` | `<Dial value={72} big label="درجة التركيز 72 من 100" />` |
| `SegBar` | `value, hue?, icon?, caption?, spoken, inset?` | `<SegBar value={74} caption="آخر 7 أيام" spoken="…" />` |
| `LevelBars` | `rows: { label, pct, dur, hue }[]` | `<LevelBars rows={FOCUS_DEPTH} />` |
| `TrendCard` · `Sparkline` | `code?, title, value, valueNote?, status, hue, spark, to?, compact?` | goals grid |
| `WeekStrip` | `days: { iso, short, day, pct, today?, future? }[], hue?, selected?, onSelect?` | review, habits |
| `WeekGrid` · `WeekGridLegend` | `days: number[], rows: { code, name, icon, hue, week }[]` (week chars: 1 0 - p t s), `today?: number \| null` (دمج: the index of today, default the last; `null` for a week that is over). The corner header stays in the grid flow (it shifted every column before) | habits |
| `MonthCalendar` · `CalendarLegend` | `marks` (2 all · 1 some · 0 none · -1 outside the cycle / not scheduled), `year?, month?, today?, hue?, onSelect?, selected?, words?` · legend `words?, hue?`. (دمج) `words: Partial<CalendarWords>` = `{ full, part, none, off, pending, future }` (defaults «كل العادات / بعضها / لا شيء / خارج الدورة / لم يكتمل بعد / لم يأتِ»); one habit passes `{ full: 'منجزة', part: 'جزء من الهدف', none: 'لم تُنجز', off: 'غير مجدولة' }` to both | `<MonthCalendar marks={m} words={W} /><CalendarLegend words={W} hue="hab" />` |
| `PillBars` | `values, labels, hue?, max?, unit?, spoken` + (تحقق 8) `today?: boolean` (افتراضياً `true`: يحيط آخر عمود بحلقة «اليوم»؛ `false` لأعمدة أيام الأسبوع لأن آخرها السبت)، و`target?: { at, label }` (خط الهدف المتقطّع `.pbars-tl` عند `at` بمقياس القيم وبكلمته) | mood؛ أسبوع التأمل (`hue="bre"`)؛ «أيام الأسبوع» و«آخر الفترات» في تفاصيل العادة |
| `Heatmap` | `weeks: number[][], spoken` | `<Heatmap weeks={habitHistory()} spoken="…" />` |
| `RangeMeter` | `value, required, spoken` | goal pace |
| `PaceLines` | `actual, required, labels?, hue?, height?, spoken` | goal detail, review (the two pace lines). (دمج) The viewBox follows the container's measured width, so labels stay 12px and lines keep their weight at any width; no width cap needed. The outer labels hug the edges |
| `StreakDots` | `done, today: 'done'\|'due', total?, hue?, spoken` | evening journal |
| `HabitRow` | `habit, today, late?, onTick, onUntick, onStep, onSkip, onUnskip, onSlip, linkTitle?, compact?, disabledNote?` + (تحقق 8) `dense?, shortTitle?, extraAction?: { to, label, icon }` | home; the five states come from `today.state`. (مزايا) `linkTitle` يجعل الصف كله هدف نقر يفتح التفاصيل، وأزراره (التأشير و`+n` و«تخطي» والانزلاق والتراجع) فوق الرابط وتعمل دون تنقّل، واسم الرابط ينتهي بـ«· فتح التفاصيل»؛ والسجل السريع لا يمرّر `linkTitle`. `extraAction` رابط أيقونة واحد (44) قبل «تخطي»، واسمه `${label}: ${habit.title}`، ويُخفى في `compact` وفي صف `disabledNote` (§13.3) |
| `MoodFaces` · `Face` | `value, onChange, label?, size?, disabled?` (radiogroup, arrows) | evening, mood sheet |
| `BreathOrb` | `live?, method?: Pick<BreathMethod, 'inhale'\|'exhale'\|'perMinute'>, big?, label?` (breathes at the method's ratio; still under reduced motion) | (تحقق 8) المعرض وحده؛ صفحة التنفّس تستعمل `PacedOrb` المحلية (§13.4) لأن الكرة المشتركة لا ترسم الحبس |
| `PatternRow` | `method, selected?, onSelect?` (radio) + (الموجة الأخيرة) `extra?: ReactNode` (بعد الاسم، مثل «مقترح لهذه الساعة»)، و`details?: ReactNode` (أسطر تحل محل سطر الملاحظة الواحد؛ عندها الاسم هو تسمية الصف والأسطر وصفه، `aria-labelledby` و`aria-describedby`)، و`className?` | المعرض (الأسلوبان بلا حبس)، وصفحة التنفّس: `MethodCard` في `BreathPage.tsx` صار غلافاً لـ`PatternRow` بـ`details` (متى يُستعمل، والوتيرة، والمدة، وقوة الدليل، وتحذير الحبس)، فالأسهم والمظهر من المكوّن المشترك وحده. غلّف القائمة بـ`role="radiogroup"` |
| `Segmented` | `label, options: { id, label, icon?, to?, disabled? }[], value, onChange?, layout?: 'fill'\|'fit'\|'scroll'` | morning/evening, 7/30 days, goal views and settings tabs on a phone, the forms' choices (gate B: `wrap` is gone; `scroll` is one row that scrolls sideways, fills the row when there is room, fades the edge that hides more, and scrolls the chosen option into it once the fonts are in) |
| `Switch` (دمج) | `label, checked, onChange, disabled?, hint?, stateWord?, boxed?, hideLabel?, hue?` — `role="switch"`, the whole row is the button; `hint` is described-by; `stateWord` adds «مفعّلة/متوقفة»; `boxed` is the solid 60px line (evening «دقيقة واحدة»); `hideLabel` is the track alone with the label spoken (a list row) | `<Switch boxed label="دقيقة واحدة" hint="…" checked={v} onChange={set} />` |
| `Slider` · `MinutesSlider` (دمج) | `label, value: number \| null, min, max, step?, onChange, valueText, display?, unsetText?, onClear?, ends?, hue?` · `MinutesSlider: label, value, min, max, onChange, hue?` — filled from the start side; `value: null` is unset (no handle, striped track) and a pointer down sets it; `minutesWord(n)` gives «دقيقة واحدة / دقيقتان / 5 دقائق» | evening scales (unset until chosen). (تحقق 8) لا استعمال لـ`MinutesSlider` في التنفّس بعد الآن (المدة ثابتة)؛ يستعمله «مدة أخرى» في صفحة التأمل، من 1 إلى 30 (`MEDITATE_MIN_MINUTES` و`MEDITATE_MAX_MINUTES`) |
| `GlassButton` · `GlassCapsule` | `icon, label, onClick?, to?` + (تحقق 8) `className?, pressed?: boolean` (زر تبديل: `aria-pressed`) · `items` | headers over colour؛ `pressed` لمفتاح صوت الجرس في جلسة التأمل |
| `ToastView` | `text, onUndo?, onClose?, tone?` | use `actions.toast()` instead in pages |
| `BottomSheet` · `Drawer` · `Dialog` · `ConfirmDialog` | `open, onOpenChange, title, description?, footer?, full?` · `consequence, confirmLabel, onConfirm` | indicator dialog/sheet, pending edits drawer/sheet, consent, memory reset |
| `StateFrame` · `usePageState` | `skeleton, empty?, errorText?, offlineText?, staleText?, state?` | every data area |
| `Icon` · `BrandMark` | `name: IconName, size?: 'xs'\|'s'\|'m'\|'l'` | the only icon set (Phase 6: lucide and class-variance-authority uninstalled, shadcn moved to devDependencies). (تحقق 8) أُضيفت في الجولة ست أيقونات: `seated` و`tasks` و`unlink` و`pin` و`note` و`bell-off` (§12.7 و§13.5) |
| `RollingNumber` (React Bits CountUp) | `to, from?, mode: 'count'\|'roll', duration?, trigger?` | the focus timer; wrap it in an LTR element (`.ltr`) or the digits reverse |
| `TransitionPanel` (Motion Primitives) | `activeIndex, variants?, transition?, children[]` | morning/evening steps; reverse the x direction for RTL (enter from the left: `x: -24`) |

From `@/shell`: `PageHeader` (`title, meta?, back?, crumbs?, actions?, phoneEnd?`) — **the first element of every page**, it carries the one `<h1 id="page-title">` the `<main>` is labelled by; on a phone it adds the connection pill + settings, or a round back button with `back` (gate B: with `back` the back button and the capsule share the first row and the title takes the whole width under them, `.ytop.has-back`); on tablet/desk it adds breadcrumbs (`crumbs`), the running session bar, the «اسأل» capsule, and your `actions`. Also `ConnPill`, `AskCapsule`, `useConnection`, `QuickLogList`.

## 7. Rules

1. **No colour outside tokens.** No hex, rgb, hsl or named colour in your files. Tailwind colour classes exist only for token names. If a colour is missing, request a token.
2. **No edits to `src/ui`, `tokens.css`, `index.css`, the shell, the router, `mock.ts`, `store.ts`.** Request instead. If you need a component that does not exist, build it in your folder from the shared ones and tokens, and name it in your report.
3. **Use the shared components; never a substitute.** No other icon set, no shadcn component dressed differently, no new card or button style.
4. **Glass only on the floating control layer** (`.glass` is for buttons over content, sheets, drawers, toasts — the shell already has the rest). Cards are solid.
5. **One primary button per screen**, and it is the next step.
6. **Arabic, RTL, no gendered address** (verbal nouns or passive: «بدء»، «متخطاة»؛ not a verb that reads as first or second person such as «تُخطّيت»), no prayer times, western digits, outcome code always beside its name.
7. **No feature removed or added.** Every row of `02-ia.md` §2.7 for your pages has a place. (تحقق 8) استثناء واحد معلَن: جولة المزايا أضافت N1 إلى N6 وحذفت من التنفّس ما طلب عبدالله حذفه (الوتيرة والمدة والنغمة القابلة للضبط)، بحكم R16 في المواصفة. صفوفها في `02-ia.md` §2.7، ولا ميزة أخرى تُضاف أو تُحذف.
8. **Accessibility:** text 4.5:1 on its real surface in both modes (the tool measures it), focus ring visible, targets ≥ 44, text ≥ 12, keyboard reaches everything, reduced motion respected, figures have a spoken sentence (`spoken`/`aria-label`), state never by colour alone.
9. **CSS class names:** put page CSS in `src/pages/<group>/<group>.css` imported by your page, prefix your classes (`dy-` day, `hb-` habits, `gl-` goals, `ss-` sessions, `rv-`/`as-`/`st-` review/ask/settings). Never name a class like a Tailwind utility (`ring`, `block`, `hidden`, `flex`, `grid`, `container`, `border`, `shadow`).
10. **Layout by `useLayout()`**, never by viewport media queries.
11. **Mock data only**, from `mock.ts` (or your `mock-extra.ts`).
12. Do not `git commit` or push. Do not touch `web/`, `api/`, `openapi/`, `contracts/`, any server, n8n or Notion.

## 8. Build and screenshots

```bash
cd design/mock/app
npm install                         # once (node_modules is ignored by git)
npx tsc -b                          # types only
MOCK_OUT=../dist-habits npm run build   # YOUR build, to design/mock/dist-habits/mock.html (ignored by git)
npm run build                       # the controller's build → design/mock/dist/mock.html (committed)
```
Parallel agents: **always build to your own `MOCK_OUT`** (`../dist-day`, `../dist-habits`, `../dist-goals`, `../dist-sessions`, `../dist-ras`) so builds do not overwrite each other, and pass `--file` to the tools.

```bash
# screenshots + overflow + rendered contrast, 3 sizes × 2 schemes, one route and state:
node design/mock/tools/mockshot.mjs --file design/mock/dist-habits/mock.html --route habits \
     --out design/mock/shots/habits/list [--sizes 390,768,1440] [--schemes dark,light] \
     [--state normal|empty|loading|error|offline] [--time morning|day|evening] [--round plus|ask] (default plus) \
     [--glass live|solid] [--session] [--update] [--full] [--click ".selector"] [--wait 600] [--motion]
# → PNGs <out>-<size>-<scheme>.png (+ -full.png) and JSON: horizontalOverflowPx, scrollOverflowPx,
#   contrastFailures (+ sample), textUnder12, errors.  --full also checks contrast of the whole page.

# shell smoke test + keyboard reach on your route (tab bar, round button, primary action):
node design/mock/tools/mockcheck.mjs --file design/mock/dist-habits/mock.html --route habits
# (دمج) every registered route and sub-state; SKIP (with its reason) where a check does not apply:
node design/mock/tools/mockcheck.mjs --all [--routes habits,goals] [--json out.json]
# (دمج) every route × 390/768/1440 × dark/light + the four non-normal states at 390/768/1440 in both schemes (تحقق 8: the defaults since Phase 6, م-17):
node design/mock/tools/mocksweep.mjs [--routes …] [--concurrency 6] [--full] [--out …]   # → design/mock/shots/sweep/*.png + summary.json
# (تحقق 8) --full also takes the tall full-page shot and checks its contrast. «--routes goals» matches goals, goals?… and goals/…; «=goals» only the bare «goals» (no such entry: use «goals»). With other agents running, use --concurrency 2 (at 4 Node ran out of memory).

# the approved board's artboards at real size, to compare side by side:
node design/mock/tools/artboard.mjs phone 2 /tmp/board-habits.png dark   # phone: 0 home · 1 evening · 2 habits · 3 breath
node design/mock/tools/artboard.mjs desk 1 /tmp/board-goals.png dark     # desk: 0 home · 1 goals
```
In the browser, `window.__mock.set({ size: 390, theme: 'light', pageState: 'offline', time: 'evening', round: 'plus', glass: 'solid', toolbar: 'off', tall: true })` drives everything; `__mock.go('habits/read-20')` navigates; `__mock.reset()`. The `shots/` folder is ignored by git; a tall screenshot taller than 2000px should be looked at in crops.

## 9. Checklist before handing over (every item yes)

- [ ] `npx tsc -b` and `MOCK_OUT=../dist-<group> npm run build` succeed.
- [ ] Every page of your group from the brief's §2.4 table exists, registered, with `index` entries for its sub-routes/views/states.
- [ ] `mockshot.mjs` on every page: 390, 768, 1440 × dark, light; and each of the 5 page states at 390 at least. **You looked at the PNGs.**
- [ ] `horizontalOverflowPx` and `scrollOverflowPx` are 0 at 390. `contrastFailures` 0 (normal and `--full`) in both schemes. `textUnder12` empty. `errors` empty.
- [ ] The primary task of each page is visible without scrolling at 1440×900 and 390×844 (`02-ia.md` §4).
- [ ] One `.btn.primary` per screen state; it is the next step.
- [ ] `mockcheck.mjs --route <your page>` passes (keyboard reaches the tab bar, round button and your primary action).
- [ ] The core interactions of the brief §2.4 work on mock data (tick/skip/undo, write and save the journal, choose mood, start/stop a timer, the orb moves, ask opens with a ready question, goal views switch).
- [ ] Each page compared side by side with the nearest board artboard (`artboard.mjs`) and its shapes match the board's language.
- [ ] `grep -nE "#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(" src/pages/<group>` returns nothing (no colour outside tokens).
- [ ] No file outside `src/pages/<group>/` changed (`git status`).
- [ ] Report: pages built, components you created locally, requests to the controller (tokens, ui fixes, icons, mock data), open questions, and anything you could not do.

## 10. Things to know (not obvious from the code)

- **The device frame.** With the toolbar's size at 390/768/1440 the app is drawn in a scaled frame inside the window; `position: fixed` inside the app is relative to the app box (it has a transform), so sheets, toasts and your sticky bars stay inside the frame. Use `position: absolute`/`sticky` relative to the app, and `useLayout()` for structure.
- **Scrolling** happens in `.app-scroll`, not the document. Sticky elements stick inside it. A sticky save bar on a phone must sit above the tab bar: `bottom: calc(var(--tabs-bottom) + var(--tabbar-h) + 14px)` (the board's evening save is a glass panel there).
- **Bottom padding** of a phone page is already 170px (220 with a session bar) so content clears the tab bar.
- **Glass over colour:** the aurora is fixed at the top; text on glass is always `--ink`, never `--ink-2`.
- **`+5`, `+1` and any number with a sign** must be LTR-isolated (`.ltr` or `direction: ltr`), or it renders «5+».
- **Habit row titles may wrap to two lines** (clamped) in a normal row: the row has the four actions of the app (check, +n, skip, undo). The dense row of the phone home is one line with the short name (`HABIT_SHORT`), the full title in its spoken name and `title`. Sub-lines stay one line, except a late row's impact sentence, which wraps.
- **Home first screen at 390 shows the six rows of the current group** (Phase 6): `RingTrio dense` (86px rings in a tight card), `HabitRow dense shortTitle` (60px, one line, the board's row), and a one-line date meta. Measured with `tools/review/fold.mjs`: 6 of 6 at 390×844 in the day, in both themes and in «+» mode.
- **Number tickers** start at 0 and count up once; screenshots use reduced motion (the tool's default) to get final values.
- **Keyboard shortcuts already taken:** `Ctrl+K`, `/` (ask), `G` then `H`/`D`/`A`/`T`/`O` (مزايا: `T` = المهام), `N` (quick log on tablet/desk), `Escape` (layers), `Alt+Z` (undo the toast on screen, Phase 6). The single-key ones can be turned off by the user (`singleKeys`). Do not bind them.
- **`StateFrame` empty state** shows only when you pass `empty`; otherwise the content renders (use it for areas that cannot be empty).
- **The connection word** («متصل» / «بلا اتصال · n بانتظار الإرسال») comes from the shell; do not repeat it in the page except in an offline banner that states the effect on your page.
- **A sticky bottom bar** (a save panel, a composer) carries `data-dock` (دمج). While a toast shows, the shell lifts the floating layer 10px above the highest dock in view, at every size, so «تراجع» never covers «حفظ»; the tab bar stays below both.
- **«اسأل» on a page without its layer** (دمج): on `#ask` (`hideAsk`) `Ctrl+K`, `/` and the round button move the focus to the page's own field (02-ia §2.1); the bare pairing page ignores them.
- **Links that start a favourite** (دمج): `#focus?plan=<id>&start=1` starts it at once (the home page's next step, its favourite chips, the morning's save button), one tap as in 02-ia §3 task 3.
- **`hrefOf('settings#profile')`** is not supported (one `#` only): use `settings?section=profile` and scroll to the section yourself.

## 11. Phase 6 · review and fix round (2026-11-15)

The three Phase 6 reviews (`06-review-code.md`, `06-review-a11y.md`, `06-review-design.md`) were fixed in one round; the table of every finding is in `06-review.md` § «جولة الإصلاح». What changed for anyone writing a page:

**New shared pieces (`@/ui`)**

| Piece | Props | Use |
|---|---|---|
| `countWord(n, noun, gram?)` · `minutesWord(n, gram?)` · `NOUNS` · `MONTHS` · `WEEKDAYS` (`ui/words.ts`) | `noun`: دقيقة، ثانية، ساعة، يوم، أسبوع، جلسة، مرة، بطاقة، عادة، تذكير، مخرج، هدف، محطة، مصدر، أولوية، نفس، تسجيل، بند، سطر، صف · `gram: 'nom' \| 'acc'` | every counted noun: «يوم واحد، يومان، 3 أيام، 11 يوماً»; `'acc'` for a duration or an object («بدء تركيز دقيقتين»). The four local `minutesWord` and three month lists are gone. A caption under a big number names the measure («الأيام الكاملة») instead of counting it |
| `useReducedMotion()` (`ui/hooks.ts`) | — | the live preference (sessions and `StatNumber` share it) |
| `Select` | `label, optional?, hint?` + native select props; children are `<option>` | the one choice list (the day's chevron field style); replaces `dy-select`, `hb-select` and the raw select of the focus plan form |
| `SaveDock` | `label, line?, className?, children` | the sticky glass save panel (board: radius `--r-panel`, padding 10 10 8), with `data-dock`; the day's `SaveBar` and the habit editor use it |
| `CheckMark` | `done, size?: 's'\|'m', hue?, label?, onClick?, disabled?` | the one «done» mark (the habit row's circle) for milestones and tasks; a button with `onClick` (name fixed, state in `aria-pressed`), a drawing without |
| `announce(text)` (from `StateFrame.tsx`) | — | says a short status once in the shell's polite region (`[data-announce]`) |

**Changed APIs**

| Component | Change |
|---|---|
| `Button` | with `to` it now keeps `onClick`, `aria-*`, `id`, `title` and `data-*` on the link (they were dropped silently) |
| `Switch` | with `hideLabel`, `label` must be a string (typed); it is the whole name, the state is `aria-checked` alone (no «مفعّلة: …» in the name) |
| `Skeleton` | `shape?: 'card'\|'row'\|'field'\|'item'\|'line'\|'pill'\|'round'` from the radius tokens; no inline `borderRadius` anywhere |
| `HabitRow` | `dense?` (60px, one-line title), `shortTitle?`; the check's name is fixed «تأشير: …» and its state is `aria-pressed`; «+n» says «إضافة 5 دقائق»; a linked title's target covers its whole text column |
| `RingTrio` | `dense?` (86px); each cell is a `listitem` holding a real link (`hrefOf`) |
| `WeekStrip` | a day may carry `word` (spoken instead of «n% منجز»: an abstain day says «نظيف» or «انزلاق») |
| `MonthCalendar` | a choosable calendar is an ARIA grid: one Tab stop, arrows (left = next day in RTL), Home/End; columns are headers; each day says «الأربعاء 11 نوفمبر: …» |
| `StateFrame` | `onRetry?` (default: the mock's page state back to normal), `emptyLevel?` (default h2), `empty.title` may be a node; loading is announced once in the shell's live region |
| `BottomSheet` · `Drawer` · `Dialog` | on open the focus goes to an element marked `data-autofocus`, else to the first control when it is a field or a segmented choice, else the close button; on close it returns to the element that opened the layer (or the page title) |
| `ToastView` / `ToastHost` | the clock stops while hovered or focused; «تراجع» has `aria-keyshortcuts="Alt+Z"`; a toast lives 10 s after a key press, 5 s after a pointer |
| `PatternRow` | one Tab stop in its `radiogroup` (roving), arrows move and choose |
| `MoodFaces` | Home = 1, End = 5, Up/Down as Right/Left; the first arrow from «not chosen» picks 1 |
| `Code` | `lang="en"` |
| `Disclosure` | the summary wraps: the note goes under the name when both do not fit (no overlap at 768) |

**Shell and store**

- `actions.pauseToast(id)`, `resumeToast(id)`, `undoLast()` (Alt+Z), `setSingleKeys(on)`; state `singleKeys` (the single-key shortcuts «/», «G»…, «N» can be turned off in settings › «هذا الجهاز»; Ctrl+K, Escape and Alt+Z stay).
- After a navigation the focus moves to `#page-title` (the h1 has `tabIndex={-1}`); do not move it yourself.
- `--dock-h` is measured from the tallest `[data-dock]` and sets the scroll padding of `.app-scroll`; a focused field is also scrolled above the dock and the tab bar. Every sticky bottom bar must carry `data-dock` (`SaveDock` does).
- In «+» mode on a phone (the default since 2026-11-16, §14.4), «اسأل» is a round button inside the connection capsule of the header (every full-chrome page that has the ask layer).
- `.page` is `grid-template-columns: minmax(0, 1fr)`: a child never widens the column past the screen (reflow at 320). A page's own grids should do the same.

**Tokens**

`--fs-ui` 14, `--fs-sub` 12.5, `--fs-lead` 19 (all `--fs-*` in `rem`), `--r-item` 16, `--r-inner` 14, `--foc-mid` (the one derived colour), `--p-au-*` (the aurora moved to the primitive layer). Use them instead of literals.

## 12. Features round · the shared foundation (Task 1, 2026-11-15)

> Plan: `docs/plans/2026-11-15-features-round.md`. Research: `docs/research/habits-tasks-goals.md` §4, `meditation.md` §4.1 and §4.7, `feature-coverage.md` A8. Rulings R1–R16 in the spec (§3).
> Tasks 2–7 build on this section. **For their core work they do not edit `src/data`, `src/shell` or `src/ui`**: everything below is reached through the stores, selectors, actions, routes and icons listed here. A need outside it is written in the task's report.

### 12.1 Who owns what in this round

| Task | Folder it owns | Reads from Task 1 |
|---|---|---|
| 2 Breathing | `pages/sessions/Breath*`, `sessions/mock-extra.ts` (breath parts) | `actions.startSession('breath', …)`, `actions.addMinutes` |
| 3 Meditation | `pages/sessions/Meditate*` (new), `sessions/routes.tsx` (the two meditate entries) | routes §12.6, `SessionKind 'meditate'`, `actions.addMinutes`, icon `seated`, `info`, `bell` |
| 4 Tasks page | `pages/tasks/*` (the placeholder in `routes.tsx` was replaced; تحقق 8) | `data/tasks.ts` §12.3, icon `tasks`, `note`, `LateKind 'task'` |
| 5 Habit detail | `pages/habits/*` | `data/habits.ts` §12.2 (log, rates, back-fill, cue), `data/links.ts` (the goal link) |
| 6 Under a goal | `pages/goals/*` | `data/links.ts` §12.4, `data/tasks.ts`, icons `link`, `unlink` |
| 7 Home | `pages/home/*`, the three gap files | `useActiveGoals` §12.4, `todayTasks` / `overdueTasks` §12.3, icon `pin`. **Done (Task 7):** home, `goals/DueView.tsx`, `goals/HorizonsView.tsx` and `day/EveningForm.tsx` read the live habits (§12.9). (تحقق 8) لا قارئ ثابتاً بقي: `PLAN_HABITS` صار `planHabits(list?)` في `sessions/mock-extra.ts` ويقرأ عادات المدة الحية (§12.10) |

Every store below is a tiny `useSyncExternalStore` store like `data/store.ts`: not persisted, one toast with «تراجع» per change, and each action takes `opts = { text?, silent? }` (`text` replaces the toast's words, `silent` leaves the toast out). **«تراجع» puts back only the row(s) its action changed** (review round 1): a deleted task returns at its old place; the bulk move restores exactly the tasks it moved; a link, an entry or a note restores that one habit or day; a goal's status set to «منجز» or «متوقف» releases its pin, and its «تراجع» (or «إلغاء التعديل») puts the pin back at its old place unless five are pinned since. **The shell shows ONE toast at a time** (corrected in the final review wave; this line said «two toasts alive» before): a newer toast replaces the older one and takes its «تراجع» away, so an action can never be undone after a newer action of another feature, and `Alt+Z` undoes the toast on screen only. A `use…(select)` selector must return a stable value: a field of the state, `s => s`, or one of the selectors of the file that say «stable per state»; filter or sort inside `useMemo`, or use the ready hooks.

### 12.2 `data/habits.ts`: the live habit list and the 60-day log

The habit list moved here from `pages/habits/hb-store.ts` (which now delegates to it), so home, the goal page, the quick log and the link store read **one** list: a habit created «من هذا الهدف» appears under that goal at once (the static-`HABITS` defect of the research §1.2 is fixed).

| Export | Signature · meaning |
|---|---|
| `liveHabits(s?)` · `useLiveHabits()` | `Habit[]`: mock.ts `HABITS` with the editor's edits, then the created habits; no archived. Stable per state. The `streak` / `bestStreak` of a daily habit are read from the log, so a back-filled day changes them everywhere |
| `allHabits(s?)` · `findHabit(code, s?)` · `isCreatedHabit(code)` | the live list plus the archived habit |
| `useHabits(select)` · `getHabits()` | the state `{ edits, created, entryEdits, notes }` |
| `HabitEntry` | `{ habit, iso, state: EntryState, value?, note?, at? ('HH:mm', 24 h), pending? (today only) }` |
| `EntryState` · `ENTRY_WORD` | `'done' \| 'partial' \| 'skipped' \| 'vacation' \| 'missed' \| 'slip'` → «منجزة، جزء من الهدف، متخطاة، إجازة، فائتة، انزلاق» |
| `HABIT_LOG_SEED` | the seeded log of every habit (oldest first): every scheduled day from the habit's start, at most 60 days back, to yesterday |
| `habitLog(code, s?)` | past entries **newest first**, with the back-filled days and notes. Never today. Stable per state |
| `todayEntry(code, today[code], s?)` | today's row of the shared store as an entry (or null): today is never duplicated in the log |
| `entryOn(code, iso)` | one past day's entry |
| `isScheduled(h, iso)` | the habit's schedule: a daily habit every day, or every N days (today's parity) when its `schedule` says «كل يومين» / «كل n أيام»; a weekly or monthly habit any day (a day without an entry is just a day without a session, never «فائتة»). The seed still logs the weekly habit on alternate days (its week string) |
| `streakOf(h \| code, s?, today?)` | done days back from yesterday (a skip or a holiday neither counts nor breaks), +1 when `today` is passed and done; weekly habits keep their stored weeks. **One rule for every streak on screen (final review wave):** always pass today's store row, `streakOf(h, s, habitToday[h.code])`, so today counts once it is done (as `rateOf` counts today once logged). The meditation week, the habit detail (its strength card and totals), the goals tree and the gallery all call it; the live list's `h.streak` is the run through yesterday, the seed's input, and is never shown |
| `bestStreakOf(h \| code, s?, today?)` | the longest run (shown as `max(streakOf(…), bestStreakOf(…))`, with today's row passed to both) |
| `rateOf(h \| code, 7 \| 30 \| 'cycle', s?, today?)` | `{ pct \| null, done, due }`: skipped and holiday days are left out; the cycle starts 31 October; today counts once logged |
| `weekdayRates(h \| code)` | 7 numbers (Sunday first) or null: «أقوى يوم … وأضعفه …» |
| `entryCounts(h \| code, s?, days?)` | `Record<EntryState, number>`: «منجزة 12 · متخطاة 1 · إجازة 1 · فائتة 2» |
| `monthMarks(h \| code, year, month)` | `MonthCalendar` marks for one habit (2 done, 1 part, 0 not done, -1 off), up to yesterday |
| `totalOf(h \| code)` · `dayPct(h \| code, iso)` | the sum since the start; one day's % |
| `canBackfill(code, iso)` | `{ ok, why? }`: the last **7** days only (R10), not today, not before the start, a scheduled day, not archived; `why` is the `Why` sentence |
| `habitActions.setEntry(code, iso, entry: EntryInput, opts?)` | `EntryInput = { state, value?, note?, at? }` (no `pending`: that is today's store row). Adds or changes a past day (false when `canBackfill` says no); a note left out is KEPT. Toast «حُفظ السجل: 12 نوفمبر» |
| `habitActions.clearEntry(code, iso, opts?)` | the day reads «فائتة» again |
| `habitActions.setNote(code, iso, note, opts?)` | a note (≤ `NOTE_MAX` 300) on any day up to today, today included |
| `habitActions.setCue(code, cue)` | `Habit.cue` «بعد…» (free text, optional, new field) |
| `habitActions.saveHabit(h, isNew)` | the editor's save (hb-store calls it) |
| `BACKFILL_DAYS` 7 · `HISTORY_DAYS` 60 · `entryDay(iso)` «12 نوفمبر» · `daysAgo(n)` | |

**The seed agrees with what the pages already show.** The last six days of every habit are its week string; the older days are chosen so `streak` (the run through yesterday) and `bestStreak` come out as stored; the habits page's adherence, totals and a daily habit's «آخر 8 فترات» (`pages/habits/mock-extra.ts`) are now read from the log. To make that possible, nine stored streaks were corrected to what their week strings allow (§12.8) and seven habits start 16 September (their streaks need the days).

### 12.3 `data/tasks.ts`: the one-time tasks (N3)

`Task` (in `mock.ts`): `{ id, title, due?: ISO day (undefined = بلا موعد), estimateMin?, goalRef?, note?, done, doneAt?: ISO day, createdIso, pending? }`. No priority, repeat, subtasks or reminder (R11); a task may be free (R7). Seed `TASKS` (14): the six goal tasks moved in (`t-1`, `t-2`, `t-3` on `g-o4-1`; `t-o6-1`, `t-o6-2` on `g-o6-1`; `t-o3-1` on `g-o3-1`) plus 2 overdue (`t-late-1` on `g-o3-3`, `t-late-2` free), 3 today, 4 upcoming (tomorrow, this week ×2, later), 2 without a date, 3 done (one today). `Goal.tasks` no longer exists.

| Export | Meaning |
|---|---|
| `useTasks(select)` · `getTasks()` · `useAllTasks()` | the state `{ tasks }` |
| `overdueTasks(list?)` · `todayTasks` · `upcomingTasks` · `noDateTasks` · `doneTasks` (30 days, newest first) · `openTasks` | the sections |
| `taskBuckets(list?)` · `useTaskBuckets()` | `{ overdue, today, upcoming, nodate, done }` |
| `tasksOfScope(scope, list?)` · `scopeOf(task)` | `TaskScope = 'today' \| 'upcoming' \| 'nodate' \| 'done'`; «اليوم» = overdue then today |
| `tasksOfGoal(ref, list?)` · `useTasksOfGoal(ref)` · `tasksByGoal(list)` | by goal (`Map`, key `''` = «بلا هدف», last) |
| `TASK_SCOPES` · `TASK_ESTIMATES` [15, 30, 60, 90, 120] · `DUE_CHIPS` (اليوم، غداً، هذا الأسبوع = Saturday 21، بلا موعد) · `TASK_TITLE_MAX` 200 · `TASK_NOTE_MAX` 500 | |
| `dayFromToday(n)` · `daysFromToday(iso)` · `findTask(id)` | |
| `taskActions.add(input: TaskInput, opts?) → id` | `TaskInput = { title, due?, estimateMin?, goalRef?, note?, pending? }` (never id, createdIso, done, doneAt). An empty title adds nothing and returns `''`. «أُضيفت مهمة: …» |
| `taskActions.edit(id, patch: TaskPatch, opts?)` | `TaskPatch` = the same fields, all optional. An empty title is refused (nothing changes); the note is clamped to 500. «حُفظت المهمة: …» |
| `taskActions.toggle(id, opts?)` | done with today's `doneAt`, or open again; offline → `pending` («حُفظت على هذا الجهاز: …») |
| `taskActions.moveDate(id, due?, opts?)` · `taskActions.moveOverdueToToday(opts?) → n` | «نُقلت إلى اليوم: مهمتان» |
| `taskActions.setGoal(id, ref?, opts?)` | link or free |
| `taskActions.remove(id, opts?)` | delete with «تراجع» (R9): it comes back in its place |

The goal page reads this store through `UnderGoalCard` (`pages/goals/UnderGoal.tsx`: `TaskRow` and `TaskFormLayer` from `pages/tasks`; (تحقق 8) the old `TasksCard`, `LinkedHabitsCard` and `goalActions.toggleTask/addTask` no longer exist, Task 6 replaced them with that one card); the goals table's «المهام المنجزة» too. The quick log has a row «مهمة جديدة» → `#tasks?new=1`. `LateKind` gained `'task'` and `LateItem.task?` (id): the home page builds overdue-task rows from `overdueTasks()`, not from a static item. `NOUNS` gained «مهمة» and «ملاحظة» (`countWord(2, 'مهمة')` → «مهمتان»).

### 12.4 `data/links.ts`: under a goal, pins, «أهدافي الجارية»

| Export | Meaning |
|---|---|
| `useLinks(select)` · `getLinks()` | `{ habitGoal: Record<code, ref \| null>, pinned: string[] }` (overrides over `Habit.goalRef`; null = unlinked). Seed: `pinned: ['g-o4-1']` |
| `goalRefOf(code)` · `goalOfHabit(code)` · `outcomeOfHabit(code)` | ONE goal per habit (R8). An outcome-only habit (`visualize`, `no-soda`) keeps its outcome; an unlinked habit has none |
| `habitsOfGoal(ref)` · `habitsOfOutcome(code)` · `unlinkedHabits()` | the LIVE habits (created ones included, archived out) |
| `tasksOfGoal(ref)` · `useTasksOfGoal(ref)` | re-exported from tasks |
| `useHabitsOfGoal(ref)` · `useHabitsOfOutcome(code)` · `useGoalOfHabit(code)` | live hooks |
| `useLinkedData()` | subscribes to habits + links + tasks; call it at the top of a component that uses the plain reads. `pages/goals/model.ts`'s `useGoals` calls it, so every goals component re-renders on a link, a created habit or a task |
| `linkActions.link(code, ref)` · `change(code, ref)` · `unlink(code)` · `linkMany(codes, ref)` | «رُبطت «<العادة>» بالهدف: <الهدف>» · «انتقلت العادة إلى الهدف: …» · «أُزيلت العادة من الهدف: …» · «رُبطت عادتان بالهدف: …، منها عادة واحدة انتقلت من هدف آخر» (final wave: the habit and the goal each by its own name; the moved count kept). App edits, never «معلّق · ينتظر Notion» |
| `linkActions.pin(ref, on) → boolean` · `isPinned(ref)` · `PIN_MAX` 5 | false when five are pinned (the page says why); an unpin's «تراجع» with five pinned since says it cannot («تعذّر إرجاع تثبيت …»). A pinned goal whose status becomes «منجز» or «متوقف» (goals page) is unpinned silently, so its slot is free |
| `activeGoals(o?)` · `useActiveGoals(o?)` · `ActiveGoal` · `ACTIVE_WINDOW_DAYS` 14 | R6: not «منجز»/«متوقف», outcome started, and (pinned, or a linked habit, or an open milestone or dated open task due within 14 days, overdue included). Order: pinned (pin order) → the next step's date (earliest, overdue first, none last) → behind pace first → more habits left today. `ActiveGoal = { goal, outcome, pct, status, pinned, next?: GoalStep, habits: { total, due, done }, tasksOpen }` (`next` is `nextStepOf`, Task 7). 15 of 26 qualify on the seed. Pass `statusWords` / `milestones` from the goals store when the caller has them: `milestones` takes the store's `Record<id, MilestoneRow>` as it is (`useGoals((s) => s.milestones)`, stable, so the memo holds) or a list (`MilestoneLike[]`); defaults: `baseStatusWord(goal)` and `ALL_MILESTONES` |
| `nextStepOf(ref, milestones?, tasks?)` · `GoalStep` | (Task 7) THE next-step rule, one source for the goals table «الخطوة التالية» (`model.ts` `nextStep` calls it) and the home card: the nearest open milestone or open dated task (overdue first), else the oldest open task without a date (`dueIso` absent), else none. `GoalStep = { kind: 'milestone' \| 'task', id, title, dueIso?, late }` |
| `baseStatusWord(goal)` | the ONE derivation of a goal's status word at load («جارٍ»، «منجز»، «متوقف», or a pending status edit). (تحقق 8) `pages/goals/model.ts` `initial()` يستدعيه الآن (سطر `goalStatus[g.ref] = baseStatusWord(g)`)، فلا اشتقاق ثانٍ |

`mock.ts` gained `MORE_MILESTONES` (the goals group's extra milestones, moved; `goals/mock-extra.ts` re-exports them as `EXTRA_MILESTONES`) and `ALL_MILESTONES` (every milestone: id, goal, title, dueIso, done). `Goal.habits` no longer exists.

### 12.5 `data/store.ts` additions

- **One session at a time (final review wave), for the three kinds:** a session of another kind is never started over a running one, because the running one owns its timers and tones (the meditation's bells are already placed on the audio clock). The rule lives in `pages/sessions/session-store.ts`: `busyWith(kind)` / `useBusyWith(kind)` return the running session of another kind (or null); `sess.startFocus`, `sess.startBreath` and `sess.startMeditate` return `false` and toast `SESSION_BUSY` («جلسة جارية الآن. تُنهى أولاً.») instead of starting (a link or a demo entry); `startFocusAt` refuses the same way. Each page disables its start while busy, with the same banner and way back (`SessionBusy`: the sentence and «العودة إلى الجلسة») and the same `Why` under the button (`BusyWhy`: «"بدء…" معطّل حتى تُنهى الجلسة الجارية.»); the focus favourites are disabled too. Defence in depth: if the shell's bar ever holds another kind while a meditation runs, the meditation clock ends it as on «إنهاء» (its strokes still to come cancelled).
- `SessionKind = 'focus' | 'breath' | 'meditate'`; `RunningSession.kind` and `actions.startSession(kind, …)` take it. `SessionBar`: meditate → icon `seated`, «جلسة تأمل», link `#meditate/session`; past its time a meditation shows «انتهت» and «فتح الجلسة» (no overflow count).
- `actions.addMinutes(code, n, { habit?, text?, silent? }) → { changed, reached, already, before, after }`: adds n of the habit's unit (whole numbers; n < 1 does nothing and says nothing). Reaching a daily target marks it done («الآن»), offline `pending`; «تراجع» and an untick restore what the row held before. A habit already done today is left as it is (`already: true`, toast «حُفظت الجلسة: … العادة مكتملة اليوم.» unless `text`/`silent`): the page keeps the extra minutes (meditation §4.7). `addStep` is the same step with the habit's own `step` (it keeps adding past the target, as before).
- `registerHabitLookup(fn)` (called by `data/habits.ts`): every action finds a created habit by its code.

### 12.6 Routes and navigation

| Route | Group · nav | Chrome | At Task 1 | Now (تحقق 8) |
|---|---|---|---|---|
| `tasks` | `tasks` · `tasks` | full | placeholder (`pages/tasks/routes.tsx`) | `TasksPage` (Task 4) and 8 index entries (§13.1) |
| `meditate` | `sessions` · `meditate` | full, aurora `time` | placeholder (inline in `sessions/routes.tsx`) | `MeditatePage` (Task 3) (+ `?demo=fresh`, `?howto=1`) |
| `meditate/session` | `sessions` · `meditate` | immersive, aurora `none` | placeholder | `MeditateSession` (Task 3) (+ `?demo=settle`, `run`, `checkin`, `checkin-hard`) |

- `NavKey` += `'tasks' | 'meditate'`; `PageGroup` += `'tasks'` («المهام» in `#index`).
- `NAV_GROUPS`: الجلسات = التركيز · التنفّس · **التأمل** (`seated`); التقدّم = العادات · **المهام** (`tasks`, `G T`) · الأهداف · المراجعة. The phone's section switch is built from `NAV_GROUPS` (one list for the switch, the 768 rail and the 1440 panel); (تحقق 8) the classes `n3` / `n4` were removed in review round 1, the segments fill the width by themselves. Measured: four segments at 390 are 86 px wide each, at 320 69 px, all 44 px high, no label clipped; three at 320 are 92 px.
- `tabOf`: tasks → «التقدّم», meditate → «الجلسات». Shortcut `G` then `T` → `#tasks` (and a row «G T · المهام» in `SETTINGS.shortcuts`). Reserved now: G H/D/A/T/O.
- The shell `Placeholder` (`@/shell`) wraps its card in `StateFrame`, so a registered placeholder passes the page-state checks.

### 12.7 Icons (`IconName`, `src/ui/Icon.tsx`)

New, 24-grid line icons in the set's hand: `seated` (a figure seated cross-legged: meditation, R13, replaces `lotus` on the habit «جلسة تأمل 10 دقائق» and in the review's mood links; `lotus` stays in the set unused), `tasks` (a checklist), `unlink` (the link crossed out, like `cloud-off`), `pin`, `note`. Already there and meant for this round: `link`, `bell`, `info`, `list`. (تحقق 8) Added later in the round: `bell-off` (Task 7's final wave: the muted bell of the meditation session; before it the mute mark was a CSS stroke).

### 12.8 Data changed (one source each; every count still agrees)

| What | Before → after | Why |
|---|---|---|
| Domains (G1, R15) | «الصحة والطاقة، التعلّم، العمل والمشاريع، الحياة والعلاقات» → **«المهني، الصحي، النفسي، العلمي»** (keys `career` `health` `mind` `science`, icons target · heart · leaf · book) | the owner's names; home «المجالات», goals tree and summary, review «مسار كل مجال», mission, goals table read `DOMAINS` |
| Outcome → domain | المهني O3 O4 O5 O10 · الصحي O1 · النفسي O2 O9 O11 · العلمي O6 O7 O8 O12 | the research's split for O1 O2 O4 O5 O6 O7, the titles for the rest |
| `REVIEW_WEEK.verdict` | «…ومتأخر في التعلّم.» → «…ومتأخر في المجال المهني.» | «التعلّم» is no longer a domain; المهني holds O4 (behind) |
| Streaks (through yesterday) | breath-slow 4→3, meditate 6→4, english-min 9→2, vocab 5→2, read-20 3→0, walk-30 2→0, no-soda 11→1, evening-journal 5→2, sleep-12 1→0 | the week strings (shown in every grid) did not allow the old values; the week strings and best streaks are kept |
| Starts (`createdIso`) | water, breath-slow, english-min, read-20, walk-30, no-soda, plan-tomorrow: → 16 September | their streaks and best runs need the days; the rest keep 31 Oct (1–2 Nov) |
| Habit «جلسة تأمل 10 دقائق» icon | `lotus` → `seated` | R13 |
| Adherence, totals, last 8 days (habits pages) | from the strength → from the log | one source with the log and the rates |

### 12.9 Task 7 additions (home, the gaps)

- `ui/HabitRow`: **`extraAction?: { to, label, icon }`**, one small icon link (44 px, `.hact.go`, the habit's hue) in the actions area before «تخطي»; its name is `${label}: ${habit.title}`; hidden in a `compact` row and a row with `disabledNote`. Backward compatible (no prop, no change). Used once: home's meditation row → `meditate` («بدء جلسة تأمل»).
- `data/store.ts`: `EMPTY_TODAY` is exported (`{ state: 'due', value: 0 }`): pass `today[h.code] ?? EMPTY_TODAY` to `HabitRow` for a live list, since a created habit has no row today until it is logged. The skip toast reads «متخطاة اليوم: …» (was «تُخطّيت»), as `HabitRow`'s sub-line and the habit detail.
- `data/mock.ts` `DAY_CLOSED_SUMMARY` gained `question` and `deeper` (G4): the closed evening shows `DeeperChips` (`review-ask-settings/ai.tsx`) under the two lines.
- Home (`pages/home/HomePage.tsx`, `ActiveGoals.tsx`): «أهدافي الجارية» (`ActiveGoalsCard max={3|4}`): first card of the side column at 1440 (above «مهام اليوم»), first item of the side grid at 768, after the current group and the late list at 390. Morning at 390: the late list is one summary («n متأخرة» + the most urgent title + a chevron) beside the next-step button, opening the list in place. The day summary carries the AI lines by «موضع ملخص اليوم» (the real app's rule) behind the shared consent; the closed card's evening lines need the consent too. Index sub-states: `home?time=morning|day|evening`, `home?ai=morning`.
- `goals?view=late` lists the overdue tasks (`TaskRow` with «لليوم») between the milestones and the habits. Settings: «إيقاف الإشعارات على هذا الجهاز» with a confirmation (`settings?section=reminders&push=on`).

### 12.10 Fix round 1 and the final wave (Task 7, 2026-11-16)

- **Shared helpers in `src/data`** (one source each): `data/links.ts` `nextStepOf` / `GoalStep` (the goals table imports it; `model.ts nextStep` is gone); `data/tasks.ts` exports `byDue`, `byDoneAt` and `relativeDue(iso, far?)` («متأخرة 3 أيام»، «اليوم»، «غداً»، «بعد 6 أيام»، far: «28 نوفمبر»; for a feminine item, محطة or مهمة): `goals/model.ts relative()` and `tasks/tk-format.ts dueWord()` call it.
- `restore()` in `data/tasks.ts`: only a delete's undo re-inserts a task; an older edit's undo on a task deleted since does nothing. `taskActions.setGoal` toast: «رُبطت «<المهمة>» بالهدف: <الهدف>». Offline, adding a task (tasks page, goal card quick add) is kept on the device (`pending`).
- `LateItem.lateDays?` (days past the date; 0 for a pace item). `useLateItems()` (pages/tasks) sorts the most late first and leaves out a late habit that is archived or gone.
- `ui/words` `NOUNS` gained «دورة» (the breathing page's local `cyclesWord` is gone) and «متأخرة» (a late item: «متأخرتان»، «5 متأخرات»).
- `ui/charts` `PillBars`: `today?` (default true; false for weekday bars, whose last bar is Saturday) and `target?: { at, label }` (the dashed target line, class `.pbars-tl`): the habit detail's two CSS overrides are gone.
- `ui/glass` `GlassButton`: `pressed?` (a toggle: aria-pressed). Icon `bell-off` (the meditation sound off).
- `pages/sessions/session-links.ts` `SESSION_START_OF[habitCode]` → `{ to, label, icon }`: the start link a session page gives its habit's row (home reads it; meditation only). `pages/sessions/mock-extra.ts` `planHabits(list?)` replaces `PLAN_HABITS` (the live duration habits).
- `pages/goals/ActiveList.tsx`: `ActiveGoalRow`, `useActiveList()`, `ActiveView`. The goals page chip «الجارية (n)» (`goals?active=1`) lists the same n goals as home's «عرض الكل (n)»; the chip or «كل الأهداف» clears it; choosing a view clears it too.
- Home: the evening AI lines show once, in «ملخص اليوم» (by «موضع ملخص اليوم»); «أُغلق اليوم» has none. The closing's AI block on `day/evening` needs the shared consent (`ConsentNotice` + `ConsentDialog`); index entry `day/evening?closed=1&consent=1` gives it. Morning at 390: the late summary is «n متأخرات» and the chevron (the names in its spoken name and the opened list).
- Shell: the focus scroll clear of the docks applies to a keyboard focus only (`:focus-visible`), so a mouse press is never lost under a toast.


### 12.11 The final review wave (2026-11-16, `07-features-review.md`)

- One session at a time (§12.5) and one streak rule (§12.2, `streakOf`).
- `TODAY.cycle.startIso` (`data/mock.ts`, «2026-10-31») is the ONE start of the plan and of cycle 1: `CYCLE_START_ORD` (`data/habits.ts`), `PLAN.start` (`goals/mock-extra.ts`) and the earliest due date of the task form read it.
- `lateWord(days)` (`ui/words.ts`) is the ONE wording of lateness, «متأخرة يوماً واحداً»: `relativeDue` (`data/tasks.ts`) and the mock's late milestones (`LATE_ITEMS`, `DUE_SOON`, the milestone's `late`) read it, so one item never has two words.
- `linkActions.restorePin(ref, at)` (`data/links.ts`): a pin put back at its old place, silently (false when five are pinned since); `goalActions.cancel` calls it for a status edit that released a pin (`Edit.unpinnedAt`).
- The goals view switch shows no view selected while «الجارية» is on (`value=''`).
- Monday is spelled «اثنين» / «الاثنين» (hamzat wasl) everywhere.
- The meditation clock and its idle figure use weight 800 (the board's numerals) and the sizes `--num-clock` 76, `--num-clock-wide` 104, `--num-clock-s` 64 (`tokens.css`).
- The meditation week card says «أيام فيها جلسة» (it counts days, as the breathing week does).

## 13. جولة المزايا كما هي في الكود الآن (فحص المهمة 8، 2026-11-16)

> فُحص هذا القسم على `design/mock/app/src` في commit `607991c` وعلى `dist/mock.html` الموافق له. المسارات من `window.__mock.routes()` (24 صفحة مسجّلة و111 مدخلاً في `#index`)، و`mockcheck --all` يعدّ 112 مجموعة مع القشرة. أرقام الفحوص في `06-review.md` § «جولة المزايا». تفاصيل الواجهات العامة للمخازن في §12.2 إلى §12.4 و§12.10، ولا تُكرَّر هنا.

### 13.1 المسارات وحالاتها الفرعية

كل حالة تعيش في العنوان بعد `#` وحده (`query` و`setQuery` من `PageProps`)، وكل حالة فرعية مسجّلة في `#index` فتدخل `mockcheck --all` و`mocksweep`.

| المسار | الصفحة · المجموعة | الإطار | المعطيات والحالات الفرعية |
|---|---|---|---|
| `tasks` | `TasksPage` · `tasks` | full | `?scope=today\|upcoming\|nodate\|done` (الافتراضي `today` يُحذف من العنوان)، و`?group=goal`، و`?goal=<ref>` أو `free`، و`?new=1` (نموذج مهمة جديدة)، و`?task=<id>` (تعديل؛ رقم مجهول يعرض «لا توجد مهمة بهذا الرابط»). ثمانية مداخل في `#index` |
| `meditate` | `MeditatePage` · `sessions` | full، شفق بحسب الوقت | `?howto=1` («كيف أتأمل؟»: ورقة في 390 وحوار في 768 وما فوق)، و`?demo=fresh` (أسبوع بلا جلسات) |
| `meditate/session` | `MeditateSession` · `sessions` | immersive، بلا شفق | `?demo=settle\|run\|checkin\|checkin-hard` (التهيئة، وبعد دقيقتين و18 ثانية من عشر، والسؤال، والجواب الثالث) |
| `breath` | `BreathPage` · `sessions` | full، شفق التنفّس | `?method=calm\|cyclic-sigh\|long-exhale\|box\|four-seven-eight` يختار أسلوباً مرة واحدة ثم يُمسح من العنوان |
| `breath/session` | `BreathSession` · `sessions` | immersive | `?demo=run\|hold\|sigh\|checkin\|early` (الحبس داخل 4-7-8، والشهيق القصير داخل التنهّد الدوري، والسؤال بعد توقف مبكر) |
| `habits/:code` | `HabitDetail` · `habits` | full | `?tab=log\|plan` (في 390 وحده؛ «نظرة» هي الافتراضي)، و`?entry=pick\|today\|<YYYY-MM-DD>` (طبقة السجل؛ أي قيمة أخرى لا تفتح شيئاً)، و`?goal=pick` (طبقة اختيار الهدف)، و`?ind=open` (طبقة المؤشر) |
| `habits/new` | `HabitEditor` · `habits` | full | `?source=goal`، و`?goal=<ref>`، و`?return=<route>` (أين يهبط الحفظ و«إلغاء»؛ يُقبل مسار داخلي فقط يوافق `^[a-z][\w/-]*(\?…)?$`، وغيره يُهمل) |
| `goals/:ref` | `GoalDetail` · `goals` | full | `?filter=habits\|tasks` (بطاقة «تحت هذا الهدف»)، و`?add=menu\|link\|task` (طبقة الإضافة وخطواتها)، و`?edit=1` (وضع فكّ الربط والحذف) |
| `goals` | `GoalsPage` · `goals` | full | `?active=1` (§13.7)، والعروض `?view=` كما كانت |
| `home` | `HomePage` · `home` | full | `?time=morning\|day\|evening` (يضبط وقت المحاكاة)، و`?ai=morning` (يمنح الموافقة ويضع «موضع ملخص اليوم» على الصباح) |
| `day/evening` | `DayPage` · `day` | full | `?closed=1` (قبل الموافقة على الذكاء)، و`?closed=1&consent=1` (بعدها) |
| `settings` | `SettingsPage` · `review-ask-settings` | full | `?section=reminders&push=on` (الإشعارات مفعّلة فيظهر «إيقاف الإشعارات على هذا الجهاز») |

### 13.2 المخازن

| الملف | ما يملكه | ملاحظة |
|---|---|---|
| `data/tasks.ts` | المهام لمرة واحدة | §12.3، وبعد المراجعة: `byDue` و`byDoneAt` و`relativeDue` مصدّرة (§12.10) |
| `data/links.ts` | ربط العادة بالهدف، والتثبيت، و`activeGoals()`، و`nextStepOf()` | §12.4 |
| `data/habits.ts` | قائمة العادات الحية والسجل لستين يوماً والمعدلات | §12.2، وأُضيف: `windowCounts` و`rangeStartOrd` و`ordOf` و`isoOfOrd` و`TODAY_ORD` و`CYCLE_START_ORD` و`startOrdOf` و`missedWhenEmpty` (مصدر واحد للنوافذ، بلا نسخ محلية في `pages/habits/detail-model.ts`) |
| `pages/sessions/session-store.ts` | حالة التركيز والتنفّس والتأمل | للتأمل: الاختيار `MeditateChoice { minutes, bell: 'none'\|'half'\|'every5', sound }`، والجلسة الجارية `MeditateRun`، وسؤال ما بعد الجلسة `MeditateCheckin`، ومؤثرات الشاشة `MeditateFx`، ودقائق اليوم `meditateToday` والدقائق الزائدة عن الهدف `meditateExtra`، وسجل الزيارة `meditateLog` (`MeditateEntry`). الإجراءات `sess.setMeditate` و`startMeditate` و`beginMeditateNow` و`endMeditate` و`demoMeditateCheckin` و`answerMeditate`. ساعة المخزن (فاصل 250 م.ث مع `visibilitychange`، بلا حد لتدارك ما فات) تعلّم كل جرس استُحقّ وتعلن النهاية، فمغادرة الصفحة لا تُسكت الأجراس ولا تعيدها. بعد الجرس الأخير تمرّ `MEDITATE_END_PAUSE_MS` (3600 م.ث؛ 1500 مع تقليل الحركة) ثم يظهر السؤال |
| `pages/sessions/session-links.ts` | `SESSION_START_OF[habitCode]` → `{ to, label, icon }` | رابط البدء الذي تقدّمه صفحة الجلسة لصف عادتها (التأمل وحده، والرئيسية تقرؤه) |

«تراجع» في كل مخزن يعيد الصف الذي غيّره الفعل وحده (§12.1). وجواب ما بعد جلسة التأمل (`answerMeditate`) يجمع في «تراجع» واحد ثلاثة أشياء: العادة، ودقائق التأمل الزائدة والأسبوع، وصف «آخر الجلسات».

### 13.3 المكوّنات والخصائص المضافة في الجولة

**مشتركة (`src/ui`)**

| المكوّن | ما أُضيف · وكيف يُستعمل |
|---|---|
| `HabitRow` | `extraAction?: { to, label, icon }` (رابط أيقونة واحد قبل «تخطي»، 44، اسمه `${label}: ${habit.title}`، مخفي في `compact` وفي `disabledNote`)؛ و`linkTitle` صار يعني الصف كله رابطاً إلى التفاصيل (الأزرار فوق الرابط، وحلقة التركيز على الصف نفسه داخل `@supports selector(:has(*))`)؛ ولا خاصية `wholeRow` (حُذفت). الصف الكثيف `dense` و`shortTitle` من §11 |
| `Switch` · `Slider` · `MinutesSlider` | بلا تغيير في الواجهة منذ الدمج (§6)؛ استعملها التأمل: «صوت الجرس» `Switch`، و«مدة أخرى» `MinutesSlider` من 1 إلى 30 |
| `PillBars` | `today?` و`target?: { at, label }` (§6)؛ حذفت الجولة تجاوزَي CSS في صفحة العادة (`.hb-wd` و`.hb-tl`) |
| `GlassButton` | `pressed?` (زر تبديل: `aria-pressed`؛ مفتاح صوت الجرس في جلسة التأمل) |
| `CheckMark` | يستعمله `TaskRow` وقائمة ربط العادات (§11) |
| `countWord` · `NOUNS` | أُضيفت «مهمة» و«ملاحظة» و«دورة» و«متأخرة» (§12.3 و§12.10)؛ ولا صيغة عدّ محلية في صفحة التنفّس بعد الآن |
| `data/store.ts` | `EMPTY_TODAY` لعادة جديدة لا صف لها اليوم؛ و`actions.addMinutes` و`SessionKind 'meditate'` (§12.5) |

**محلية في صفحاتها (لا تُستورد من مجموعة أخرى إلا ما ذُكر)**

| المكوّن | الملف | الخصائص الرئيسية · من يستعمله |
|---|---|---|
| `TaskRow` | `pages/tasks/TaskRow.tsx` | `task, onOpen?(id), onBeforeToggle?(task), hideGoal?, showToToday?`. تستعمله صفحة المهام وبطاقة «تحت هذا الهدف» و`goals?view=late` (مصدّر من `pages/tasks/index.ts`) |
| `TaskFormLayer` | `pages/tasks/TaskForm.tsx` | `open, taskId?, defaults?: { due?, goalRef?, title? }, onClose, lockGoal?, onSaved?(id)`. ورقة في 390 وحوار في 768 وما فوق؛ بلا `taskId` فهي مهمة جديدة |
| `TodayTasksCard` · `useLateItems` · `LateTaskRow` · `LateTaskLi` | `pages/tasks/HomeTasks.tsx` | بطاقة «مهام اليوم» في الرئيسية (حتى ثلاث مهام مفتوحة مع ما أُشّر في الموضع نفسه)، وقائمة المتأخر التي تضمّ المهام (الأكثر تأخراً أولاً، وبلا عادة مؤرشفة) |
| `UnderGoalCard` | `pages/goals/UnderGoal.tsx` | بطاقة «تحت هذا الهدف» (عادات ومهام، `?filter=`)، وطبقة الإضافة بخطواتها الثلاث، ووضع التعديل. `newHabitHref(ref)` يبني `habits/new?source=goal&goal=<ref>&return=goals/<ref>` |
| `ActiveGoalRow` · `useActiveList` · `ActiveView` | `pages/goals/ActiveList.tsx` | صف الهدف الجاري وقائمة صفحة الأهداف؛ تستوردها الرئيسية |
| `ActiveGoalsCard` | `pages/home/ActiveGoals.tsx` | `max: 3 \| 4` (ثلاثة في 390 و768، وأربعة في 1440) |
| `LogCard` · `EntryLayer` · `PlanCard` · `GoalLayer` · `PatternsCard` · `PeriodsCard` | `pages/habits/detail-*.tsx` | بطاقات تفاصيل العادة وطبقاتها، ومعها `detail-model.ts` (نوافذ الأيام والأسابيع والأشهر والأعداد) |
| `MethodCard` · `PacedOrb` | `BreathPage.tsx` · `parts.tsx` | بطاقة الأسلوب (§13.4، غلاف لـ`PatternRow` المشترك بـ`details`) والكرة التي تتبع الأطوار الأربعة بثوانيها (`pattern, live, big?, label, delay?, holding?`) |
| `MeditateGuide` · `StepIcon` · `StillLine` | `MeditateGuide.tsx` · `meditate-parts.tsx` | دليل «كيف أتأمل؟» بخطواته الست (`open, onOpenChange, onStart, startDisabled?`)، وخط السكون `StillLine { p, marks, live, rippleKey, double, label }` |

### 13.4 التنفّس: الأساليب الخمسة الثابتة (N5)

`BREATH_METHODS` في `data/mock.ts` خمسة، مرتّبة بقوة الدليل بقرار عبدالله (2026-11-16)، بألفاظ البحث (`research/breathing.md` §3، و§8 للخامس). لا شاشة تغيّر طوراً أو مدة أو نسبة. الجلسة خمس دقائق مقرَّبة إلى دورات كاملة، فلا تنتهي في منتصف طور.

| `id` | الاسم | الأطوار (شهيق · حبس · زفير · حبس) | أنفاس/د | الدورات · المدة | حبس | قوة الدليل |
|---|---|---|---|---|---|---|
| `calm` | التنفس الهادئ البطيء | 4 · 0 · 6 · 0 | 6 | 30 · 5:00 | لا | قوي |
| `cyclic-sigh` | التنهّد الدوري | 4 · شهيق قصير 1 · 0 · 8 · 0 (إرشادية) | نحو 4.6 | 23 · 4:59 | لا | تجربة عشوائية واحدة |
| `long-exhale` | الزفير الممتد | 4 · 0 · 8 · 0 | 5 | 25 · 5:00 | لا | متوسط إلى ضعيف |
| `box` | تمرين الصندوق | 4 · 4 · 4 · 4 | 3.75 | 19 · 5:04 | نعم | ضعيف إلى متوسط |
| `four-seven-eight` | تنفس 4-7-8 | 4 · 7 · 8 · 0 | 3.2 | 16 · 5:04 | نعم | ضعيف |

- `BreathMethod { id, title, inhale, inhale2?, holdIn, exhale, holdOut, perMinute, cycles, icon, note, guide?, when, about: [string, string], evidence: { level, text }, caution?, holds }`. `inhale2` الشهيق الثاني القصير (التنهّد الدوري وحده)، و`guide` سطر على البطاقة وتحت الوتيرة يقول إن الثواني إرشادية، و`caution` سطر تحذير على بطاقة أسلوب بلا حبس. عنوان الأسلوب الرابع يحيط «4-7-8» بعلامتي عزل (U+2066 وU+2069) لأن الأرقام بعد حروف عربية تنعكس إلى «8-7-4»؛ فمن يقارن العنوان بنص يجرّد العلامتين أولاً.
- النصوص المشتركة: `BREATH_SAFETY` (الأساليب الثلاثة بلا حبس)، و`BREATH_SAFETY_HOLD` (بطاقة كل أسلوب فيه حبس وتحت «بدء» وفي أسفل الجلسة، بنصها الكامل)، و`BREATH_EVIDENCE_NOTE` (سطر واحد تحت القائمة يقول ما تقيسه كلمات قوة الدليل)، و`BREATH_SOUND` (نغمة واحدة، متوقفة افتراضياً، وهي اختيار محفوظ فقط: لا نغمة تُولَّد في التنفّس)، و`BREATH_TESTS` و`BREATH_CHECKIN` و`BREATH_WEEK`.
- `pages/sessions/mock-extra.ts`: `BREATH_SUGGESTED` (الصباح `calm`، والنهار `calm`، والمساء `four-seven-eight`؛ لا أسلوب حبس افتراضياً في النهار)، و`phasesOf` (الأطوار: `inhale` و`inhale2` «شهيق قصير» و`holdIn` و`exhale` و`holdOut`، بلا ما مدته صفر) و`cycleSeconds` و`plannedSeconds` و`phaseAt`.
- ما اختفى: شرائح الوتيرة، ومنزلق الدقائق من 1 إلى 10، وطيّة «الوتيرة والنغمة»، وأي نسبة أو نمط مخصص. المتبقي: اختيار أسلوب (مجموعة راديو بمحطة Tab واحدة وأسهم)، و«بدء» واحد، وإيقاف في رأس الجلسة يلصق عند التمرير، ومفتاح النغمة، وفحص ما بعد الجلسة، وحلقة الأسبوع، والاختباران (R5).
- الجلسة تنتهي وحدها عند `plannedSeconds`؛ والإيقاف المبكر يحفظ الثواني الكاملة ويقول «لم تكتمل» ولا يضيف إلى الأسبوع؛ والجلسة الكاملة تضيف `Math.round(seconds / 60)` دقيقة (2026-11-16، مراجعة M-1: كل أسلوب خمس دقائق مقرّبة إلى دورات كاملة، 299 أو 300 أو 304 ثانية، فيضيف كلٌّ 5). تقليل الحركة: الكرة ساكنة وتبقى كلمة الطور وعدّاد الثواني.

### 13.5 التأمل: القيم وواجهة الجرس (N6)

- القيم في `pages/sessions/meditate-extra.ts`: المدد `MEDITATE_MINUTES` = 5 و10 و15 و20 (الافتراضي `MEDITATE_TARGET` = 10، هدف عادة «جلسة تأمل 10 دقائق»)، و«مدة أخرى» من `MEDITATE_MIN_MINUTES` 1 إلى `MEDITATE_MAX_MINUTES` 30، والتهيئة `MEDITATE_SETTLE_SECONDS` = 10، والجرس الفاصل `MeditateBell = 'none' \| 'half' \| 'every5'` (`bellMarks(minutes, bell)` يعطي ثواني الأجراس؛ «كل 5 دقائق» معطّل عند 5 دقائق فأقل بسبب مكتوب)، وجرس عند البدء وعند النهاية دائماً.
- لا كرة ولا كلمات شهيق وزفير ولا إيقاف مؤقت. الشاشة الجارية: الوقت الباقي رقماً كبيراً (`role="timer"`)، وخط السكون، وحلقة موجة واحدة عند الجرس (اثنتان عند النهاية).
- بعد الجلسة: سؤال واحد بثلاثة أجوبة (الثالث يحوّل البطاقة إلى ملاحظة هادئة)، ثم `actions.addMinutes('meditate', wholeMinutes, { silent: true })` وتنبيه واحد من المخزن فيه «تراجع» (§13.2). دون دقيقة كاملة لا سؤال ولا تسجيل ولا كلام. العادة المكتملة تبقى كما هي، والدقائق الزائدة تُحفظ في `meditateExtra` وتُحسب في الأسبوع.
- **واجهة الجرس** (`pages/sessions/meditate-bell.ts`)، صوت حقيقي بـWeb Audio (أربعة أجزاء جيبية على 392 هرتز مضروبة في 1 و2 و2.76 و5.4، يخبو كل جزء بإيقاعه نحو ثلاث ثوانٍ):

| الاستدعاء | المعنى |
|---|---|
| `bell.unlock()` | ينشئ سياق الصوت أو يستأنفه؛ يُستدعى من نقرة المستعمل («بدء التأمل» و«بدء الآن» ومفتاحا الصوت) لأن المتصفح لا يسمح قبل لمسة |
| `bell.ready()` | هل يوجد سياق؛ مدخل العرض التجريبي بلا نقرة يبقى صامتاً |
| `bell.schedule(plan: { at: number; strokes: number }[])` | يضع كل ضربة في الجلسة مسبقاً على ساعة السياق نفسه (`at` وقت الحائط بالميلي ثانية؛ البدء، والأجراس الفاصلة، وضربتا النهاية بينهما ثانية)، فلا يعتمد الصوت على مؤقت الصفحة الذي يخنقه المتصفح في تبويب مخفي. الأوقات الماضية تُتخطّى |
| `bell.cancel()` | يوقف الضربات التي لم تُعزف (إنهاء مبكر، أو كتم) |
| `bell.release(afterMs = 4000)` | يعلّق السياق بعد أن تخبو الضربة الأخيرة |
| `vibrate(pattern)` | اهتزاز على الهاتف إن وُجد |

كل استدعاء داخل `try/catch`: متصفح بلا صوت يبقى صامتاً ولا يرمي، وتحمل علامات الجرس على الخط والإعلان في منطقة القشرة المهذّبة («رنّ الجرس»، «رنّ الجرس. انتهت الجلسة») معنى الجرس. الكتم يلغي الضربات المجدولة، وإلغاء الكتم يعيد وضع ما بقي. مفتاح الصوت في الجلسة `GlassButton` بخاصية `pressed` (مضغوط = الصوت يعمل) وأيقونة `bell` أو `bell-off` عند الكتم، واسمه الثابت «صوت الجرس».

### 13.6 الأيقونات

الجديدة (شبكة 24، خط): `seated` (جالس متربّع، للتأمل، وحلّت محل `lotus` في عادة التأمل وروابط المزاج في المراجعة، وتبقى `lotus` في المجموعة بلا استعمال)، و`tasks` (قائمة مهام)، و`unlink` (الرابط مشطوباً)، و`pin`، و`note`، و`bell-off` (الجرس المكتوم). الموجودة التي استعملتها الجولة: `link` و`bell` و`info` و`list` و`play` (رابط بدء جلسة التأمل في صف العادة) و`wind` و`leaf` و`target` و`clock` (أساليب التنفّس) و`cloud` (بانتظار الإرسال).

### 13.7 مرشّح الأهداف `active=1`

- في `GoalsPage`: شريحة «الجارية (n)» (`Chip on`) بجانب مبدّل العروض؛ تضبط `?active=1` ويمسحها النقر عليها ثانية. اختيار عرض أو «كل الأهداف» يمسحها أيضاً.
- محتواها `ActiveView`: القائمة نفسها التي تبني منها الرئيسية بطاقتها (`useActiveList()` = `useActiveGoals` بحالات الأهداف والمحطات الحية من مخزن الأهداف)، فيطابق العدد الذي يقوله رابط الرئيسية «عرض الكل (n)» عدد الصفوف في الصفحة (15 على البذرة).
- مبدّل العروض يبقى على آخر عرض مختار أثناء عرض «الجارية»: الشريحة هي الحالة. الإخفاء بـ`hidden` على منطقة العرض لا بإزالتها.
- المدخل المسجّل: `goals?active=1`.

## 14. قرارات عبدالله الأربعة على المحاكاة (2026-11-16)

> نُفّذت في commit واحد على `task/29-redesign-mock`. التقرير: `.superpowers/sdd/2026-11-15-features-round/decisions-round-report.md`.

### 14.1 التنفّس: «التنهّد الدوري» أسلوباً خامساً

- `cyclic-sigh` في `BREATH_METHODS` بعد `calm`: الترتيب الآن بقوة الدليل: الهادئ البطيء، ثم التنهّد الدوري، ثم الزفير الممتد، ثم الصندوق، ثم 4-7-8.
- مصدره Balban et al. 2023 (DOI 10.1016/j.xcrm.2022.100895): البروتوكول بإيقاع ذاتي بلا ثوانٍ («inhale slowly… inhale again once more to maximally fill their lungs… then to slowly and fully exhale all their breath»، خمس دقائق). الإيقاع الإرشادي هنا 4 · 1 · 8 (13 ثانية، نحو 4.6 نفس في الدقيقة، 23 دورة = 4:59، أقرب عدد كامل إلى خمس دقائق) **قرار تصميم** (`research/breathing.md` §8). البطاقة وسطر الوتيرة تحت الاسم يقولان: «الثواني إرشادية: الشهيق الثاني أقصر من الأول، والزفير أطول من الشهيقين. والمرجع إيقاع المتنفّس نفسه.» ولا يُنسب إلى الدراسة رقم ولا نسبة.
- المحرّك: طور `inhale2` («شهيق قصير») بين الشهيق والزفير. الكرة تكبر إلى 93% في الشهيق ثم تكتمل في الشهيق القصير ثم تصغر في الزفير؛ ومع تقليل الحركة تسكن وتبقى الكلمة والعدّاد. مدخل `breath/session?demo=sigh` يفتح الجلسة داخل الشهيق القصير، و`breath?method=cyclic-sigh` يختاره.
- بلا حبس: عبارة الأمان الأساسية `BREATH_SAFETY` تحت «بدء»، وعلى البطاقة `caution`: «الشهيق الثاني بلا إجبار. يُوقَف التمرين عند الدوار أو التنميل.» عبارة الحبس على بطاقتي الصندوق و4-7-8 وتحت «بدء» كما هي.
- رُفع قرار الأمان السابق «بلا حبس» بقرار عبدالله، وحُذف من الوثائق كل نص يقول إن الحبس ممنوع أو مؤقت أو ينتظر قراراً.

### 14.2 المجالات اختيارية

- `data/domains.ts` (جديد): مجال كل مخرج حيّ (`of: Record<code, Domain | null>`، يبدأ من `OUTCOMES[].domain`)، و`show` («إظهار المجالات»، مفعّل افتراضاً). `domainGroups(list?, of?)` و`useDomainGroups()` القاعدة الواحدة للتجميع: المجالات الأربعة بترتيبها ثم «بلا مجال» (`NO_DOMAIN`) أخيراً حين يكون مخرج بلا مجال، فلا يسقط مخرج من أي عدّ. و`domainTitleOf(code)`، و`DOMAIN_CHOICES` (الخمسة للتعديل)، و`domainActions.setOf/setShow`.
- التعديل من صفحة المخرج (`goals/O4`): حقل «المجال» (`EditValue` باختيار) في رأس الصفحة، **يختفي حين يُطفأ «إظهار المجالات»** (قرار صاحب التطبيق، مراجعة m-8) وتبقى القيمة المحفوظة وتعود مع التشغيل، يمر بـ`goalActions.edit(code, code, 'domain', title, …)`: `FieldKey` صار يضم `'domain'`، والتعديل معلّق في السجل وفي درج التعديلات المعلّقة، و«تراجع» و«إلغاء التعديل» يعيدان القيمة السابقة. في `Edit` يكون `goal` و`target` رمز المخرج.
- مجال فارغ بعد تعديل يبقى في مكانه ويقول «لا مخرجات» (`groupLine`)، لا كلمة وتيرة. `Outcome.domain` بذرة لا يقرؤها إلا `domains.ts`.
- القرّاء: شجرة الأهداف، و«الدورة والمجالات» في ملخص الأهداف، وبطاقة «المجالات» في الرئيسية، و«مسار كل مجال» في المراجعة، و«ما يخدم الرؤية» في `#mission`، وعمود «المجال» في جدول المخرجات.
- «إظهار المجالات» في الإعدادات › الجهاز والعرض › العرض (`settings?section=display`). عند إيقافه: الشجرة قائمة واحدة «المخرجات» بلا رؤوس مجالات، وتختفي بطاقة «المجالات» من الرئيسية، والمراجعة تعرض المخرجات الاثني عشر في ثلاثة صفوف (المتأخر بالرموز، و«على المسار»، و«لم يبدأ» بالرموز) ويُكتب حكمها وسطرا رؤيتها بلا اسم مجال (`REVIEW_WEEK.verdictPlain` و`REVIEW_INSIGHT.linesPlain`)، والسؤال الجاهز الذي يسمّي مجالاً يُعرض بصيغة بلا مجال (`ASK_SUGGESTED_PLAIN`، `askSuggested(show)`)، و«الدورة والمجالات» يصير «الدورة» بلا قائمة المجالات، وعمود «المجال» لا يُعرض، و`#mission` قائمة واحدة، وحقل «المجال» في صفحة المخرج غائب.

### 14.3 سطرا الذكاء في ملخص الرئيسية

- القاعدة كما هي (يظهران بعد إغلاق اليوم مع «بعد إغلاق اليوم» الافتراضي). قبل ظهورهما يقول موضعهما متى يظهران: عنوان «رؤية المساء» وسطر «يظهر هنا سطران من رؤية المساء بعد إغلاق اليوم.» (عدد السطور من إعداد «عدد السطور»)، ويظهر السطر قبل الموافقة أيضاً فوق إشعار التوقف. بلا زر جديد.

### 14.4 الزر الدائري: «+» افتراضاً

- `DEFAULTS.round` في `mock/state.ts` صار `'plus'`: الزر الدائري يفتح ورقة «تسجيل سريع»، و«اسأل» زر زجاجي دائري في كبسولة الاتصال برأس الصفحة، ومن `Ctrl+K` و`/`. مفتاح «الزر الدائري» في شريط المحاكاة باقٍ (الخيار الأول «+»).
- مفتاح التخزين صار `yawmi-mock-v2`؛ اختيارات `yawmi-mock-v1` تُحمَّل كما هي عدا `round`، فيظهر الافتراضي الجديد مرة.
- الأدوات: `BASE.round` في `mockcheck.mjs` و`mocksweep.mjs` وافتراض `--round` في `mockshot.mjs` صارت `plus`. فحص القشرة في `mockcheck` يتحقق من: «+» يفتح التسجيل السريع، و«اسأل» من الرأس، و`Ctrl+K`، ثم «اسأل» على الزر الدائري بمفتاح الشريط. `gateb-layers.mjs` يضبط `round: 'ask'` صراحةً للقطة «اسأل» من الزر الدائري. سكربتات `tools/review/*` القديمة تضبط `round` صراحةً فلم تُمسّ.

### 14.5 بوابة ب · إعادة التصوير (2026-11-16)

- **الأدوات:** `mocksweep.mjs` و`mockcheck.mjs` و`mockshot.mjs` تفتح `#index` أولاً، وتضبط عناصر المحاكاة، ثم تنتقل إلى المسار. قبلها كانت تحمّل المسار ثم تكتب `BASE` فوقه، فكان `home?time=morning|evening` و`settings?section=device&update=1` يُصوَّران بقيمة `BASE` (النهار، وبلا تنبيه التحديث). والمسح يوقف ساعة الصفحة بعد التحميل في مداخل `…/session?demo=` (`page.clock`)، فتُصوَّر لحظة المدخل (`breath/session?demo=sigh` داخل الشهيق القصير).
- **`tools/gateb-domains.mjs`** (جديد): لقطات ما لا يصل إليه المسح لأنه في مخازن التطبيق: المجالات مطفأة (المفتاح، والشجرة، وملخص الأهداف، والرئيسية، والمراجعة، والجدول، و`#mission`، وورقة «اسأل»)، و«بلا مجال» (صفحة O4 والدرج والمجموعة الأخيرة ومجال فارغ)، وجلسة التنهّد في الشهيق القصير والكرة مكتملة. 390 و1440 بالوضعين، بفحوص المسح نفسها، إلى `shots/gateb/layers/`.
- **390:** رأس صفحات المستوى الثالث (`has-back`)، ومبدّل عروض الأهداف (`scroll`)، ورقائق حالة سجل التعديلات (نصها في عنصر واحد داخل الشارة)، وحقول رأس الصفحة بجانب الحلقة (التسمية فوق القيمة، وعلامة «معلّق» تلتف داخلها).

### 14.6 بوابة ب · المرور الثاني (2026-11-16)

- **`Segmented`:** لا `wrap` بعد اليوم. كل مبدّل كان يلفّ على الجوال (عروض الأهداف، وأقسام الإعدادات، وألسنة المهام والعادات، ومدى «اسأل»، وخيارات محرّر العادة والمؤشر والسجل، وجرس التأمل في 768) صار `scroll`: صف واحد، يملأ العرض إن اتسع، ويُمرَّر أفقياً إن ضاق، والحافة التي تخفي المزيد تتلاشى (`data-more-start` / `data-more-end`، قناع ألفا)، والخيار المختار يُمرَّر إلى داخل الشريط بعد تحميل الخطوط وعند تغيّر المقاس.
- **مجموعات الرقائق (`Chips`)** تبقى تلتف: هي مجموعات اختيار تُرى خياراتها كلها (أيام الأسبوع، والمشاعر، والأنشطة، والأعمدة، والمدد)، وتمريرها يخفي خيارات. فحصٌ في 390 على كل المداخل: لا مبدّل يلفّ ولا يُقصّ.
- **المتأخر:** صف محايد (`.hrow.t-late`: `--hs: var(--surface-2)` و`--h: var(--ink-2)`). المرجاني للنقطة وجملة الأثر («متأخرة 3 أيام») والشارة وحدها (04-system §5). وكذلك ملخص المتأخر في صباح الرئيسية (`.late-sum`) وشريط «نقل الكل إلى اليوم» (`.tk-bulk`).
- **سطر `meta` في `PageHeader`:** نص فيه « · » يُقسم أجزاءً لا ينكسر أحدها («5 جمادى الآخرة 1448»، «اليوم 16 من 84»)؛ الكسر بين الأجزاء وحده.
- **«يوم محدد» في نموذج المهمة:** زر بشكل الحقل يكتب التاريخ «15 نوفمبر 2026» ويفتح منتقي النظام (`showPicker`)؛ محطة Tab واحدة، وEnter أو Space يفتحه، و44 ارتفاعاً. الحقل الأصلي تحته خارج ترتيب Tab ومخفي عن قارئ الشاشة.
- **التنفّس:** تحت الكرة لا يتكرر مما على البطاقة المختارة إلا الوتيرة والمدة وسطر الأمان (حُذف سطر «الثواني إرشادية» من الرأس، وبقي على البطاقة). اسم الأسلوب يصغر درجة حين يضيق عموده (`@container` على `.ss-bcontrols`)، وعمود الكرة في 768 صار 240.
- **حقل في رأس صفحة المخرج على الجوال:** التسمية و«تعديل» في الصف الأول، والقيمة في الثاني، وعلامة «معلّق» تحتها بلا التفاف داخلها.

