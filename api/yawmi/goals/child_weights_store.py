"""Optional weights of small goals (cards) under big goals (outcomes): `yawmi.goal_child_weights`."""

from datetime import datetime
from decimal import Decimal
from typing import Protocol

import asyncpg

LIST_WEIGHTS = """
SELECT w.outcome AS parent_ref,
       coalesce(c.external_id, c.id::text) AS child_ref,
       w.weight
FROM yawmi.goal_child_weights AS w
JOIN yawmi.cards AS c ON c.user_id = w.user_id AND c.id = w.card_id
"""

UPSERT_WEIGHT = """
INSERT INTO yawmi.goal_child_weights (outcome, card_id, weight, updated_at)
SELECT o.code, c.id, $3::numeric, $4
FROM yawmi.outcomes AS o
JOIN yawmi.cards AS c ON coalesce(c.external_id, c.id::text) = $2::text
WHERE o.code = $1::text
ON CONFLICT (user_id, outcome, card_id) DO UPDATE
SET weight = EXCLUDED.weight,
    updated_at = EXCLUDED.updated_at
RETURNING outcome
"""

DELETE_WEIGHT = """
DELETE FROM yawmi.goal_child_weights
WHERE outcome = $1::text
  AND card_id IN (
    SELECT id FROM yawmi.cards WHERE coalesce(external_id, id::text) = $2::text
  )
"""

ALL_SQL = (LIST_WEIGHTS, UPSERT_WEIGHT, DELETE_WEIGHT)


class ChildWeightStore(Protocol):
    async def weights_map(self) -> dict[tuple[str, str], float]:
        """Map `(parent_ref, child_ref)` to the stored positive weight."""
        ...

    async def put(self, parent_ref: str, child_ref: str, weight: float, now: datetime) -> bool:
        """Set or update the weight for `(parent_ref, child_ref)`.

        Returns False when the outcome or card does not exist in `yawmi.outcomes` / `yawmi.cards`.
        """
        ...

    async def delete(self, parent_ref: str, child_ref: str) -> bool:
        """Clear any custom weight row for `(parent_ref, child_ref)` (restores default 1)."""
        ...


class AsyncpgChildWeightStore:
    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    async def weights_map(self) -> dict[tuple[str, str], float]:
        rows = await self._pool.fetch(LIST_WEIGHTS)
        return {(r["parent_ref"], r["child_ref"]): float(r["weight"]) for r in rows}

    async def put(self, parent_ref: str, child_ref: str, weight: float, now: datetime) -> bool:
        saved = await self._pool.fetchval(
            UPSERT_WEIGHT, parent_ref, child_ref, Decimal(str(weight)), now
        )
        return saved is not None

    async def delete(self, parent_ref: str, child_ref: str) -> bool:
        res = await self._pool.execute(DELETE_WEIGHT, parent_ref, child_ref)
        return res != "DELETE 0"


class InMemoryChildWeightStore:
    def __init__(self) -> None:
        self.weights: dict[tuple[str, str], float] = {}

    async def weights_map(self) -> dict[tuple[str, str], float]:
        return dict(self.weights)

    async def put(self, parent_ref: str, child_ref: str, weight: float, now: datetime) -> bool:
        del now
        self.weights[(parent_ref, child_ref)] = float(weight)
        return True

    async def delete(self, parent_ref: str, child_ref: str) -> bool:
        return self.weights.pop((parent_ref, child_ref), None) is not None
