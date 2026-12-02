-- name: RecordHAEAutomationRequest :exec
INSERT INTO hae_automations (user_id, automation_id, name, last_request_at)
VALUES (?, ?, ?, ?)
ON CONFLICT (user_id, automation_id) DO UPDATE SET
    name = excluded.name,
    last_request_at = excluded.last_request_at;

-- name: RecordHAEAutomationCompleted :exec
UPDATE hae_automations
SET last_completed_at = ?
WHERE user_id = ? AND automation_id = ?;

-- name: RecordHAEAutomationData :exec
UPDATE hae_automations
SET last_data_at = ?
WHERE user_id = ? AND automation_id = ?;

-- name: ListHAEAutomations :many
SELECT * FROM hae_automations
WHERE user_id = ?
ORDER BY last_request_at DESC, automation_id;

-- name: DeleteHAEAutomation :execrows
DELETE FROM hae_automations WHERE user_id = ? AND automation_id = ?;
