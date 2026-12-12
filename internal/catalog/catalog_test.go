package catalog_test

import (
	"maps"
	"regexp"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/gauthier-se/verve/internal/catalog"
)

// small is a valid catalog with one type of each kind and one unsupported identifier of each form.
const small = `
types:
  - key: heart_rate
    identifier: HKQuantityTypeIdentifierHeartRate
    kind: quantity
    unit: count/min
    aggregation: discrete
    group: heart
  - key: stand_hour
    identifier: HKCategoryTypeIdentifierAppleStandHour
    kind: category
    unit: count
    aggregation: discrete
    group: activity
    values:
      - {key: stood, identifier: HKCategoryValueAppleStandHourStood}
      - {key: idle, identifier: HKCategoryValueAppleStandHourIdle}
unsupported:
  identifiers:
    - HKDataTypeIdentifierAudiogram
  prefixes:
    - HKClinicalTypeIdentifier
`

// parseSmall parses the small catalog.
func parseSmall(t *testing.T) *catalog.Catalog {
	t.Helper()

	c, err := catalog.Parse([]byte(small))
	require.NoError(t, err)

	return c
}

// Given a known identifier, when Lookup runs, then it returns its type.
func TestLookup_KnownIdentifier_ReturnsItsType(t *testing.T) {
	t.Parallel()

	c := parseSmall(t)

	tests := []struct {
		identifier string
		want       catalog.Type
	}{
		{
			identifier: "HKQuantityTypeIdentifierHeartRate",
			want: catalog.Type{
				Key:         "heart_rate",
				Identifier:  "HKQuantityTypeIdentifierHeartRate",
				Kind:        catalog.KindQuantity,
				Unit:        "count/min",
				Aggregation: catalog.AggregationDiscrete,
				Group:       catalog.GroupHeart,
			},
		},
		{
			identifier: "HKCategoryTypeIdentifierAppleStandHour",
			want: catalog.Type{
				Key:         "stand_hour",
				Identifier:  "HKCategoryTypeIdentifierAppleStandHour",
				Kind:        catalog.KindCategory,
				Unit:        "count",
				Aggregation: catalog.AggregationDiscrete,
				Group:       catalog.GroupActivity,
				Values: []catalog.Value{
					{Key: "stood", Identifier: "HKCategoryValueAppleStandHourStood"},
					{Key: "idle", Identifier: "HKCategoryValueAppleStandHourIdle"},
				},
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.identifier, func(t *testing.T) {
			t.Parallel()

			typ, status := c.Lookup(tt.identifier)

			require.Equal(t, catalog.Known, status)
			require.Equal(t, tt.want, typ)
		})
	}
}

// Given an unsupported identifier, listed or starting with an unsupported prefix, when Lookup runs,
// then it reports it as unsupported.
func TestLookup_UnsupportedIdentifier_ReportsUnsupported(t *testing.T) {
	t.Parallel()

	c := parseSmall(t)

	for _, identifier := range []string{
		"HKDataTypeIdentifierAudiogram",
		"HKClinicalTypeIdentifierLabResultRecord",
	} {
		t.Run(identifier, func(t *testing.T) {
			t.Parallel()

			typ, status := c.Lookup(identifier)

			require.Equal(t, catalog.Unsupported, status)
			require.Zero(t, typ)
		})
	}
}

// Given any other identifier, when Lookup runs, then it reports it as unknown.
func TestLookup_OtherIdentifier_ReportsUnknown(t *testing.T) {
	t.Parallel()

	c := parseSmall(t)

	for _, identifier := range []string{
		"HKQuantityTypeIdentifierStepCount",
		"HKDataTypeSleepDurationGoal",
		"heart_rate",
		"",
	} {
		t.Run(identifier, func(t *testing.T) {
			t.Parallel()

			typ, status := c.Lookup(identifier)

			require.Equal(t, catalog.Unknown, status)
			require.Zero(t, typ)
		})
	}
}

// withHAE is a valid catalog whose types and category values list the names of Health Auto Export.
const withHAE = `
types:
  - key: heart_rate
    identifier: HKQuantityTypeIdentifierHeartRate
    kind: quantity
    unit: count/min
    aggregation: discrete
    group: heart
    hae: [heart_rate, pulse]
  - key: resting_heart_rate
    identifier: HKQuantityTypeIdentifierRestingHeartRate
    kind: quantity
    unit: count/min
    aggregation: discrete
    group: heart
  - key: sleep_analysis
    identifier: HKCategoryTypeIdentifierSleepAnalysis
    kind: category
    unit: count
    aggregation: discrete
    group: sleep
    hae: [sleep_analysis]
    values:
      - {key: in_bed, identifier: HKCategoryValueSleepAnalysisInBed, hae: [In Bed]}
      - {key: asleep_unspecified, identifier: HKCategoryValueSleepAnalysisAsleepUnspecified, hae: [Asleep, Unspecified]}
      - {key: awake, identifier: HKCategoryValueSleepAnalysisAwake}
`

// parseWithHAE parses the withHAE catalog.
func parseWithHAE(t *testing.T) *catalog.Catalog {
	t.Helper()

	c, err := catalog.Parse([]byte(withHAE))
	require.NoError(t, err)

	return c
}

// Given hae names on the types of a catalog, when ByHAEName runs with one of them, then it returns
// the type that lists it, whichever of its names it is.
func TestByHAEName_ListedName_ReturnsItsType(t *testing.T) {
	t.Parallel()

	c := parseWithHAE(t)

	for name, identifier := range map[string]string{
		"heart_rate":     "HKQuantityTypeIdentifierHeartRate",
		"pulse":          "HKQuantityTypeIdentifierHeartRate",
		"sleep_analysis": "HKCategoryTypeIdentifierSleepAnalysis",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			typ, ok := c.ByHAEName(name)

			require.True(t, ok)
			require.Equal(t, identifier, typ.Identifier)
		})
	}
}

// Given hae names on the types of a catalog, when ByHAEName runs with a name that no type lists,
// such as a key, an identifier or a name in another case, then it finds nothing.
func TestByHAEName_UnlistedName_FindsNothing(t *testing.T) {
	t.Parallel()

	c := parseWithHAE(t)

	for _, name := range []string{
		"resting_heart_rate",
		"HKQuantityTypeIdentifierHeartRate",
		"Heart_Rate",
		"walking_running_distance",
		"",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			typ, ok := c.ByHAEName(name)

			require.False(t, ok)
			require.Zero(t, typ)
		})
	}
}

// Given hae names on the values of a category type, when ValueByHAEName runs with one of them, then
// it returns the value that lists it, and nothing for a name that no value lists.
func TestValueByHAEName_NameOfAValue_ReturnsTheValue(t *testing.T) {
	t.Parallel()

	typ, ok := parseWithHAE(t).ByHAEName("sleep_analysis")
	require.True(t, ok)

	for name, key := range map[string]string{
		"In Bed":      "in_bed",
		"Asleep":      "asleep_unspecified",
		"Unspecified": "asleep_unspecified",
	} {
		value, ok := typ.ValueByHAEName(name)
		require.True(t, ok, name)
		require.Equal(t, key, value.Key, name)
	}

	for _, name := range []string{"Awake", "in_bed", "in bed", "HKCategoryValueSleepAnalysisInBed", ""} {
		value, ok := typ.ValueByHAEName(name)
		require.False(t, ok, name)
		require.Zero(t, value, name)
	}
}

// Given a type returned by ByHAEName, when the caller changes its hae names, then the catalog keeps
// its own.
func TestByHAEName_ChangedResult_LeavesTheCatalogUnchanged(t *testing.T) {
	t.Parallel()

	c := parseWithHAE(t)

	typ, _ := c.ByHAEName("sleep_analysis")
	typ.HAE[0] = "changed"
	typ.Values[0].HAE[0] = "changed"

	again, ok := c.ByHAEName("sleep_analysis")
	require.True(t, ok)
	require.Equal(t, []string{"sleep_analysis"}, again.HAE)
	require.Equal(t, []string{"In Bed"}, again.Values[0].HAE)
}

// Given a type returned by Lookup, when the caller changes its values, then the catalog keeps its own.
func TestLookup_ChangedResult_LeavesTheCatalogUnchanged(t *testing.T) {
	t.Parallel()

	c := parseSmall(t)

	typ, _ := c.Lookup("HKCategoryTypeIdentifierAppleStandHour")
	typ.Values[0].Key = "changed"

	again, _ := c.Lookup("HKCategoryTypeIdentifierAppleStandHour")
	require.Equal(t, "stood", again.Values[0].Key)
}

// quantity is a valid quantity type whose fields a test replaces.
const quantity = `{key: heart_rate, identifier: HKQuantityTypeIdentifierHeartRate, kind: quantity, unit: count/min, aggregation: discrete, group: heart}`

// Given a catalog file that breaks a rule, when it is parsed, then it fails with an error that names
// the entry.
func TestParse_BrokenRule_FailsNamingTheEntry(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		data string
		want string
	}{
		{
			name: "duplicate key",
			data: "types:\n  - " + quantity + "\n" +
				"  - {key: heart_rate, identifier: HKQuantityTypeIdentifierRestingHeartRate, kind: quantity, unit: count/min, aggregation: discrete, group: heart}\n",
			want: `type "heart_rate" (HKQuantityTypeIdentifierRestingHeartRate): key is already used`,
		},
		{
			name: "duplicate identifier",
			data: "types:\n  - " + quantity + "\n" +
				"  - {key: pulse, identifier: HKQuantityTypeIdentifierHeartRate, kind: quantity, unit: count/min, aggregation: discrete, group: heart}\n",
			want: `type "pulse" (HKQuantityTypeIdentifierHeartRate): identifier is already used`,
		},
		{
			name: "key not in snake case",
			data: "types:\n  - {key: heartRate, identifier: HKQuantityTypeIdentifierHeartRate, kind: quantity, unit: count/min, aggregation: discrete, group: heart}\n",
			want: `type "heartRate" (HKQuantityTypeIdentifierHeartRate): key is not in snake case`,
		},
		{
			name: "missing key",
			data: "types:\n  - {identifier: HKQuantityTypeIdentifierHeartRate, kind: quantity, unit: count/min, aggregation: discrete, group: heart}\n",
			want: `type "" (HKQuantityTypeIdentifierHeartRate): key is not in snake case`,
		},
		{
			name: "missing identifier",
			data: "types:\n  - {key: heart_rate, kind: quantity, unit: count/min, aggregation: discrete, group: heart}\n",
			want: `type "heart_rate" (): identifier is missing`,
		},
		{
			name: "unknown kind",
			data: "types:\n  - {key: heart_rate, identifier: HKQuantityTypeIdentifierHeartRate, kind: correlation, unit: count/min, aggregation: discrete, group: heart}\n",
			want: `type "heart_rate" (HKQuantityTypeIdentifierHeartRate): kind "correlation" is not quantity or category`,
		},
		{
			name: "unit that is not canonical",
			data: "types:\n  - {key: heart_rate, identifier: HKQuantityTypeIdentifierHeartRate, kind: quantity, unit: bpm, aggregation: discrete, group: heart}\n",
			want: `type "heart_rate" (HKQuantityTypeIdentifierHeartRate): unit "bpm" is not a canonical unit`,
		},
		{
			name: "unknown aggregation",
			data: "types:\n  - {key: heart_rate, identifier: HKQuantityTypeIdentifierHeartRate, kind: quantity, unit: count/min, aggregation: average, group: heart}\n",
			want: `type "heart_rate" (HKQuantityTypeIdentifierHeartRate): aggregation "average" is not cumulative or discrete`,
		},
		{
			name: "group not in FR-1",
			data: "types:\n  - {key: heart_rate, identifier: HKQuantityTypeIdentifierHeartRate, kind: quantity, unit: count/min, aggregation: discrete, group: cardio}\n",
			want: `type "heart_rate" (HKQuantityTypeIdentifierHeartRate): group "cardio" is not a display group`,
		},
		{
			name: "category without values",
			data: "types:\n  - {key: stand_hour, identifier: HKCategoryTypeIdentifierAppleStandHour, kind: category, unit: count, aggregation: discrete, group: activity}\n",
			want: `type "stand_hour" (HKCategoryTypeIdentifierAppleStandHour): a category has at least one value`,
		},
		{
			name: "quantity with values",
			data: "types:\n  - {key: heart_rate, identifier: HKQuantityTypeIdentifierHeartRate, kind: quantity, unit: count/min, aggregation: discrete, group: heart, values: [{key: high, identifier: HKCategoryValueHigh}]}\n",
			want: `type "heart_rate" (HKQuantityTypeIdentifierHeartRate): a quantity has no values`,
		},
		{
			name: "duplicate value key",
			data: "types:\n  - {key: stand_hour, identifier: HKCategoryTypeIdentifierAppleStandHour, kind: category, unit: count, aggregation: discrete, group: activity, values: [" +
				"{key: stood, identifier: HKCategoryValueAppleStandHourStood}, {key: stood, identifier: HKCategoryValueAppleStandHourIdle}]}\n",
			want: `type "stand_hour" (HKCategoryTypeIdentifierAppleStandHour): value "stood" (HKCategoryValueAppleStandHourIdle): key is already used`,
		},
		{
			name: "duplicate value identifier",
			data: "types:\n  - {key: stand_hour, identifier: HKCategoryTypeIdentifierAppleStandHour, kind: category, unit: count, aggregation: discrete, group: activity, values: [" +
				"{key: stood, identifier: HKCategoryValueAppleStandHourStood}, {key: idle, identifier: HKCategoryValueAppleStandHourStood}]}\n",
			want: `type "stand_hour" (HKCategoryTypeIdentifierAppleStandHour): value "idle" (HKCategoryValueAppleStandHourStood): identifier is already used`,
		},
		{
			name: "value key not in snake case",
			data: "types:\n  - {key: stand_hour, identifier: HKCategoryTypeIdentifierAppleStandHour, kind: category, unit: count, aggregation: discrete, group: activity, values: [" +
				"{key: Stood, identifier: HKCategoryValueAppleStandHourStood}]}\n",
			want: `type "stand_hour" (HKCategoryTypeIdentifierAppleStandHour): value "Stood" (HKCategoryValueAppleStandHourStood): key is not in snake case`,
		},
		{
			name: "value without identifier",
			data: "types:\n  - {key: stand_hour, identifier: HKCategoryTypeIdentifierAppleStandHour, kind: category, unit: count, aggregation: discrete, group: activity, values: [" +
				"{key: stood}]}\n",
			want: `type "stand_hour" (HKCategoryTypeIdentifierAppleStandHour): value "stood" (): identifier is missing`,
		},
		{
			name: "unsupported identifier of a type",
			data: "types:\n  - " + quantity + "\nunsupported:\n  identifiers: [HKQuantityTypeIdentifierHeartRate]\n",
			want: `unsupported identifier "HKQuantityTypeIdentifierHeartRate": a type has this identifier`,
		},
		{
			name: "duplicate unsupported identifier",
			data: "unsupported:\n  identifiers: [HKDataTypeIdentifierAudiogram, HKDataTypeIdentifierAudiogram]\n",
			want: `unsupported identifier "HKDataTypeIdentifierAudiogram": identifier is already used`,
		},
		{
			name: "unsupported prefix of a type",
			data: "types:\n  - " + quantity + "\nunsupported:\n  prefixes: [HKQuantityTypeIdentifier]\n",
			want: `unsupported prefix "HKQuantityTypeIdentifier": type "heart_rate" (HKQuantityTypeIdentifierHeartRate) starts with it`,
		},
		{
			name: "empty unsupported prefix",
			data: "unsupported:\n  prefixes: [\"\"]\n",
			want: `unsupported prefix "": prefix is missing`,
		},
		{
			name: "hae name of two types",
			data: "types:\n  - {key: heart_rate, identifier: HKQuantityTypeIdentifierHeartRate, kind: quantity, unit: count/min, aggregation: discrete, group: heart, hae: [heart_rate]}\n" +
				"  - {key: resting_heart_rate, identifier: HKQuantityTypeIdentifierRestingHeartRate, kind: quantity, unit: count/min, aggregation: discrete, group: heart, hae: [resting_heart_rate, heart_rate]}\n",
			want: `type "resting_heart_rate" (HKQuantityTypeIdentifierRestingHeartRate): hae name "heart_rate" is already used`,
		},
		{
			name: "hae name listed twice by one type",
			data: "types:\n  - {key: heart_rate, identifier: HKQuantityTypeIdentifierHeartRate, kind: quantity, unit: count/min, aggregation: discrete, group: heart, hae: [heart_rate, heart_rate]}\n",
			want: `type "heart_rate" (HKQuantityTypeIdentifierHeartRate): hae name "heart_rate" is already used`,
		},
		{
			name: "empty hae name",
			data: "types:\n  - {key: heart_rate, identifier: HKQuantityTypeIdentifierHeartRate, kind: quantity, unit: count/min, aggregation: discrete, group: heart, hae: [\"\"]}\n",
			want: `type "heart_rate" (HKQuantityTypeIdentifierHeartRate): hae name is missing`,
		},
		{
			name: "hae name of two values of one type",
			data: "types:\n  - {key: stand_hour, identifier: HKCategoryTypeIdentifierAppleStandHour, kind: category, unit: count, aggregation: discrete, group: activity, values: [" +
				"{key: stood, identifier: HKCategoryValueAppleStandHourStood, hae: [Stood]}, {key: idle, identifier: HKCategoryValueAppleStandHourIdle, hae: [Idle, Stood]}]}\n",
			want: `type "stand_hour" (HKCategoryTypeIdentifierAppleStandHour): value "idle" (HKCategoryValueAppleStandHourIdle): hae name "Stood" is already used`,
		},
		{
			name: "empty hae name of a value",
			data: "types:\n  - {key: stand_hour, identifier: HKCategoryTypeIdentifierAppleStandHour, kind: category, unit: count, aggregation: discrete, group: activity, values: [" +
				"{key: stood, identifier: HKCategoryValueAppleStandHourStood, hae: [\"\"]}]}\n",
			want: `type "stand_hour" (HKCategoryTypeIdentifierAppleStandHour): value "stood" (HKCategoryValueAppleStandHourStood): hae name is missing`,
		},
		{
			name: "dimension not in FR-2",
			data: "types:\n  - {key: body_mass, identifier: HKQuantityTypeIdentifierBodyMass, kind: quantity, unit: kg, aggregation: discrete, group: body, dimension: volume}\n",
			want: `type "body_mass" (HKQuantityTypeIdentifierBodyMass): dimension "volume" is not a dimension`,
		},
		{
			name: "dimension of another unit",
			data: "types:\n  - {key: body_mass, identifier: HKQuantityTypeIdentifierBodyMass, kind: quantity, unit: kg, aggregation: discrete, group: body, dimension: distance}\n",
			want: `type "body_mass" (HKQuantityTypeIdentifierBodyMass): dimension "distance" does not match the unit "kg"`,
		},
		{
			name: "dimension of a unit without dimensions",
			data: "types:\n  - {key: heart_rate, identifier: HKQuantityTypeIdentifierHeartRate, kind: quantity, unit: count/min, aggregation: discrete, group: heart, dimension: speed}\n",
			want: `type "heart_rate" (HKQuantityTypeIdentifierHeartRate): dimension "speed" does not match the unit "count/min"`,
		},
		{
			name: "dimension of a category",
			data: "types:\n  - {key: stand_hour, identifier: HKCategoryTypeIdentifierAppleStandHour, kind: category, unit: count, aggregation: discrete, group: activity, dimension: weight, values: [" +
				"{key: stood, identifier: HKCategoryValueAppleStandHourStood}]}\n",
			want: `type "stand_hour" (HKCategoryTypeIdentifierAppleStandHour): dimension "weight" does not match the unit "count"`,
		},
		{
			name: "display unit of a type of another dimension",
			data: "types:\n  - {key: body_mass, identifier: HKQuantityTypeIdentifierBodyMass, kind: quantity, unit: kg, aggregation: discrete, group: body, dimension: weight, display_unit: g}\n",
			want: `type "body_mass" (HKQuantityTypeIdentifierBodyMass): display unit "g" is only for the dimension mass`,
		},
		{
			name: "display unit of a type without dimension",
			data: "types:\n  - {key: heart_rate, identifier: HKQuantityTypeIdentifierHeartRate, kind: quantity, unit: count/min, aggregation: discrete, group: heart, display_unit: mg}\n",
			want: `type "heart_rate" (HKQuantityTypeIdentifierHeartRate): display unit "mg" is only for the dimension mass`,
		},
		{
			name: "mass without display unit",
			data: "types:\n  - {key: dietary_protein, identifier: HKQuantityTypeIdentifierDietaryProtein, kind: quantity, unit: kg, aggregation: cumulative, group: nutrition, dimension: mass}\n",
			want: `type "dietary_protein" (HKQuantityTypeIdentifierDietaryProtein): a type of the dimension mass has a display unit`,
		},
		{
			name: "mass with a display unit that is not g, mg or mcg",
			data: "types:\n  - {key: dietary_protein, identifier: HKQuantityTypeIdentifierDietaryProtein, kind: quantity, unit: kg, aggregation: cumulative, group: nutrition, dimension: mass, display_unit: lb}\n",
			want: `type "dietary_protein" (HKQuantityTypeIdentifierDietaryProtein): display unit "lb" is not g, mg or mcg`,
		},
		{
			name: "unknown field",
			data: "types:\n  - {key: heart_rate, identifier: HKQuantityTypeIdentifierHeartRate, kind: quantity, unit: count/min, aggregation: discrete, group: heart, name: Heart rate}\n",
			want: "field name not found",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			_, err := catalog.Parse([]byte(tt.data))

			require.ErrorContains(t, err, tt.want)
		})
	}
}

func shipped(t *testing.T) *catalog.Catalog {
	t.Helper()

	c, err := catalog.Shipped()
	require.NoError(t, err)

	return c
}

// Given the shipped catalog, then it lists quantity and category types with every attribute, such as
// the examples of FR-1.
func TestShipped_ListsTheHealthKitTypesWithTheirAttributes(t *testing.T) {
	t.Parallel()

	c := shipped(t)

	tests := []struct {
		identifier  string
		key         string
		kind        catalog.Kind
		unit        string
		aggregation catalog.Aggregation
		group       catalog.Group
	}{
		{"HKQuantityTypeIdentifierHeartRate", "heart_rate", catalog.KindQuantity, "count/min", catalog.AggregationDiscrete, catalog.GroupHeart},
		{"HKQuantityTypeIdentifierStepCount", "step_count", catalog.KindQuantity, "count", catalog.AggregationCumulative, catalog.GroupActivity},
		{"HKQuantityTypeIdentifierActiveEnergyBurned", "active_energy_burned", catalog.KindQuantity, "kcal", catalog.AggregationCumulative, catalog.GroupActivity},
		{"HKQuantityTypeIdentifierBodyMass", "body_mass", catalog.KindQuantity, "kg", catalog.AggregationDiscrete, catalog.GroupBody},
		{"HKQuantityTypeIdentifierOxygenSaturation", "oxygen_saturation", catalog.KindQuantity, "fraction", catalog.AggregationDiscrete, catalog.GroupRespiratory},
		{"HKQuantityTypeIdentifierDietaryWater", "dietary_water", catalog.KindQuantity, "L", catalog.AggregationCumulative, catalog.GroupNutrition},
		{"HKCategoryTypeIdentifierSleepAnalysis", "sleep_analysis", catalog.KindCategory, "count", catalog.AggregationDiscrete, catalog.GroupSleep},
		{"HKCategoryTypeIdentifierHeadache", "headache", catalog.KindCategory, "count", catalog.AggregationDiscrete, catalog.GroupSymptoms},
	}

	for _, tt := range tests {
		t.Run(tt.identifier, func(t *testing.T) {
			t.Parallel()

			typ, status := c.Lookup(tt.identifier)

			require.Equal(t, catalog.Known, status)
			require.Equal(t, tt.key, typ.Key)
			require.Equal(t, tt.identifier, typ.Identifier)
			require.Equal(t, tt.kind, typ.Kind)
			require.Equal(t, tt.unit, typ.Unit)
			require.Equal(t, tt.aggregation, typ.Aggregation)
			require.Equal(t, tt.group, typ.Group)
		})
	}
}

// Given the shipped catalog, then a category lists its values with their key and HealthKit
// identifier, such as asleep_core for HKCategoryValueSleepAnalysisAsleepCore.
func TestShipped_CategoryListsItsValues(t *testing.T) {
	t.Parallel()

	typ, status := shipped(t).Lookup("HKCategoryTypeIdentifierSleepAnalysis")

	require.Equal(t, catalog.Known, status)

	identifiers := make(map[string]string, len(typ.Values))
	for _, v := range typ.Values {
		identifiers[v.Key] = v.Identifier
	}

	require.Equal(t, map[string]string{
		"in_bed":             "HKCategoryValueSleepAnalysisInBed",
		"awake":              "HKCategoryValueSleepAnalysisAwake",
		"asleep_core":        "HKCategoryValueSleepAnalysisAsleepCore",
		"asleep_deep":        "HKCategoryValueSleepAnalysisAsleepDeep",
		"asleep_rem":         "HKCategoryValueSleepAnalysisAsleepREM",
		"asleep_unspecified": "HKCategoryValueSleepAnalysisAsleepUnspecified",
	}, identifiers)
}

// haeMetrics are the health metrics of the supported data page of the help center of Health Auto
// Export (https://help.healthyapps.dev/en/health-auto-export/getting-started/supported-data, as of
// 2026-10-31), as the page names them, with the key of the type of the catalog that each one is.
var haeMetrics = map[string]string{
	// Activity
	"Active Energy":                      "active_energy_burned",
	"Apple Exercise Time":                "exercise_time",
	"Apple Move Time":                    "move_time",
	"Apple Stand Time":                   "stand_time",
	"Basal Energy Burned":                "basal_energy_burned",
	"Cycling Distance":                   "distance_cycling",
	"Distance Downhill Snow Sports":      "distance_downhill_snow_sports",
	"Swimming Distance":                  "distance_swimming",
	"Walking + Running Distance":         "distance_walking_running",
	"Wheelchair Distance":                "distance_wheelchair",
	"Apple Stand Hour":                   "stand_hour",
	"Flights Climbed":                    "flights_climbed",
	"Push Count (Wheelchair)":            "push_count",
	"Swimming Stroke Count":              "swimming_stroke_count",
	"VO2 Max":                            "vo2_max",
	"Step Count":                         "step_count",
	"Cycling Cadence":                    "cycling_cadence",
	"Cycling Functional Threshold Power": "cycling_functional_threshold_power",
	"Cycling Power":                      "cycling_power",
	"Cycling Speed":                      "cycling_speed",
	"Running Power":                      "running_power",
	"Running Speed":                      "running_speed",
	"Apple Sleeping Wrist Temperature":   "sleeping_wrist_temperature",
	"Underwater Depth":                   "underwater_depth",
	"Physical Effort":                    "physical_effort",
	// Body measurements
	"Height":              "height",
	"Weight & Body Mass":  "body_mass",
	"Waist Circumference": "waist_circumference",
	"Body Fat Percentage": "body_fat_percentage",
	"Body Mass Index":     "body_mass_index",
	"Lean Body Mass":      "lean_body_mass",
	// Cardiovascular. Blood Pressure is two types, which the adapter writes.
	"Heart Rate":                 "heart_rate",
	"Resting Heart Rate":         "resting_heart_rate",
	"Heart Rate Variability":     "heart_rate_variability_sdnn",
	"Recovery HRV":               "heart_rate_variability_rmssd",
	"Cardio Recovery":            "heart_rate_recovery_one_minute",
	"Walking Heart Rate Average": "walking_heart_rate_average",
	"Atrial Fibrillation Burden": "atrial_fibrillation_burden",
	// Mobility and walking
	"Walking Speed":                     "walking_speed",
	"Walking Step Length":               "walking_step_length",
	"Walking Asymmetry Percentage":      "walking_asymmetry_percentage",
	"Walking Double Support Percentage": "walking_double_support_percentage",
	"Six-Minute Walking Test Distance":  "six_minute_walk_test_distance",
	"Stair Speed: Up":                   "stair_ascent_speed",
	"Stair Speed: Down":                 "stair_descent_speed",
	"Running Ground Contact Time":       "running_ground_contact_time",
	"Running Stride Length":             "running_stride_length",
	"Running Vertical Oscillation":      "running_vertical_oscillation",
	// Respiratory
	"Respiratory Rate":           "respiratory_rate",
	"Forced Expiratory Volume 1": "forced_expiratory_volume_1",
	"Forced Vital Capacity":      "forced_vital_capacity",
	"Blood Oxygen Saturation":    "oxygen_saturation",
	"Peripheral Perfusion Index": "peripheral_perfusion_index",
	"Peak Expiratory Flow Rate":  "peak_expiratory_flow_rate",
	"Inhaler Usage":              "inhaler_usage",
	// Sleep
	"Sleep Analysis":         "sleep_analysis",
	"Breathing Disturbances": "sleeping_breathing_disturbances",
	// Vital signs
	"Body Temperature":       "body_temperature",
	"Basal Body Temperature": "basal_body_temperature",
	// Nutrition
	"Dietary Energy":      "dietary_energy_consumed",
	"Dietary Water":       "dietary_water",
	"Dietary Sugar":       "dietary_sugar",
	"Cholesterol":         "dietary_cholesterol",
	"Carbohydrates":       "dietary_carbohydrates",
	"Protein":             "dietary_protein",
	"Total Fat":           "dietary_fat_total",
	"Saturated Fat":       "dietary_fat_saturated",
	"Monounsaturated Fat": "dietary_fat_monounsaturated",
	"Polyunsaturated Fat": "dietary_fat_polyunsaturated",
	"Fiber":               "dietary_fiber",
	"Sodium":              "dietary_sodium",
	"Potassium":           "dietary_potassium",
	"Calcium":             "dietary_calcium",
	"Iron":                "dietary_iron",
	"Magnesium":           "dietary_magnesium",
	"Phosphorus":          "dietary_phosphorus",
	"Zinc":                "dietary_zinc",
	"Copper":              "dietary_copper",
	"Manganese":           "dietary_manganese",
	"Selenium":            "dietary_selenium",
	"Iodine":              "dietary_iodine",
	"Chromium":            "dietary_chromium",
	"Molybdenum":          "dietary_molybdenum",
	"Chloride":            "dietary_chloride",
	"Caffeine":            "dietary_caffeine",
	"Biotin":              "dietary_biotin",
	"Folate":              "dietary_folate",
	"Niacin":              "dietary_niacin",
	"Pantothenic Acid":    "dietary_pantothenic_acid",
	"Riboflavin":          "dietary_riboflavin",
	"Thiamin":             "dietary_thiamin",
	"Vitamin A":           "dietary_vitamin_a",
	"Vitamin B6":          "dietary_vitamin_b6",
	"Vitamin B12":         "dietary_vitamin_b12",
	"Vitamin C":           "dietary_vitamin_c",
	"Vitamin D":           "dietary_vitamin_d",
	"Vitamin E":           "dietary_vitamin_e",
	"Vitamin K":           "dietary_vitamin_k",
	// Health records
	"Blood Glucose":    "blood_glucose",
	"Insulin Delivery": "insulin_delivery",
	// Lifestyle
	"Sexual Activity":        "sexual_activity",
	"Handwashing":            "handwashing_event",
	"Toothbrushing":          "toothbrushing_event",
	"Number of Times Fallen": "number_of_times_fallen",
	"Alcohol Consumption":    "number_of_alcoholic_beverages",
	"Blood Alcohol Content":  "blood_alcohol_content",
	"Mindful Minutes":        "mindful_session",
	// Environmental
	"Environmental Audio Exposure": "environmental_audio_exposure",
	"Headphone Audio Exposure":     "headphone_audio_exposure",
	"UV Exposure":                  "uv_exposure",
	"Time in Daylight":             "time_in_daylight",
	"Underwater Temperature":       "water_temperature",
	// Other
	"Electrodermal Activity": "electrodermal_activity",
}

// haeUnlisted are the health metrics of the supported data page that no type lists: Blood Pressure,
// which the adapter writes as its two types.
var haeUnlisted = []string{"Blood Pressure"}

// nonAlphanumeric matches the runs of characters that the snake case of a name of the app joins.
var nonAlphanumeric = regexp.MustCompile(`[^a-z0-9]+`)

// haeName returns the metric name that the app gives to the metric named label on the help center:
// its snake case, as "Walking + Running Distance" gives walking_running_distance.
func haeName(label string) string {
	return strings.Trim(nonAlphanumeric.ReplaceAllString(strings.ToLower(label), "_"), "_")
}

// Given the shipped catalog, then each health metric of the supported data page of the help center
// maps by its name in snake case to its type, and the metrics that no type stores map to none.
func TestShipped_HAEMetricNames_MapToTheirTypes(t *testing.T) {
	t.Parallel()

	c := shipped(t)

	for label, key := range haeMetrics {
		t.Run(label, func(t *testing.T) {
			t.Parallel()

			typ, ok := c.ByHAEName(haeName(label))

			require.True(t, ok, "%s is not listed", haeName(label))
			require.Equal(t, key, typ.Key)
		})
	}

	for _, label := range haeUnlisted {
		_, ok := c.ByHAEName(haeName(label))
		require.False(t, ok, label)
	}

	for label, name := range map[string]string{
		"Walking + Running Distance":       "walking_running_distance",
		"Weight & Body Mass":               "weight_body_mass",
		"Six-Minute Walking Test Distance": "six_minute_walking_test_distance",
		"Stair Speed: Up":                  "stair_speed_up",
		"Push Count (Wheelchair)":          "push_count_wheelchair",
		"VO2 Max":                          "vo2_max",
	} {
		require.Equal(t, name, haeName(label), "the snake case rule of the help center")
	}
}

// Given the shipped catalog, then every value of sleep_analysis lists a hae name, and the sleep
// values of the app map to the values of FR-6 of Health Auto Export endpoint.
func TestShipped_SleepValues_HaveHAENames(t *testing.T) {
	t.Parallel()

	typ, ok := shipped(t).ByHAEName("sleep_analysis")
	require.True(t, ok)

	for _, v := range typ.Values {
		require.NotEmpty(t, v.HAE, "sleep value %s has no hae name", v.Key)
	}

	for name, key := range map[string]string{
		"Awake":       "awake",
		"In Bed":      "in_bed",
		"Core":        "asleep_core",
		"Deep":        "asleep_deep",
		"REM":         "asleep_rem",
		"Asleep":      "asleep_unspecified",
		"Unspecified": "asleep_unspecified",
	} {
		value, ok := typ.ValueByHAEName(name)
		require.True(t, ok, name)
		require.Equal(t, key, value.Key, name)
	}
}

// Given the shipped catalog, then the identifiers of FR-1 that Verve does not store yet are
// unsupported.
func TestShipped_UnsupportedIdentifiersOfFR1(t *testing.T) {
	t.Parallel()

	c := shipped(t)

	for _, identifier := range []string{
		"HKDataTypeIdentifierElectrocardiogram",
		"HKDataTypeIdentifierAudiogram",
		"HKDataTypeIdentifierStateOfMind",
		"HKMedicationDoseEventTypeIdentifierMedicationDoseEvent",
		"HKClinicalTypeIdentifierAllergyRecord",
		"HKClinicalTypeIdentifierLabResultRecord",
	} {
		t.Run(identifier, func(t *testing.T) {
			t.Parallel()

			_, status := c.Lookup(identifier)

			require.Equal(t, catalog.Unsupported, status)
		})
	}
}

// architectureUnits are the canonical units of the Units table of docs/architecture.md.
var architectureUnits = []string{
	"count", "kg", "m", "L", "kcal", "s", "ms", "count/min", "m/s", "W", "degC", "fraction", "mg/dL",
	"mmHg", "mL/(kg.min)", "kcal/(kg.h)", "appleEffortScore", "dBASPL", "L/min", "S", "IU",
}

// fr1Groups are the display groups of FR-1.
var fr1Groups = []catalog.Group{
	"activity", "heart", "body", "sleep", "nutrition", "respiratory", "vitals", "mobility", "hearing",
	"cycle", "symptoms", "other",
}

// Given the entries of the shipped catalog, then keys and identifiers are unique, keys are snake
// case, every unit is a canonical unit of the architecture, every group is one of FR-1, a category
// has at least one value and a quantity none.
func TestShipped_EntriesFollowTheRules(t *testing.T) {
	t.Parallel()

	types := shipped(t).Types()
	require.NotEmpty(t, types)

	snakeCase := regexp.MustCompile(`^[a-z][a-z0-9]*(_[a-z0-9]+)*$`)
	keys := map[string]bool{}
	identifiers := map[string]bool{}
	kinds := map[catalog.Kind]int{}

	for _, typ := range types {
		require.Regexp(t, snakeCase, typ.Key)
		require.False(t, keys[typ.Key], "key %s is used twice", typ.Key)
		require.False(t, identifiers[typ.Identifier], "identifier %s is used twice", typ.Identifier)
		require.Contains(t, architectureUnits, typ.Unit, typ.Key)
		require.Contains(t, fr1Groups, typ.Group, typ.Key)
		require.Contains(t, []catalog.Aggregation{catalog.AggregationCumulative, catalog.AggregationDiscrete}, typ.Aggregation, typ.Key)

		keys[typ.Key], identifiers[typ.Identifier] = true, true
		kinds[typ.Kind]++

		switch typ.Kind {
		case catalog.KindQuantity:
			require.True(t, strings.HasPrefix(typ.Identifier, "HKQuantityTypeIdentifier"), typ.Key)
			require.Empty(t, typ.Values, typ.Key)
		case catalog.KindCategory:
			require.True(t, strings.HasPrefix(typ.Identifier, "HKCategoryTypeIdentifier"), typ.Key)
			require.NotEmpty(t, typ.Values, typ.Key)
		default:
			require.Failf(t, "unknown kind", "type %s has the kind %q", typ.Key, typ.Kind)
		}

		valueKeys := map[string]bool{}
		valueIdentifiers := map[string]bool{}

		for _, v := range typ.Values {
			require.Regexp(t, snakeCase, v.Key, typ.Key)
			require.True(t, strings.HasPrefix(v.Identifier, "HKCategoryValue"), "%s: %s", typ.Key, v.Identifier)
			require.False(t, valueKeys[v.Key], "%s: value key %s is used twice", typ.Key, v.Key)
			require.False(t, valueIdentifiers[v.Identifier], "%s: value identifier %s is used twice", typ.Key, v.Identifier)

			valueKeys[v.Key], valueIdentifiers[v.Identifier] = true, true
		}
	}

	require.Positive(t, kinds[catalog.KindQuantity])
	require.Positive(t, kinds[catalog.KindCategory])
}

// unitDimensions are the dimensions of FR-2 of User preferences and profile that a quantity type of
// each canonical unit can have. A type of another unit has none.
var unitDimensions = map[string][]catalog.Dimension{
	"kg":   {"weight", "mass"},
	"m":    {"distance", "height", "length", "elevation"},
	"kcal": {"energy"},
	"degC": {"temperature"},
	"m/s":  {"speed"},
}

// Given the shipped catalog, then every quantity type whose canonical unit is kg, m, kcal, degC or
// m/s has a dimension that matches the unit, and a type of another unit or a category type has none.
func TestShipped_QuantityTypeOfAUnitWithDimensions_HasADimensionOfItsUnit(t *testing.T) {
	t.Parallel()

	for _, typ := range shipped(t).Types() {
		dimensions, ok := unitDimensions[typ.Unit]
		if typ.Kind != catalog.KindQuantity || !ok {
			require.Empty(t, typ.Dimension, "%s has the unit %s", typ.Key, typ.Unit)

			continue
		}

		require.Contains(t, dimensions, typ.Dimension, "%s has the unit %s", typ.Key, typ.Unit)
	}
}

// Given the shipped catalog, then a type of the dimension mass has a display unit, g, mg or mcg, and
// a type of another dimension or without one has none.
func TestShipped_MassType_HasADisplayUnit(t *testing.T) {
	t.Parallel()

	masses := 0

	for _, typ := range shipped(t).Types() {
		if typ.Dimension != "mass" {
			require.Empty(t, typ.DisplayUnit, "%s is of the dimension %q", typ.Key, typ.Dimension)

			continue
		}

		require.Contains(t, []string{"g", "mg", "mcg"}, typ.DisplayUnit, typ.Key)

		masses++
	}

	require.Positive(t, masses)
}

// typeDimension is the dimension of a type, and the display unit of a mass type.
type typeDimension struct {
	dimension   catalog.Dimension
	displayUnit string
}

// fr2Dimensions are the dimensions of the examples of FR-2 of User preferences and profile, and of
// every other type of the units kg and m, which have several: a nutrient is mass in the unit that the
// Health app shows it in.
var fr2Dimensions = map[string]typeDimension{
	// kg
	"body_mass":                   {"weight", ""},
	"lean_body_mass":              {"weight", ""},
	"dietary_protein":             {"mass", "g"},
	"dietary_carbohydrates":       {"mass", "g"},
	"dietary_sugar":               {"mass", "g"},
	"dietary_fiber":               {"mass", "g"},
	"dietary_fat_total":           {"mass", "g"},
	"dietary_fat_saturated":       {"mass", "g"},
	"dietary_fat_monounsaturated": {"mass", "g"},
	"dietary_fat_polyunsaturated": {"mass", "g"},
	"dietary_cholesterol":         {"mass", "mg"},
	"dietary_sodium":              {"mass", "mg"},
	"dietary_potassium":           {"mass", "mg"},
	"dietary_calcium":             {"mass", "mg"},
	"dietary_iron":                {"mass", "mg"},
	"dietary_magnesium":           {"mass", "mg"},
	"dietary_phosphorus":          {"mass", "mg"},
	"dietary_zinc":                {"mass", "mg"},
	"dietary_copper":              {"mass", "mg"},
	"dietary_manganese":           {"mass", "mg"},
	"dietary_selenium":            {"mass", "mcg"},
	"dietary_iodine":              {"mass", "mcg"},
	"dietary_chromium":            {"mass", "mcg"},
	"dietary_molybdenum":          {"mass", "mcg"},
	"dietary_chloride":            {"mass", "mg"},
	"dietary_vitamin_a":           {"mass", "mcg"},
	"dietary_thiamin":             {"mass", "mg"},
	"dietary_riboflavin":          {"mass", "mg"},
	"dietary_niacin":              {"mass", "mg"},
	"dietary_pantothenic_acid":    {"mass", "mg"},
	"dietary_vitamin_b6":          {"mass", "mg"},
	"dietary_biotin":              {"mass", "mcg"},
	"dietary_folate":              {"mass", "mcg"},
	"dietary_vitamin_b12":         {"mass", "mcg"},
	"dietary_vitamin_c":           {"mass", "mg"},
	"dietary_vitamin_d":           {"mass", "mcg"},
	"dietary_vitamin_e":           {"mass", "mg"},
	"dietary_vitamin_k":           {"mass", "mcg"},
	"dietary_caffeine":            {"mass", "mg"},
	// m
	"distance_walking_running":      {"distance", ""},
	"distance_cycling":              {"distance", ""},
	"distance_wheelchair":           {"distance", ""},
	"distance_swimming":             {"distance", ""},
	"distance_downhill_snow_sports": {"distance", ""},
	"distance_cross_country_skiing": {"distance", ""},
	"distance_paddle_sports":        {"distance", ""},
	"distance_rowing":               {"distance", ""},
	"distance_skating_sports":       {"distance", ""},
	"six_minute_walk_test_distance": {"distance", ""},
	"height":                        {"height", ""},
	"waist_circumference":           {"length", ""},
	"hip_circumference":             {"length", ""},
	"walking_step_length":           {"length", ""},
	"running_stride_length":         {"length", ""},
	"running_vertical_oscillation":  {"length", ""},
	"underwater_depth":              {"elevation", ""},
	// Examples of the other units.
	"active_energy_burned":       {"energy", ""},
	"dietary_energy_consumed":    {"energy", ""},
	"body_temperature":           {"temperature", ""},
	"sleeping_wrist_temperature": {"temperature", ""},
	"walking_speed":              {"speed", ""},
	"running_speed":              {"speed", ""},
}

// Given the examples of FR-2 and the other types of the units kg and m, then each has its dimension,
// and a mass type its display unit, such as body_mass weight, height height, underwater_depth
// elevation, dietary_protein mass in g, dietary_iron in mg and dietary_vitamin_d in mcg.
func TestShipped_ExamplesOfFR2_HaveTheirDimension(t *testing.T) {
	t.Parallel()

	c := shipped(t)

	for key, want := range fr2Dimensions {
		t.Run(key, func(t *testing.T) {
			t.Parallel()

			typ, ok := typeByKey(c, key)
			require.True(t, ok, "%s is not in the catalog", key)
			require.Equal(t, want, typeDimension{typ.Dimension, typ.DisplayUnit})
		})
	}

	for _, typ := range c.Types() {
		if typ.Unit == "kg" || typ.Unit == "m" {
			require.Contains(t, fr2Dimensions, typ.Key, "%s of the unit %s has no expected dimension", typ.Key, typ.Unit)
		}
	}
}

// typeByKey returns the type of c whose key is key.
func typeByKey(c *catalog.Catalog, key string) (catalog.Type, bool) {
	for _, typ := range c.Types() {
		if typ.Key == key {
			return typ, true
		}
	}

	return catalog.Type{}, false
}

// haeSymptoms are the symptoms of the supported data page of the help center of Health Auto Export,
// as the page names them, with the key of the type of the catalog that each one is.
var haeSymptoms = map[string]string{
	"Abdominal Cramps":                       "abdominal_cramps",
	"Bloating":                               "bloating",
	"Constipation":                           "constipation",
	"Diarrhea":                               "diarrhea",
	"Heartburn":                              "heartburn",
	"Nausea":                                 "nausea",
	"Vomiting":                               "vomiting",
	"Appetite Changes":                       "appetite_changes",
	"Chills":                                 "chills",
	"Dizziness":                              "dizziness",
	"Fainting":                               "fainting",
	"Fatigue":                                "fatigue",
	"Fever":                                  "fever",
	"Body Ache":                              "generalized_body_ache",
	"Hot Flashes":                            "hot_flashes",
	"Chest Tightness or Pain":                "chest_tightness_or_pain",
	"Coughing":                               "coughing",
	"Rapid Pounding or Fluttering Heartbeat": "rapid_pounding_or_fluttering_heartbeat",
	"Shortness of Breath":                    "shortness_of_breath",
	"Skipped Heartbeat":                      "skipped_heartbeat",
	"Wheezing":                               "wheezing",
	"Lower Back Pain":                        "lower_back_pain",
	"Headache":                               "headache",
	"Memory Lapse":                           "memory_lapse",
	"Mood Changes":                           "mood_changes",
	"Loss of Smell":                          "loss_of_smell",
	"Loss of Taste":                          "loss_of_taste",
	"Runny Nose":                             "runny_nose",
	"Sore Throat":                            "sore_throat",
	"Sinus Congestion":                       "sinus_congestion",
	"Breast Pain":                            "breast_pain",
	"Menstrual Flow":                         "menstrual_flow",
	"Pelvic Pain":                            "pelvic_pain",
	"Vaginal Dryness":                        "vaginal_dryness",
	"Acne":                                   "acne",
	"Dry Skin":                               "dry_skin",
	"Hair Loss":                              "hair_loss",
	"Night Sweats":                           "night_sweats",
	"Sleep Changes":                          "sleep_changes",
	"Bladder Incontinence":                   "bladder_incontinence",
}

// haeCycleTracking are the cycle tracking types of the same page, with the key of their type.
var haeCycleTracking = map[string]string{
	"Cervical Mucus Quality":        "cervical_mucus_quality",
	"Contraceptive":                 "contraceptive",
	"Infrequent Menstrual Cycle":    "infrequent_menstrual_cycles",
	"Intermenstrual Bleeding":       "intermenstrual_bleeding",
	"Irregular Menstrual Cycles":    "irregular_menstrual_cycles",
	"Lactation":                     "lactation",
	"Menstrual Flow":                "menstrual_flow",
	"Ovulation Test Result":         "ovulation_test_result",
	"Persistent Menstrual Bleeding": "persistent_intermenstrual_bleeding",
	"Pregnancy":                     "pregnancy",
	"Pregnancy Test Result":         "pregnancy_test_result",
	"Progesterone Test Result":      "progesterone_test_result",
	"Prolonged Menstrual Period":    "prolonged_menstrual_periods",
	"Sexual Activity":               "sexual_activity",
}

// Given the shipped catalog, then every symptom and cycle tracking type of the help center lists its
// name under hae, and the heart rate event types list the notification identifiers: the one of the
// help center, and the two of its pattern.
func TestShipped_SymptomCycleAndHeartNotificationNames_MapToTheirTypes(t *testing.T) {
	t.Parallel()

	c := shipped(t)

	names := make(map[string]string, len(haeSymptoms)+len(haeCycleTracking)+3)
	maps.Copy(names, haeSymptoms)
	maps.Copy(names, haeCycleTracking)
	names["high_heart_rate_notification"] = "high_heart_rate_event"
	names["low_heart_rate_notification"] = "low_heart_rate_event"
	names["irregular_heart_rhythm_notification"] = "irregular_heart_rhythm_event"

	for name, key := range names {
		typ, ok := c.ByHAEName(name)

		require.True(t, ok, "%s is not listed", name)
		require.Equal(t, key, typ.Key, name)
	}

	for _, typ := range c.Types() {
		if typ.Group == catalog.GroupSymptoms {
			require.NotEmpty(t, typ.HAE, "symptom %s lists no hae name", typ.Key)
		}
	}
}

// Given the shipped catalog, then every value of a symptom lists the names of the help center, and
// so does every value of a cycle tracking type that has several.
func TestShipped_SymptomAndCycleValues_HaveHAENames(t *testing.T) {
	t.Parallel()

	for _, typ := range shipped(t).Types() {
		listed := len(typ.HAE) > 0 && (typ.Group == catalog.GroupSymptoms || typ.Group == catalog.GroupCycle)
		if !listed || (len(typ.Values) == 1 && typ.Group == catalog.GroupCycle) {
			continue
		}

		for _, v := range typ.Values {
			require.NotEmpty(t, v.HAE, "value %s of %s has no hae name", v.Key, typ.Key)
		}
	}
}

// Given the shipped catalog, then the values of the help center map to the values of their type.
func TestShipped_SymptomAndCycleValueNames_MapToTheirValues(t *testing.T) {
	t.Parallel()

	c := shipped(t)

	tests := []struct {
		typ    string
		values map[string]string
	}{
		{"Headache", map[string]string{
			"Not Present": "not_present", "Mild": "mild", "Moderate": "moderate", "Severe": "severe", "Unspecified": "unspecified",
		}},
		{"Mood Changes", map[string]string{"Present": "present", "Not Present": "not_present"}},
		{"Appetite Changes", map[string]string{
			"Unspecified": "unspecified", "No Change": "no_change", "Decreased": "decreased", "Increased": "increased",
		}},
		{"Menstrual Flow", map[string]string{
			"None": "none", "No Flow": "none", "Unspecified": "unspecified", "Unspecified Flow": "unspecified",
			"Light": "light", "Medium": "medium", "Heavy": "heavy",
		}},
		{"Cervical Mucus Quality", map[string]string{
			"Dry": "dry", "Sticky": "sticky", "Creamy": "creamy", "Watery": "watery", "Egg White": "egg_white",
		}},
		{"Ovulation Test Result", map[string]string{
			"Positive/Peak": "luteinizing_hormone_surge", "High": "estrogen_surge",
			"Negative/Low": "negative", "Indeterminate": "indeterminate",
		}},
		{"Progesterone Test Result", map[string]string{
			"Positive": "positive", "Negative": "negative", "Indeterminate": "indeterminate",
		}},
		{"Pregnancy Test Result", map[string]string{
			"Positive": "positive", "Negative": "negative", "Inconclusive": "indeterminate",
		}},
		{"Contraceptive", map[string]string{
			"Unspecified": "unspecified", "Implant": "implant", "Injection": "injection",
			"Intrauterine Device": "intrauterine_device", "Intravaginal Ring": "intravaginal_ring",
			"Oral": "oral", "Patch": "patch",
		}},
		{"Sexual Activity", map[string]string{"Protected": "not_applicable", "Unprotected": "not_applicable", "Unspecified": "not_applicable"}},
	}

	for _, tt := range tests {
		typ, ok := c.ByHAEName(tt.typ)
		require.True(t, ok, tt.typ)

		for name, key := range tt.values {
			value, ok := typ.ValueByHAEName(name)

			require.True(t, ok, "%s: %s is not listed", tt.typ, name)
			require.Equal(t, key, value.Key, "%s: %s", tt.typ, name)
		}
	}
}
