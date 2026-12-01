-- name: InsertSample :one
-- Returns no row when the user already has a sample of the natural key.
INSERT INTO samples (user_id, type_id, source_id, start_at, end_at, utc_offset, value, min, max, category, origin,
                     import_id, uuid, natural_key, metadata)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (user_id, natural_key) DO NOTHING
RETURNING id;

-- name: UpdateSampleIfChanged :execrows
UPDATE samples
SET value    = sqlc.arg(value),
    min      = sqlc.narg(min),
    max      = sqlc.narg(max),
    category = sqlc.arg(category)
WHERE user_id = sqlc.arg(user_id)
  AND natural_key = sqlc.arg(natural_key)
  AND (value IS NOT sqlc.arg(value)
    OR min IS NOT sqlc.narg(min)
    OR max IS NOT sqlc.narg(max)
    OR category IS NOT sqlc.arg(category));

-- name: ReplaceSample :execrows
UPDATE samples
SET value = ?,
    min   = ?,
    max   = ?
WHERE user_id = ? AND natural_key = ?;

-- name: AddSampleStats :exec
-- Counts inserted samples of a user and type, and widens the first and last start and the longest
-- duration to theirs.
INSERT INTO sample_stats (user_id, type_id, first_at, last_at, count, longest)
VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (user_id, type_id) DO UPDATE
    SET first_at = min(first_at, excluded.first_at),
        last_at  = max(last_at, excluded.last_at),
        count    = count + excluded.count,
        longest  = max(longest, excluded.longest);

-- name: ListUserSampleStats :many
SELECT *
FROM sample_stats
WHERE user_id = ?
ORDER BY type_id;

-- name: CountUsersSamples :many
-- The primary key of sample_stats, on user then type, bounds the scan to the users asked for.
SELECT user_id, CAST(sum(count) AS INTEGER) AS samples
FROM sample_stats
WHERE user_id IN (sqlc.slice(user_ids))
GROUP BY user_id;

-- name: ListUserSamples :many
-- The samples of a user and type whose start is in a range, oldest first, after a position: those
-- that start after it, or at the same time with a larger id. The index on (user_id, type_id,
-- start_at), which holds the id, gives them in order.
SELECT *
FROM samples
WHERE user_id = sqlc.arg(user_id)
  AND type_id = sqlc.arg(type_id)
  AND start_at >= sqlc.arg(from_at)
  AND start_at < sqlc.arg(to_at)
  AND start_at >= sqlc.arg(after_at)
  AND (start_at > sqlc.arg(after_at) OR id > sqlc.arg(after_id))
ORDER BY start_at, id
LIMIT sqlc.arg(max_samples);

-- name: CountUserSamples :one
-- The samples of a user and type whose start is in a range, counted on the index on (user_id,
-- type_id, start_at) alone.
SELECT count(*)
FROM samples
WHERE user_id = sqlc.arg(user_id)
  AND type_id = sqlc.arg(type_id)
  AND start_at >= sqlc.arg(from_at)
  AND start_at < sqlc.arg(to_at);

-- name: DeleteUserSamples :execrows
DELETE
FROM samples
WHERE id IN (SELECT old.id
             FROM samples AS old
             WHERE old.user_id = sqlc.arg(user_id)
             LIMIT sqlc.arg(batch_size));

-- name: DeleteUserSampleStats :execrows
DELETE
FROM sample_stats
WHERE sample_stats.user_id = sqlc.arg(user_id)
  AND sample_stats.type_id IN (SELECT old.type_id
                               FROM sample_stats AS old
                               WHERE old.user_id = sqlc.arg(user_id)
                               LIMIT sqlc.arg(batch_size));

-- name: DeleteUserSampleByNaturalKey :one
DELETE
FROM samples
WHERE user_id = ? AND natural_key = ?
RETURNING *;

-- name: DeleteDrainedSampleStats :execrows
-- Removes the data availability of a user and type once at least that many of its samples were
-- removed.
DELETE
FROM sample_stats
WHERE user_id = sqlc.arg(user_id) AND type_id = sqlc.arg(type_id) AND count <= sqlc.arg(removed);

-- name: SubtractSampleStats :exec
-- Counts removed samples of a user and type, and narrows the first and last start to those of the
-- samples left, which the index on (user_id, type_id, start_at) gives.
UPDATE sample_stats
SET count    = count - sqlc.arg(removed),
    first_at = (SELECT min(s.start_at) FROM samples AS s WHERE s.user_id = sample_stats.user_id AND s.type_id = sample_stats.type_id),
    last_at  = (SELECT max(s.start_at) FROM samples AS s WHERE s.user_id = sample_stats.user_id AND s.type_id = sample_stats.type_id)
WHERE sample_stats.user_id = sqlc.arg(user_id)
  AND sample_stats.type_id = sqlc.arg(type_id);

-- name: DeleteUserSamplesOfType :many
-- Removes the first samples of a user and type whose start is in a range, in the order of the index
-- on (user_id, type_id, start_at), which holds the id, so that a batch reads no more of the index
-- than it removes.
DELETE
FROM samples
WHERE id IN (SELECT old.id
             FROM samples AS old
             WHERE old.user_id = sqlc.arg(user_id)
               AND old.type_id = sqlc.arg(type_id)
               AND old.start_at >= sqlc.arg(from_at)
               AND old.start_at < sqlc.arg(to_at)
             ORDER BY old.start_at, old.id
             LIMIT sqlc.arg(batch_size))
RETURNING *;

-- name: DeleteUserSamplesOfSource :many
-- Removes the first samples of a source of a user whose start is in a range after a position, in the
-- order of the index on (user_id, source_id, type_id), which holds the id: by type, then id. The
-- index starts at the position, so that a batch does not read again the samples out of the range
-- that the previous batches went past. The unary plus keeps the planner off the index on (user_id,
-- type_id, start_at), which would sort the samples of every source in the range on each batch.
DELETE
FROM samples
WHERE id IN (SELECT old.id
             FROM samples AS old
             WHERE old.user_id = sqlc.arg(user_id)
               AND old.source_id = sqlc.arg(source_id)
               AND (old.type_id, old.id) > (sqlc.arg(after_type_id), sqlc.arg(after_id))
               AND +old.start_at >= sqlc.arg(from_at)
               AND +old.start_at < sqlc.arg(to_at)
             ORDER BY old.type_id, old.id
             LIMIT sqlc.arg(batch_size))
RETURNING *;

-- name: DeleteUserSamplesOfSourceAndType :many
-- Removes the first samples of a source and type of a user whose start is in a range after an id,
-- by id, the order of the index on (user_id, source_id, type_id) for one type. The index starts
-- after the id, so that a batch does not read again the samples out of the range that the previous
-- batches went past. The unary plus keeps the planner off the index on (user_id, type_id,
-- start_at), which would sort the samples of every source in the range on each batch.
DELETE
FROM samples
WHERE id IN (SELECT old.id
             FROM samples AS old
             WHERE old.user_id = sqlc.arg(user_id)
               AND old.source_id = sqlc.arg(source_id)
               AND old.type_id = sqlc.arg(type_id)
               AND old.id > sqlc.arg(after_id)
               AND +old.start_at >= sqlc.arg(from_at)
               AND +old.start_at < sqlc.arg(to_at)
             ORDER BY old.id
             LIMIT sqlc.arg(batch_size))
RETURNING *;

-- name: ListUserSamplesOverlapping :many
-- The samples of a user and type that start in a range or overlap it, oldest first. A sample that
-- overlaps the range starts at most the longest duration of sample_stats before it, which bounds the
-- scan of the index on (user_id, type_id, start_at).
SELECT samples.*
FROM samples
WHERE samples.user_id = sqlc.arg(user_id)
  AND samples.type_id = sqlc.arg(type_id)
  AND samples.start_at >= sqlc.arg(from_at) - coalesce((SELECT st.longest
                                                         FROM sample_stats AS st
                                                         WHERE st.user_id = sqlc.arg(user_id)
                                                           AND st.type_id = sqlc.arg(type_id)), 0)
  AND samples.start_at < sqlc.arg(to_at)
  AND (samples.start_at >= sqlc.arg(from_at) OR samples.end_at > sqlc.arg(from_at))
ORDER BY samples.start_at, samples.id;

-- name: AddSourceStats :exec
-- Counts inserted samples of a source of a user.
INSERT INTO source_stats (user_id, source_id, count)
VALUES (?, ?, ?)
ON CONFLICT (user_id, source_id) DO UPDATE
    SET count = count + excluded.count;

-- name: DeleteUserSourceStats :execrows
DELETE
FROM source_stats
WHERE source_stats.user_id = sqlc.arg(user_id)
  AND source_stats.source_id IN (SELECT old.source_id
                                 FROM source_stats AS old
                                 WHERE old.user_id = sqlc.arg(user_id)
                                 LIMIT sqlc.arg(batch_size));

-- name: ListUserSourcesOfType :many
-- The sources of a user with samples of a type, each found through the index on samples (user_id,
-- source_id, type_id).
SELECT sources.id
FROM sources
WHERE sources.user_id = sqlc.arg(user_id)
  AND EXISTS (SELECT 1
              FROM samples AS s
              WHERE s.user_id = sources.user_id
                AND s.source_id = sources.id
                AND s.type_id = sqlc.arg(type_id))
ORDER BY sources.id;

-- name: ListUserTypesOfSource :many
-- The types a source of a user has samples of: each type of the user, from sample_stats, found
-- through the index on samples (user_id, source_id, type_id), which a scan of the samples of the
-- source would read in full.
SELECT st.type_id
FROM sample_stats AS st
WHERE st.user_id = sqlc.arg(user_id)
  AND EXISTS (SELECT 1
              FROM samples AS s
              WHERE s.user_id = st.user_id
                AND s.source_id = sqlc.arg(source_id)
                AND s.type_id = st.type_id)
ORDER BY st.type_id;

-- name: ListUserSamplesOfSource :many
-- The samples of a source of a user, in the order of the index on samples (user_id, source_id,
-- type_id): by type, then id.
SELECT *
FROM samples
WHERE user_id = sqlc.arg(user_id)
  AND source_id = sqlc.arg(source_id)
ORDER BY type_id, id
LIMIT sqlc.arg(max_samples);

-- name: MoveUserSample :one
-- Moves a sample of a source of a user to another source with a new natural key. Returns no row
-- when the sample is not of the source, and when the user has the new key stored, the sample then
-- left as it is.
UPDATE OR IGNORE samples
SET source_id   = sqlc.arg(to_id),
    natural_key = sqlc.arg(natural_key)
WHERE user_id = sqlc.arg(user_id)
  AND id = sqlc.arg(id)
  AND source_id = sqlc.arg(from_id)
RETURNING id;

-- name: DeleteUserSampleOfSource :one
DELETE
FROM samples
WHERE user_id = sqlc.arg(user_id)
  AND id = sqlc.arg(id)
  AND source_id = sqlc.arg(source_id)
RETURNING *;

-- name: DeleteDrainedSourceStats :execrows
-- Removes the sample count of a source of a user once at least that many samples left it.
DELETE
FROM source_stats
WHERE user_id = sqlc.arg(user_id) AND source_id = sqlc.arg(source_id) AND count <= sqlc.arg(removed);

-- name: SubtractSourceStats :exec
-- Counts samples that left a source of a user.
UPDATE source_stats
SET count = count - sqlc.arg(removed)
WHERE user_id = sqlc.arg(user_id) AND source_id = sqlc.arg(source_id);

-- name: DeleteUserSamplesByIDs :many
-- Removes the samples of a user among ids, found by their primary key.
DELETE
FROM samples
WHERE user_id = sqlc.arg(user_id)
  AND id IN (sqlc.slice(ids))
RETURNING *;

-- name: ExtentOfUserSamplesByIDs :one
-- The number of the samples of a user among ids, with their first start and last end, 0 without
-- samples.
SELECT count(*)                                     AS count,
       CAST(coalesce(min(start_at), 0) AS INTEGER) AS first_start,
       CAST(coalesce(max(end_at), 0) AS INTEGER)   AS last_end
FROM samples
WHERE user_id = sqlc.arg(user_id)
  AND id IN (sqlc.slice(ids));

-- name: ExtentOfUserSamplesOfType :one
-- The samples of a user and type whose start is in a range, as DeleteUserSamplesOfType finds them.
SELECT count(*)                                     AS count,
       CAST(coalesce(min(start_at), 0) AS INTEGER) AS first_start,
       CAST(coalesce(max(end_at), 0) AS INTEGER)   AS last_end
FROM samples
WHERE user_id = sqlc.arg(user_id)
  AND type_id = sqlc.arg(type_id)
  AND start_at >= sqlc.arg(from_at)
  AND start_at < sqlc.arg(to_at);

-- name: ExtentOfUserSamplesOfSource :one
-- The samples of a source of a user whose start is in a range, as DeleteUserSamplesOfSource finds
-- them, through the index on (user_id, source_id, type_id).
SELECT count(*)                                     AS count,
       CAST(coalesce(min(start_at), 0) AS INTEGER) AS first_start,
       CAST(coalesce(max(end_at), 0) AS INTEGER)   AS last_end
FROM samples
WHERE user_id = sqlc.arg(user_id)
  AND source_id = sqlc.arg(source_id)
  AND +start_at >= sqlc.arg(from_at)
  AND +start_at < sqlc.arg(to_at);

-- name: ExtentOfUserSamplesOfSourceAndType :one
-- The samples of a source and type of a user whose start is in a range, as
-- DeleteUserSamplesOfSourceAndType finds them, through the index on (user_id, source_id, type_id).
SELECT count(*)                                     AS count,
       CAST(coalesce(min(start_at), 0) AS INTEGER) AS first_start,
       CAST(coalesce(max(end_at), 0) AS INTEGER)   AS last_end
FROM samples
WHERE user_id = sqlc.arg(user_id)
  AND source_id = sqlc.arg(source_id)
  AND type_id = sqlc.arg(type_id)
  AND +start_at >= sqlc.arg(from_at)
  AND +start_at < sqlc.arg(to_at);
