-- name: GetProfile :one
-- Reads from users, so that a user without a profile is told from a missing user. The columns are
-- those of user_profile, so that the row converts to sqlcgen.UserProfile.
SELECT
    users.id AS user_id,
    user_profile.date_of_birth,
    user_profile.date_of_birth_origin,
    user_profile.sex,
    user_profile.sex_origin,
    user_profile.height
FROM users
LEFT JOIN user_profile ON user_profile.user_id = users.id
WHERE users.id = ?;

-- name: SetProfile :one
INSERT INTO user_profile (user_id, date_of_birth, date_of_birth_origin, sex, sex_origin, height)
VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (user_id) DO UPDATE SET
    date_of_birth = excluded.date_of_birth,
    date_of_birth_origin = excluded.date_of_birth_origin,
    sex = excluded.sex,
    sex_origin = excluded.sex_origin,
    height = excluded.height
RETURNING *;

-- name: PrefillProfile :exec
-- Stores each value given, NULL for none, with its origin, in place of the value of its field
-- unless that value has the origin user, in one statement, so that a value that the user sets during
-- an import is never overwritten. The expressions of DO UPDATE read the row as it was.
INSERT INTO user_profile (user_id, date_of_birth, date_of_birth_origin, sex, sex_origin)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT (user_id) DO UPDATE SET
    date_of_birth = CASE
        WHEN excluded.date_of_birth IS NULL OR user_profile.date_of_birth_origin IS 'user' THEN user_profile.date_of_birth
        ELSE excluded.date_of_birth
    END,
    date_of_birth_origin = CASE
        WHEN excluded.date_of_birth IS NULL OR user_profile.date_of_birth_origin IS 'user' THEN user_profile.date_of_birth_origin
        ELSE excluded.date_of_birth_origin
    END,
    sex = CASE
        WHEN excluded.sex IS NULL OR user_profile.sex_origin IS 'user' THEN user_profile.sex
        ELSE excluded.sex
    END,
    sex_origin = CASE
        WHEN excluded.sex IS NULL OR user_profile.sex_origin IS 'user' THEN user_profile.sex_origin
        ELSE excluded.sex_origin
    END;
