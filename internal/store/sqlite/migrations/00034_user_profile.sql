-- +goose Up
-- The profile of each user (User preferences and profile, FR-7 and FR-9), deleted with them. A user
-- has no row until they set a value or an import stores one. Each value has its origin, user or
-- apple_health, NULL with it. height is the height that the user set only: the height of Apple
-- Health is read from the latest height value, never stored. internal/preferences checks the values.
CREATE TABLE user_profile (
    user_id              INTEGER NOT NULL PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    date_of_birth        TEXT, -- YYYY-MM-DD
    date_of_birth_origin TEXT CHECK (date_of_birth_origin IN ('user', 'apple_health')),
    sex                  TEXT, -- female, male or not_specified
    sex_origin           TEXT CHECK (sex_origin IN ('user', 'apple_health')),
    height               REAL, -- meters, set by the user
    CHECK ((date_of_birth IS NULL) = (date_of_birth_origin IS NULL)),
    CHECK ((sex IS NULL) = (sex_origin IS NULL))
) STRICT;
