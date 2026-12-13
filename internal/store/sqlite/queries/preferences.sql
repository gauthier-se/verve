-- name: GetPreferences :one
-- Reads from users, so that a user without preferences is told from a missing user. The columns are
-- those of user_preferences, so that the row converts to sqlcgen.UserPreference.
SELECT
    users.id AS user_id,
    user_preferences.timezone,
    user_preferences.language,
    user_preferences.unit_system,
    user_preferences.unit_weight,
    user_preferences.unit_distance,
    user_preferences.unit_height,
    user_preferences.unit_energy,
    user_preferences.unit_temperature,
    user_preferences.unit_elevation,
    user_preferences.theme,
    user_preferences.week_start,
    user_preferences.sleep_window_start,
    user_preferences.stale_threshold_hours,
    user_preferences.goal_steps,
    user_preferences.goal_sleep_minutes,
    user_preferences.goal_exercise_minutes_per_week,
    user_preferences.max_heart_rate,
    user_preferences.resting_heart_rate,
    user_preferences.zone_method,
    user_preferences.zone_bounds,
    user_preferences.today_layout
FROM users
LEFT JOIN user_preferences ON user_preferences.user_id = users.id
WHERE users.id = ?;

-- name: SetTimezone :one
INSERT INTO user_preferences (user_id, timezone)
VALUES (?, ?)
ON CONFLICT (user_id) DO UPDATE SET timezone = excluded.timezone
RETURNING *;

-- name: SetPreferences :one
INSERT INTO user_preferences (
    user_id, timezone, language, unit_system, unit_weight, unit_distance, unit_height, unit_energy,
    unit_temperature, unit_elevation, theme, week_start, sleep_window_start, stale_threshold_hours,
    goal_steps, goal_sleep_minutes, goal_exercise_minutes_per_week, max_heart_rate,
    resting_heart_rate, zone_method, zone_bounds, today_layout
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (user_id) DO UPDATE SET
    timezone = excluded.timezone,
    language = excluded.language,
    unit_system = excluded.unit_system,
    unit_weight = excluded.unit_weight,
    unit_distance = excluded.unit_distance,
    unit_height = excluded.unit_height,
    unit_energy = excluded.unit_energy,
    unit_temperature = excluded.unit_temperature,
    unit_elevation = excluded.unit_elevation,
    theme = excluded.theme,
    week_start = excluded.week_start,
    sleep_window_start = excluded.sleep_window_start,
    stale_threshold_hours = excluded.stale_threshold_hours,
    goal_steps = excluded.goal_steps,
    goal_sleep_minutes = excluded.goal_sleep_minutes,
    goal_exercise_minutes_per_week = excluded.goal_exercise_minutes_per_week,
    max_heart_rate = excluded.max_heart_rate,
    resting_heart_rate = excluded.resting_heart_rate,
    zone_method = excluded.zone_method,
    zone_bounds = excluded.zone_bounds,
    today_layout = excluded.today_layout
RETURNING *;
