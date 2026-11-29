-- +goose Up
-- The block rules of each user (Deletion and block rules FR-4 and FR-8). The id has AUTOINCREMENT,
-- so that the id of an audit event never names a later rule. A rule of the source, type or source and
-- type level holds its target and its time range on the record start, from_at included and to_at
-- excluded, each NULL when unbounded. A record rule holds the natural key of its record, with its
-- source, its type for a sample, and the fields that its key is computed from (Deduplication and
-- source priority FR-1), so that a merge can compute it again (FR-3). The source references
-- (user_id, id) of sources, so that a rule never names the source of another user, and a deleted
-- source takes its rules with it.
CREATE TABLE block_rules (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id        INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    level          TEXT    NOT NULL CHECK (level IN ('record', 'source', 'type', 'source_and_type')),
    source_id      INTEGER, -- NULL for a type rule
    type_id        INTEGER REFERENCES metric_types (id), -- NULL for a source rule and the rule of a workout
    from_at        INTEGER, -- Unix milliseconds, UTC, NULL when unbounded
    to_at          INTEGER CHECK (to_at > from_at), -- Unix milliseconds, UTC, NULL when unbounded
    origin         TEXT    NOT NULL CHECK (origin IN ('manual', 'deletion')),
    blocked        INTEGER NOT NULL DEFAULT 0 CHECK (blocked >= 0),
    created_at     INTEGER NOT NULL, -- Unix milliseconds, UTC
    -- The record of a record rule, every column NULL for the other levels.
    natural_key    BLOB CHECK (length(natural_key) > 0),
    record_kind    TEXT CHECK (record_kind IN ('sample', 'workout')),
    activity       TEXT, -- key of the activity type catalog for a workout, empty for a sample
    start_at       INTEGER, -- Unix milliseconds, UTC
    end_at         INTEGER CHECK (end_at >= start_at), -- Unix milliseconds, UTC
    value          REAL, -- canonical unit of the type, 0 for a workout
    category       TEXT,
    uuid           TEXT, -- uuid of a sample or external id of a workout, empty when it has none
    record_origin  TEXT CHECK (record_origin IN ('xml', 'hae', 'native', 'cli')),
    pre_aggregated INTEGER CHECK (pre_aggregated IN (0, 1)),
    FOREIGN KEY (user_id, source_id) REFERENCES sources (user_id, id) ON DELETE CASCADE,
    CHECK (CASE level
        WHEN 'record' THEN source_id IS NOT NULL AND from_at IS NULL AND to_at IS NULL
            AND natural_key IS NOT NULL AND record_kind IS NOT NULL AND activity IS NOT NULL
            AND start_at IS NOT NULL AND end_at IS NOT NULL AND value IS NOT NULL AND category IS NOT NULL
            AND uuid IS NOT NULL AND record_origin IS NOT NULL AND pre_aggregated IS NOT NULL
            AND ((record_kind = 'sample' AND type_id IS NOT NULL AND activity = '')
              OR (record_kind = 'workout' AND type_id IS NULL AND activity <> ''))
        ELSE natural_key IS NULL AND record_kind IS NULL AND activity IS NULL AND start_at IS NULL
            AND end_at IS NULL AND value IS NULL AND category IS NULL AND uuid IS NULL
            AND record_origin IS NULL AND pre_aggregated IS NULL
            AND (CASE level
                WHEN 'source' THEN source_id IS NOT NULL AND type_id IS NULL
                WHEN 'type' THEN source_id IS NULL AND type_id IS NOT NULL
                ELSE source_id IS NOT NULL AND type_id IS NOT NULL
            END)
    END)
) STRICT;

-- A batch reads the rules of the source, type and source and type levels, whose key is NULL, and
-- the record rules of its keys through this index.
CREATE INDEX block_rules_user_natural_key ON block_rules (user_id, natural_key);
-- The list of the rules page, newest first.
CREATE INDEX block_rules_user_created ON block_rules (user_id, created_at, id);
-- A merge and the deletion of a source find the rules of the source through this index.
CREATE INDEX block_rules_user_source ON block_rules (user_id, source_id);
