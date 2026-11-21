// The goals models, as the server's generated contract names them (design section 7.4).
import type { components } from '../api/schema';

type Schemas = components['schemas'];
export type GoalsOut = Schemas['GoalsOut'];
export type GoalOutcome = Schemas['GoalOutcome'];
export type MilestoneFull = Schemas['MilestoneFull'];
export type CardFull = Schemas['CardFull'];
export type CycleOut = Schemas['CycleOut'];
export type GoalIndicatorValue = Schemas['GoalIndicatorValue'];
export type GoalColumnsIO = Schemas['GoalColumnsIO'];
export type SettingsOut = Schemas['SettingsOut'];
export type PaceOut = Schemas['PaceOut'];
export type GoalTaskOut = Schemas['GoalTaskOut'];
export type GoalEditOut = Schemas['GoalEditOut'];
export type CardHabit = Schemas['CardHabit'];
/** A change of the local goals, written at once and undone by its own route (Phase A). */
export type GoalChangeOut = Schemas['GoalChangeOut'];
export type MilestoneEdit = Schemas['MilestoneEdit'];
export type CardEdit = Schemas['CardEdit'];
export type OutcomePatch = Schemas['OutcomePatch'];
export type LocalOutcomeOut = Schemas['LocalOutcomeOut'];
export type CardIn = Schemas['CardIn'];
export type MilestoneIn = Schemas['MilestoneIn'];

/** Where the goals come from (`GET /v1/goals`): the read-only mirror with its pending edits, or the
 *  local tables written at once with a log of changes. */
export type GoalsSource = 'mirror' | 'local';

/** The plan ends here (design 4.1, the «الخطة» line). */
export const PLAN_END = '2031-12-31';
/** The plan starts here (D-043); the first point of the timeline. */
export const PLAN_START = '2026-10-31';
