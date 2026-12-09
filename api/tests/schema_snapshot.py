"""Catalog snapshots of schema `yawmi`, for comparing two databases (W16).

Used by the baseline and migrate tests. Every query returns plain text rows ordered by name, never
an OID, so two databases of one cluster compare equal exactly when their schema `yawmi` is the same
in everything a request can feel: columns, constraints, indexes, functions (with owner and
security-definer flag), RLS, policies, privileges (table, column, schema, function) and the ledger.
Table owners are not compared (the tests run both databases as one superuser).
"""

import asyncpg

_ACL = """
SELECT {key} AS what, g.grantor::regrole::text AS grantor,
       CASE g.grantee WHEN 0 THEN 'PUBLIC' ELSE g.grantee::regrole::text END AS grantee,
       g.privilege_type AS priv, g.is_grantable AS grantable
FROM {source}, LATERAL aclexplode({acl}) AS g {where}
"""

QUERIES: dict[str, str] = {
    "relations": """
        SELECT c.relname, c.relkind::text, c.relrowsecurity, c.relforcerowsecurity, c.relpersistence::text
        FROM pg_class AS c
        WHERE c.relnamespace = 'yawmi'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
        ORDER BY 1""",
    "columns": """
        SELECT c.relname, a.attname,
               row_number() OVER (PARTITION BY c.oid ORDER BY a.attnum) AS position,
               format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull,
               pg_get_expr(d.adbin, d.adrelid) AS default_expr,
               a.attidentity::text, a.attgenerated::text, a.attstorage::text
        FROM pg_attribute AS a
        JOIN pg_class AS c ON c.oid = a.attrelid
        LEFT JOIN pg_attrdef AS d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE c.relnamespace = 'yawmi'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm')
          AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY 1, 3""",
    "constraints": """
        SELECT c.relname, k.conname, k.contype::text, pg_get_constraintdef(k.oid) AS definition,
               k.convalidated
        FROM pg_constraint AS k JOIN pg_class AS c ON c.oid = k.conrelid
        WHERE c.relnamespace = 'yawmi'::regnamespace
        ORDER BY 1, 2""",
    "indexes": """
        SELECT tablename, indexname, indexdef FROM pg_indexes
        WHERE schemaname = 'yawmi' ORDER BY 1, 2""",
    "views": """
        SELECT viewname, definition FROM pg_views WHERE schemaname = 'yawmi' ORDER BY 1""",
    "functions": """
        SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args,
               pg_get_functiondef(p.oid) AS definition, p.proowner::regrole::text AS owner,
               p.prosecdef, p.provolatile::text, p.proleakproof, coalesce(p.proconfig::text, '')
        FROM pg_proc AS p WHERE p.pronamespace = 'yawmi'::regnamespace ORDER BY 1, 2""",
    "triggers": """
        SELECT c.relname, t.tgname, pg_get_triggerdef(t.oid) AS definition
        FROM pg_trigger AS t JOIN pg_class AS c ON c.oid = t.tgrelid
        WHERE c.relnamespace = 'yawmi'::regnamespace AND NOT t.tgisinternal ORDER BY 1, 2""",
    "sequences": """
        SELECT sequencename, data_type::text, start_value, increment_by
        FROM pg_sequences WHERE schemaname = 'yawmi' ORDER BY 1""",
    "policies": """
        SELECT tablename, policyname, permissive, roles::text, cmd, qual, with_check
        FROM pg_policies WHERE schemaname = 'yawmi' ORDER BY 1, 2""",
    "table_acl": _ACL.format(
        key="c.relname",
        source="pg_class AS c",
        acl="c.relacl",
        where="WHERE c.relnamespace = 'yawmi'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'S')",
    )
    + " ORDER BY 1, 3, 4",
    "column_acl": _ACL.format(
        key="c.relname || '.' || a.attname",
        source="pg_attribute AS a JOIN pg_class AS c ON c.oid = a.attrelid",
        acl="a.attacl",
        where="WHERE c.relnamespace = 'yawmi'::regnamespace AND a.attacl IS NOT NULL",
    )
    + " ORDER BY 1, 3, 4",
    "function_acl": _ACL.format(
        key="p.oid::regprocedure::text",
        source="pg_proc AS p",
        acl="p.proacl",
        where="WHERE p.pronamespace = 'yawmi'::regnamespace",
    )
    + " ORDER BY 1, 3, 4",
    "schema_acl": _ACL.format(
        key="n.nspname",
        source="pg_namespace AS n",
        acl="n.nspacl",
        where="WHERE n.nspname = 'yawmi'",
    )
    + " ORDER BY 1, 3, 4",
    "default_acl": """
        SELECT d.defaclrole::regrole::text, d.defaclobjtype::text, d.defaclacl::text
        FROM pg_default_acl AS d ORDER BY 1, 2, 3""",
    "comments": """
        SELECT 'relation' AS what, c.relname AS name, d.description
        FROM pg_description AS d JOIN pg_class AS c ON c.oid = d.objoid AND d.classoid = 'pg_class'::regclass
        WHERE c.relnamespace = 'yawmi'::regnamespace AND d.objsubid = 0
        UNION ALL
        SELECT 'column', c.relname || '.' || a.attname, d.description
        FROM pg_description AS d JOIN pg_class AS c ON c.oid = d.objoid AND d.classoid = 'pg_class'::regclass
        JOIN pg_attribute AS a ON a.attrelid = c.oid AND a.attnum = d.objsubid
        WHERE c.relnamespace = 'yawmi'::regnamespace AND d.objsubid > 0
        UNION ALL
        SELECT 'function', p.oid::regprocedure::text, d.description
        FROM pg_description AS d JOIN pg_proc AS p ON p.oid = d.objoid AND d.classoid = 'pg_proc'::regclass
        WHERE p.pronamespace = 'yawmi'::regnamespace
        ORDER BY 1, 2""",
    "ledger": "SELECT filename FROM yawmi.schema_migrations ORDER BY 1",
    "seed_users": "SELECT id::text, is_owner, status FROM yawmi.users ORDER BY 1",
}


async def snapshot(conn: asyncpg.Connection) -> dict[str, list[tuple[object, ...]]]:
    """Every catalog query above, as lists of tuples."""
    return {name: [tuple(row) for row in await conn.fetch(sql)] for name, sql in QUERIES.items()}


def differences(
    left: dict[str, list[tuple[object, ...]]], right: dict[str, list[tuple[object, ...]]]
) -> list[str]:
    """What is only on one side, per query, as short lines (empty when the snapshots are equal)."""
    lines: list[str] = []
    for name, rows in left.items():
        only_left = [row for row in rows if row not in right[name]]
        only_right = [row for row in right[name] if row not in rows]
        lines += [f"{name}: only in the first: {row}" for row in only_left]
        lines += [f"{name}: only in the second: {row}" for row in only_right]
    return lines
