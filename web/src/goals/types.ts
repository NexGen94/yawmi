// The goals models, as the server's generated contract names them (design section 7.4).
import type { components } from '../api/schema';

type Schemas = components['schemas'];
export type GoalsOut = Schemas['GoalsOut'];
export type OutcomeIn = Schemas['OutcomeIn'];
export type GoalOutcome = Schemas['GoalOutcome'];
export type MilestoneFull = Schemas['MilestoneFull'];
export type CardFull = Schemas['CardFull'];
export type CycleOut = Schemas['CycleOut'];
export type GoalIndicatorValue = Schemas['GoalIndicatorValue'];
export type GoalColumnsIO = Schemas['GoalColumnsIO'];
export type SettingsOut = Schemas['SettingsOut'];
export type PaceOut = Schemas['PaceOut'];
export type GoalTaskOut = Schemas['GoalTaskOut'];
export type CardHabit = Schemas['CardHabit'];
/** A change of the local goals, written at once and undone by its own route (Phase A). */
export type GoalChangeOut = Schemas['GoalChangeOut'];
/** The fields of a milestone or a card an edit can set (every one optional). */
export type MilestonePatch = Schemas['MilestonePatch'];
export type CardPatch = Schemas['CardPatch'];
export type OutcomePatch = Schemas['OutcomePatch'];
export type LocalOutcomeOut = Schemas['LocalOutcomeOut'];
export type CardIn = Schemas['CardIn'];
export type MilestoneIn = Schemas['MilestoneIn'];
