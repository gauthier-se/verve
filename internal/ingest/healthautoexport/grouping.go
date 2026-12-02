package healthautoexport

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

// ErrUnknownGrouping is the error of an automation-aggregation header that names no time grouping
// of the app, which fails the import without retry (FR-7): storing points of the wrong length on the
// summarized source would count them next to the raw samples of the same hours.
var ErrUnknownGrouping = errors.New("the time grouping of the automation is not one that Verve reads")

// Grouping is the time grouping of the points of a request, from its automation-aggregation header
// (FR-7). Its zero value is the grouping of an unsummarized request.
type Grouping struct {
	// name is the name of the grouping, empty for an unsummarized request.
	name string
	// fixed is the length of a point of a grouping of fixed length, zero for a calendar grouping.
	fixed time.Duration
	// years, months and days are the length of a point of a calendar grouping.
	years, months, days int
}

// groupings are the time groupings of the app, by their name in lower case.
var groupings = map[string]Grouping{
	"seconds": {name: "Seconds", fixed: time.Second},
	"minutes": {name: "Minutes", fixed: time.Minute},
	"hours":   {name: "Hours", fixed: time.Hour},
	"days":    {name: "Days", days: 1},
	"weeks":   {name: "Weeks", days: 7},
	"months":  {name: "Months", months: 1},
	"years":   {name: "Years", years: 1},
}

// ParseGrouping returns the grouping of a request whose automation-aggregation header is
// aggregation, whatever its case: a grouping of the table of FR-7, or the grouping of an
// unsummarized request for Default, which every workouts automation sends, and for a missing header.
// It returns an error wrapping ErrUnknownGrouping, whose message names aggregation and tells what to
// change in the automation, for another value.
func ParseGrouping(aggregation string) (Grouping, error) {
	name := strings.ToLower(aggregation)
	if name == "" || name == "default" {
		return Grouping{}, nil
	}

	g, ok := groupings[name]
	if !ok {
		return Grouping{}, fmt.Errorf("%w: %q, set Time Grouping to hours in the automation", ErrUnknownGrouping, aggregation)
	}

	return g, nil
}

// Summarized reports whether the points of the request are summarized.
func (g Grouping) Summarized() bool {
	return g.name != ""
}

// end returns the end of a point of g that starts at start: start plus the length of a grouping of
// fixed length, in the offset of start, or plus the calendar length of a calendar grouping in loc,
// so that a day that changes to or from daylight saving time lasts 23 or 25 hours.
func (g Grouping) end(start time.Time, loc *time.Location) time.Time {
	if g.fixed > 0 {
		return start.Add(g.fixed)
	}

	return start.In(loc).AddDate(g.years, g.months, g.days)
}
