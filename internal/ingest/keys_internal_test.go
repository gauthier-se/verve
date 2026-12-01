package ingest

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/store"
)

// Given a stored sample, when BlockedSample gives the record of its record rule, then the record has
// the natural key and the fields of the key of the sample, as stored, and is a pre-aggregated point
// only when its key is the key of a point.
func TestBlockedSample_CopiesTheKeyAndItsFieldsAndTellsAPointByItsKey(t *testing.T) {
	t.Parallel()

	start := time.Date(2026, 11, 2, 8, 0, 0, 0, time.UTC)
	sample := store.Sample{
		TypeID: 12, SourceID: 3, Start: start, End: start.Add(time.Hour), Value: 1234, Origin: store.OriginHAE,
	}

	raw := sample
	raw.NaturalKey = sampleKey(raw, false)

	point := sample
	point.NaturalKey = sampleKey(point, true)

	withUUID := sample
	withUUID.Category, withUUID.Value = "asleep_core", 0
	withUUID.UUID = "9b2c7e14-5a3d-4f8b-b1e6-3c0d9a7f2e58"
	withUUID.NaturalKey = sampleKey(withUUID, false)

	for _, tc := range []struct {
		name          string
		sample        store.Sample
		preAggregated bool
	}{
		{"Raw", raw, false},
		{"Point", point, true},
		{"UUID", withUUID, false},
	} {
		require.Equal(t, store.BlockedRecord{
			Kind:          store.RecordSample,
			NaturalKey:    tc.sample.NaturalKey,
			Start:         tc.sample.Start,
			End:           tc.sample.End,
			Value:         tc.sample.Value,
			Category:      tc.sample.Category,
			UUID:          tc.sample.UUID,
			Origin:        tc.sample.Origin,
			PreAggregated: tc.preAggregated,
		}, BlockedSample(tc.sample), tc.name)
	}
}

// Given a stored workout, when BlockedWorkout gives the record of its record rule, then the record
// has the natural key of the workout, its activity, times, external id and origin.
func TestBlockedWorkout_CopiesTheKeyAndItsFields(t *testing.T) {
	t.Parallel()

	start := time.Date(2026, 11, 2, 8, 0, 0, 0, time.UTC)
	workout := store.Workout{
		SourceID: 3, Origin: store.OriginNative, ExternalID: "9B2C7E14-5A3D-4F8B-B1E6-3C0D9A7F2E58",
		Activity: "running", Start: start, End: start.Add(30 * time.Minute), Duration: 1800,
	}
	workout.NaturalKey = workoutKey(workout)

	require.Equal(t, store.BlockedRecord{
		Kind:       store.RecordWorkout,
		NaturalKey: workout.NaturalKey,
		Activity:   "running",
		Start:      workout.Start,
		End:        workout.End,
		UUID:       workout.ExternalID,
		Origin:     store.OriginNative,
	}, BlockedWorkout(workout))
}
