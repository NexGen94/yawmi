"""Importing goals into the local tables of migration 0004 (Task 4; the mirror reader is Task 5).

The words of this package:

* **Bundle** (`ImportBundle`): a normalized snapshot of a source's goals, outcomes, cycles,
  cards, milestones, KPIs and readings, plus the goal edits to carry over. In Phase A the only
  source is the Notion mirror (`ImportSource = "mirror"`).
* **Run** (`yawmi.import_runs`): one import of one bundle. It is *previewed* (stored, not yet
  applied), then *applied* once, and may be *undone* once.
* **Item** (`yawmi.import_items`): one record of a run and what the run does to it: `insert`,
  `update`, `skip` (already equal) or `conflict`.
* **Conflict**: a field the source changed while it was also edited here; the local value
  stays unless the field is *resolved* `take_import`.
* **Warning**: a reference the import cannot honour (a goal reference nothing matches, a card a
  milestone names but nobody has); it is reported, and the run goes on without it.
"""
