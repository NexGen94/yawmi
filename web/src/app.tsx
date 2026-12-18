import type { AnyComponent } from 'preact';
import { lazy as isoLazy, LocationProvider, Route, Router } from 'preact-iso';

import HomePage from './pages/home';
import { useCalendar } from './settings/calendar';
import { useDigits } from './settings/digits';
import { AppShell, focusPageHeading, syncPageTitle } from './shell/AppShell';
import { ErrorBoundaryFrame, LoadFailedState } from './shell/ErrorStates';
import { NotFound } from './shell/NotFound';

/** Wraps preact-iso's lazy() so a failed chunk load shows an Arabic error state with a reload retry. */
export function lazyPage<P = Record<string, unknown>>(
  load: () => Promise<{ default: AnyComponent<P> } | AnyComponent<P>>,
  onRetry?: () => void,
) {
  return isoLazy(() =>
    load().catch(() => ({
      default: (() => <LoadFailedState onRetry={onRetry} />) as unknown as AnyComponent<P>,
    })),
  );
}

const lazy = lazyPage;

// Every route of design section 3, registered once. The shell and the home page are in the first
// bundle; every other page is lazy() (scripts/check-budget.mjs fails if index.html loads one).
// Page tasks replace their page files and leave this one alone.
const DayPage = lazy(() => import('./pages/day'));
const DayBoardPage = lazy(() => import('./pages/day/board'));
const DayLogPage = lazy(() => import('./pages/day/log'));
const CalendarPage = lazy(() => import('./pages/calendar'));
const WeekPage = lazy(() => import('./pages/week'));
const HabitsPage = lazy(() => import('./pages/habits'));
const HabitEditorPage = lazy(() => import('./pages/habits/editor'));
const HabitDetailPage = lazy(() => import('./pages/habits/detail'));
const AchievementsPage = lazy(() => import('./pages/habits/achievements'));
const FirstHabitPage = lazy(() => import('./pages/habits/first'));
const TasksPage = lazy(() => import('./pages/tasks'));
const GoalsPage = lazy(() => import('./pages/goals'));
const GoalDetailPage = lazy(() => import('./pages/goals/detail'));
const ReviewPage = lazy(() => import('./pages/review'));
const FocusPage = lazy(() => import('./pages/focus'));
const BreathPage = lazy(() => import('./pages/breath'));
const MeditatePage = lazy(() => import('./pages/meditate'));
const AskPage = lazy(() => import('./pages/ask'));
const MissionPage = lazy(() => import('./pages/mission'));
const SettingsPage = lazy(() => import('./pages/settings'));
const PairPage = lazy(() => import('./pages/pair'));
const LoginPage = lazy(() => import('./pages/login'));
const LoginCallbackPage = lazy(() => import('./pages/login/callback'));
const PrivacyPage = lazy(() => import('./pages/legal/privacy'));
const TermsPage = lazy(() => import('./pages/legal/terms'));
const AccountDeletedPage = lazy(() => import('./pages/account-deleted'));

export function App() {
  // The whole app is drawn again when the digits setting changes (`fmt` reads it in one place).
  useDigits();
  // ... and when the time zone or the week start does (the day and the week are drawn from them).
  useCalendar();
  return (
    <LocationProvider>
      <AppShell>
        <ErrorBoundaryFrame>
        <Router onLoadEnd={syncPageTitle} onRouteChange={focusPageHeading}>
          <Route path="/" component={HomePage} />
          <Route path="/day" component={DayBoardPage} />
          <Route path="/day/morning" component={DayPage} />
          <Route path="/day/evening" component={DayPage} />
          <Route path="/day/log" component={DayLogPage} />
          <Route path="/calendar" component={CalendarPage} />
          <Route path="/week" component={WeekPage} />
          <Route path="/habits" component={HabitsPage} />
          <Route path="/habits/new" component={HabitEditorPage} />
          <Route path="/habits/first" component={FirstHabitPage} />
          <Route path="/habits/achievements" component={AchievementsPage} />
          <Route path="/habits/:code" component={HabitDetailPage} />
          <Route path="/habits/:code/edit" component={HabitEditorPage} />
          <Route path="/tasks" component={TasksPage} />
          <Route path="/goals" component={GoalsPage} />
          <Route path="/goals/:ref" component={GoalDetailPage} />
          <Route path="/review" component={ReviewPage} />
          <Route path="/focus" component={FocusPage} />
          <Route path="/focus/session" component={FocusPage} />
          <Route path="/breath" component={BreathPage} />
          <Route path="/breath/session" component={BreathPage} />
          <Route path="/meditate" component={MeditatePage} />
          <Route path="/meditate/session" component={MeditatePage} />
          <Route path="/ask" component={AskPage} />
          <Route path="/mission" component={MissionPage} />
          <Route path="/settings" component={SettingsPage} />
          <Route path="/pair" component={PairPage} />
          <Route path="/login" component={LoginPage} />
          <Route path="/login/callback" component={LoginCallbackPage} />
          <Route path="/privacy" component={PrivacyPage} />
          <Route path="/terms" component={TermsPage} />
          <Route path="/account-deleted" component={AccountDeletedPage} />
          <Route default component={NotFound} />
        </Router>
        </ErrorBoundaryFrame>
      </AppShell>
    </LocationProvider>
  );
}
