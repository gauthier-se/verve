-- name: CreateBlockRule :one
INSERT INTO block_rules (user_id, level, source_id, type_id, from_at, to_at, origin, created_at, natural_key,
                         record_kind, activity, start_at, end_at, value, category, uuid, record_origin,
                         pre_aggregated)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
RETURNING *;

-- name: FindEqualScopeBlockRule :one
-- The first rule of a user of the source, type or source and type level of a level, source, type
-- and time range, a NULL matching a NULL.
SELECT *
FROM block_rules
WHERE user_id = sqlc.arg(user_id)
  AND natural_key IS NULL
  AND level = sqlc.arg(level)
  AND source_id IS sqlc.narg(source_id)
  AND type_id IS sqlc.narg(type_id)
  AND from_at IS sqlc.narg(from_at)
  AND to_at IS sqlc.narg(to_at)
ORDER BY id
LIMIT 1;

-- name: FindBlockRuleByNaturalKey :one
-- The first record rule of a user of a natural key outside a source, of any source when it is NULL.
SELECT *
FROM block_rules
WHERE user_id = sqlc.arg(user_id)
  AND natural_key = sqlc.arg(natural_key)
  AND (source_id <> sqlc.narg(outside_source_id) OR sqlc.narg(outside_source_id) IS NULL)
ORDER BY id
LIMIT 1;

-- name: ListScopeBlockRules :many
-- The rules of the source, type and source and type levels of a user, whose key is NULL.
SELECT *
FROM block_rules
WHERE user_id = ?
  AND natural_key IS NULL
ORDER BY id;

-- name: ListBlockRulesOfKeys :many
SELECT *
FROM block_rules
WHERE user_id = sqlc.arg(user_id)
  AND natural_key IN (sqlc.slice(natural_keys))
ORDER BY id;

-- name: AddBlockRuleBlocked :execrows
UPDATE block_rules
SET blocked = blocked + sqlc.arg(blocked)
WHERE user_id = sqlc.arg(user_id)
  AND id = sqlc.arg(id);

-- name: ListSourceBlockRules :many
SELECT *
FROM block_rules
WHERE user_id = ?
  AND source_id = ?
ORDER BY id;

-- name: MoveBlockRule :exec
-- Moves a rule to a source, with its natural key, NULL for a rule of the source or source and type
-- level.
UPDATE block_rules
SET source_id   = sqlc.arg(source_id),
    natural_key = sqlc.narg(natural_key)
WHERE user_id = sqlc.arg(user_id)
  AND id = sqlc.arg(id);

-- name: DeleteBlockRule :exec
DELETE
FROM block_rules
WHERE user_id = ?
  AND id = ?;
