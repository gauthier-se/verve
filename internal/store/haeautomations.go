package store

import (
	"context"
	"time"
)

// HAEAutomation is the freshness of a Health Auto Export automation of a user (FR-13 of Health Auto
// Export endpoint). Times are in UTC with millisecond precision, zero until set.
type HAEAutomation struct {
	// ID is the automation-id header of its requests, cut to 128 characters.
	ID string
	// Name is the automation-name header of its last request, possibly empty.
	Name string
	// LastRequestAt is the time of its last request.
	LastRequestAt time.Time
	// LastCompletedAt is the time its last import completed.
	LastCompletedAt time.Time
	// LastDataAt is the time its last import that received at least one record completed.
	LastDataAt time.Time
}

// HAEAutomationsRepository stores the Health Auto Export automations of each user. An automation of
// another user is never returned or changed. Times come from the clock of the store.
type HAEAutomationsRepository interface {
	// RecordRequest creates the automation of id of userID, or replaces its name, and sets its last
	// request time to the current time. It returns ErrNotFound for a user that does not exist.
	RecordRequest(ctx context.Context, userID int64, id, name string) error
	// RecordCompleted sets the completion time of the automation of id of userID to the current time,
	// and its data time too when withData. It changes nothing for an automation that the user does
	// not have, such as one forgotten while its import ran.
	RecordCompleted(ctx context.Context, userID int64, id string, withData bool) error
	// List returns the automations of userID, newest request first, then by id.
	List(ctx context.Context, userID int64) ([]HAEAutomation, error)
	// Delete removes the automation of id of userID. It returns ErrNotFound, also for an automation
	// of another user, and removes nothing then.
	Delete(ctx context.Context, userID int64, id string) error
}
