-- name: UpsertWorkoutRoute :execrows
-- Stores the route of a workout of a user, replacing the one it had. Writes no row when the user
-- has no such workout. The WHERE clause keeps ON CONFLICT from parsing as a join constraint.
INSERT INTO workout_routes (workout_id, user_id, encoded, min_lat, min_lon, max_lat, max_lon, distance, point_count,
                            polyline)
SELECT w.id,
       w.user_id,
       CAST(sqlc.arg(encoded) AS BLOB),
       CAST(sqlc.arg(min_lat) AS REAL),
       CAST(sqlc.arg(min_lon) AS REAL),
       CAST(sqlc.arg(max_lat) AS REAL),
       CAST(sqlc.arg(max_lon) AS REAL),
       CAST(sqlc.arg(distance) AS REAL),
       CAST(sqlc.arg(point_count) AS INTEGER),
       CAST(sqlc.arg(polyline) AS TEXT)
FROM workouts AS w
WHERE w.id = sqlc.arg(workout_id)
  AND w.user_id = sqlc.arg(user_id)
ON CONFLICT (workout_id) DO UPDATE SET encoded     = excluded.encoded,
                                       min_lat     = excluded.min_lat,
                                       min_lon     = excluded.min_lon,
                                       max_lat     = excluded.max_lat,
                                       max_lon     = excluded.max_lon,
                                       distance    = excluded.distance,
                                       point_count = excluded.point_count,
                                       polyline    = excluded.polyline;

-- name: GetUserWorkoutRoute :one
SELECT *
FROM workout_routes
WHERE user_id = ? AND workout_id = ?;

-- name: ListUserRouteThumbnails :many
SELECT workout_id, min_lat, min_lon, max_lat, max_lon, polyline
FROM workout_routes
WHERE user_id = sqlc.arg(user_id)
  AND workout_id IN (sqlc.slice(workout_ids))
ORDER BY workout_id;

-- name: SumUsersRouteBytes :many
-- The index on user_id bounds the scan to the routes of the users asked for.
SELECT user_id, CAST(sum(length(encoded)) AS INTEGER) AS bytes
FROM workout_routes
WHERE user_id IN (sqlc.slice(user_ids))
GROUP BY user_id;

-- name: DeleteUserWorkoutRoutes :execrows
DELETE
FROM workout_routes
WHERE workout_id IN (SELECT old.workout_id
                     FROM workout_routes AS old
                     WHERE old.user_id = sqlc.arg(user_id)
                     LIMIT sqlc.arg(batch_size));

-- name: DeleteUserWorkoutRoutesOfSource :many
-- Removes the routes of the first workouts with a route of a source of a user whose start is in a
-- range after an id, by workout id, the order of the index on workouts (user_id, source_id), and
-- returns the ids of their workouts. The index starts after the id, so that a batch does not read
-- again the workouts out of the range that the previous batches went past. The unary plus keeps the
-- planner off the index on workouts (user_id, start_at), which would sort the workouts of every
-- source in the range on each batch.
DELETE
FROM workout_routes
WHERE workout_id IN (SELECT w.id
                     FROM workouts AS w
                              JOIN workout_routes AS r ON r.workout_id = w.id
                     WHERE w.user_id = sqlc.arg(user_id)
                       AND w.source_id = sqlc.arg(source_id)
                       AND w.id > sqlc.arg(after_id)
                       AND +w.start_at >= sqlc.arg(from_at)
                       AND +w.start_at < sqlc.arg(to_at)
                     ORDER BY w.id
                     LIMIT sqlc.arg(batch_size))
RETURNING workout_id;
