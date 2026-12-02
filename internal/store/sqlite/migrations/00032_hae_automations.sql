-- +goose Up
-- The freshness of each Health Auto Export automation of each user, by the automation-id of its
-- requests (Health Auto Export endpoint FR-13). The id is the header as the client of an import
-- records it, cut to 128 characters. last_data_at is apart from last_completed_at: a locked iPhone
-- sends empty payloads that complete.
CREATE TABLE hae_automations (
    user_id           INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    automation_id     TEXT    NOT NULL CHECK (length(automation_id) > 0),
    name              TEXT    NOT NULL,
    last_request_at   INTEGER NOT NULL, -- Unix milliseconds, UTC
    last_completed_at INTEGER, -- Unix milliseconds, UTC, NULL until an import completes
    last_data_at      INTEGER, -- Unix milliseconds, UTC, NULL until an import completes with a record
    PRIMARY KEY (user_id, automation_id)
) STRICT;

-- +goose Down
DROP TABLE hae_automations;
