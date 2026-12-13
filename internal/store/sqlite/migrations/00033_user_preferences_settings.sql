-- +goose Up
-- The preferences of M2 (User preferences and profile), each NULL until the user sets it: one
-- column per scalar and per field of the objects units, goals and heartRate. zone_bounds and
-- today_layout are JSON. internal/preferences checks the values, not SQL.
ALTER TABLE user_preferences ADD COLUMN language TEXT; -- en or fr
ALTER TABLE user_preferences ADD COLUMN unit_system TEXT; -- metric or imperial
ALTER TABLE user_preferences ADD COLUMN unit_weight TEXT; -- kg, lb or st
ALTER TABLE user_preferences ADD COLUMN unit_distance TEXT; -- km or mi
ALTER TABLE user_preferences ADD COLUMN unit_height TEXT; -- cm or ftin
ALTER TABLE user_preferences ADD COLUMN unit_energy TEXT; -- kcal or kJ
ALTER TABLE user_preferences ADD COLUMN unit_temperature TEXT; -- degC or degF
ALTER TABLE user_preferences ADD COLUMN unit_elevation TEXT; -- m or ft
ALTER TABLE user_preferences ADD COLUMN theme TEXT; -- light, dark or system
ALTER TABLE user_preferences ADD COLUMN week_start TEXT; -- monday or sunday
ALTER TABLE user_preferences ADD COLUMN sleep_window_start INTEGER; -- hour, 0 to 23
ALTER TABLE user_preferences ADD COLUMN stale_threshold_hours INTEGER; -- 1 to 168
ALTER TABLE user_preferences ADD COLUMN goal_steps INTEGER; -- steps a day
ALTER TABLE user_preferences ADD COLUMN goal_sleep_minutes INTEGER; -- minutes a night
ALTER TABLE user_preferences ADD COLUMN goal_exercise_minutes_per_week INTEGER;
ALTER TABLE user_preferences ADD COLUMN max_heart_rate INTEGER; -- bpm
ALTER TABLE user_preferences ADD COLUMN resting_heart_rate INTEGER; -- bpm
ALTER TABLE user_preferences ADD COLUMN zone_method TEXT; -- percent_max, karvonen or custom
ALTER TABLE user_preferences ADD COLUMN zone_bounds TEXT; -- JSON array of 5 whole numbers
ALTER TABLE user_preferences ADD COLUMN today_layout TEXT; -- JSON array of {"card", "hidden"}
