// Package catalog describes the HealthKit types that Verve knows: the metric type catalog of
// docs/features/data-storage-and-aggregates.md FR-1, shipped with the binary in catalog.yaml, and
// the workout activity type catalog of FR-4, shipped in activities.yaml.
package catalog

import (
	"bytes"
	_ "embed" // for the shipped catalog
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"go.yaml.in/yaml/v3"
)

// Kind is the kind of samples a type holds.
type Kind string

// The kinds of FR-1.
const (
	KindQuantity Kind = "quantity"
	KindCategory Kind = "category"
)

// Known reports whether k is one of the kinds of FR-1.
func (k Kind) Known() bool {
	return k == KindQuantity || k == KindCategory
}

// Aggregation is the aggregation style of a type, the one of HealthKit.
type Aggregation string

// The aggregation styles of FR-1.
const (
	// AggregationCumulative sums values, such as steps or energy.
	AggregationCumulative Aggregation = "cumulative"
	// AggregationDiscrete averages values, such as heart rate or weight.
	AggregationDiscrete Aggregation = "discrete"
)

// Group is the display group of a type.
type Group string

// The display groups of FR-1.
const (
	GroupActivity    Group = "activity"
	GroupHeart       Group = "heart"
	GroupBody        Group = "body"
	GroupSleep       Group = "sleep"
	GroupNutrition   Group = "nutrition"
	GroupRespiratory Group = "respiratory"
	GroupVitals      Group = "vitals"
	GroupMobility    Group = "mobility"
	GroupHearing     Group = "hearing"
	GroupCycle       Group = "cycle"
	GroupSymptoms    Group = "symptoms"
	GroupOther       Group = "other"
)

// Dimension tells how the values of a type are shown in the units of the user (FR-2 of User
// preferences and profile).
type Dimension string

// The dimensions of FR-2 of User preferences and profile.
const (
	// DimensionWeight is a body weight, in kg: shown in the Weight unit.
	DimensionWeight Dimension = "weight"
	// DimensionDistance is a distance, in m: shown in the Distance unit.
	DimensionDistance Dimension = "distance"
	// DimensionHeight is the height of a person, in m: shown in the Height unit.
	DimensionHeight Dimension = "height"
	// DimensionLength is a short length, in m, such as a circumference: shown in cm or in.
	DimensionLength Dimension = "length"
	// DimensionEnergy is an energy, in kcal: shown in the Energy unit.
	DimensionEnergy Dimension = "energy"
	// DimensionTemperature is a temperature, in degC: shown in the Temperature unit.
	DimensionTemperature Dimension = "temperature"
	// DimensionElevation is an elevation or a depth, in m: shown in the Elevation unit.
	DimensionElevation Dimension = "elevation"
	// DimensionSpeed is a speed, in m/s: shown in km/h or mph.
	DimensionSpeed Dimension = "speed"
	// DimensionMass is the mass of a nutrient, in kg: shown in the display unit of its type.
	DimensionMass Dimension = "mass"
)

// dimensionUnits are the canonical units of the dimensions: a type has a dimension of its unit.
var dimensionUnits = map[Dimension]string{
	DimensionWeight:      "kg",
	DimensionDistance:    "m",
	DimensionHeight:      "m",
	DimensionLength:      "m",
	DimensionEnergy:      "kcal",
	DimensionTemperature: "degC",
	DimensionElevation:   "m",
	DimensionSpeed:       "m/s",
	DimensionMass:        "kg",
}

// massDisplayUnits are the units that a type of the dimension mass can be shown in.
var massDisplayUnits = []string{"g", "mg", "mcg"}

// Value is a value of a category type.
type Value struct {
	// Key is what a sample stores, such as asleep_core.
	Key string `yaml:"key"`
	// Identifier is the HealthKit identifier, such as HKCategoryValueSleepAnalysisAsleepCore.
	Identifier string `yaml:"identifier"`
	// HAE lists the names that Health Auto Export gives the value, such as Core (FR-5 of Health Auto
	// Export endpoint).
	HAE []string `yaml:"hae"`
}

// Type is a metric type of the catalog.
type Type struct {
	// Key names the type in the API and in the translations, such as heart_rate.
	Key string `yaml:"key"`
	// Identifier is the HealthKit identifier, such as HKQuantityTypeIdentifierHeartRate.
	Identifier string `yaml:"identifier"`
	Kind       Kind   `yaml:"kind"`
	// Unit is the canonical unit of the values, one of the Units table of docs/architecture.md.
	Unit        string      `yaml:"unit"`
	Aggregation Aggregation `yaml:"aggregation"`
	Group       Group       `yaml:"group"`
	// Dimension tells how the values are shown in the units of the user. A type without one, such as a
	// category type, shows its canonical unit.
	Dimension Dimension `yaml:"dimension"`
	// DisplayUnit is the unit that a type of the dimension mass is shown in, g, mg or mcg, the one of
	// the Health app. A type of another dimension has none.
	DisplayUnit string `yaml:"display_unit"`
	// Values lists the values of a category type. A quantity type has none.
	Values []Value `yaml:"values"`
	// HAE lists the names that Health Auto Export gives the type, such as step_count (FR-5 of Health
	// Auto Export endpoint).
	HAE []string `yaml:"hae"`
}

// ValueByHAEName returns the value of t that lists name among its hae names.
func (t Type) ValueByHAEName(name string) (Value, bool) {
	for _, v := range t.Values {
		if slices.Contains(v.HAE, name) {
			return cloneValue(v), true
		}
	}

	return Value{}, false
}

// Status tells what the catalog knows of an identifier.
type Status int

// The answers of Lookup.
const (
	// Unknown is an identifier that the catalog does not list.
	Unknown Status = iota
	// Known is the identifier of a type of the catalog.
	Known
	// Unsupported is an identifier of data that Verve does not store yet.
	Unsupported
)

// Catalog is the parsed catalog. It never changes once parsed, so that it can be shared.
type Catalog struct {
	types        []Type
	byIdentifier map[string]int // index in types
	byHAEName    map[string]int // index in types
	unsupported  unsupported
}

// unsupported lists the identifiers that are known but unsupported.
type unsupported struct {
	Identifiers []string `yaml:"identifiers"`
	// Prefixes make unsupported every identifier that starts with one of them.
	Prefixes []string `yaml:"prefixes"`
}

// file is the layout of catalog.yaml.
type file struct {
	Types       []Type      `yaml:"types"`
	Unsupported unsupported `yaml:"unsupported"`
}

// shipped is the catalog of the binary.
//
//go:embed catalog.yaml
var shipped string

// Shipped parses the catalog of the binary. Call it once at startup and share the result.
func Shipped() (*Catalog, error) {
	return Parse([]byte(shipped))
}

// Parse reads a catalog in the layout of catalog.yaml.
func Parse(data []byte) (*Catalog, error) {
	dec := yaml.NewDecoder(bytes.NewReader(data))
	dec.KnownFields(true)

	var f file
	if err := dec.Decode(&f); err != nil {
		return nil, fmt.Errorf("parse catalog: %w", err)
	}

	if err := f.validate(); err != nil {
		return nil, fmt.Errorf("parse catalog: %w", err)
	}

	c := &Catalog{
		types:        f.Types,
		byIdentifier: make(map[string]int, len(f.Types)),
		byHAEName:    make(map[string]int),
		unsupported:  f.Unsupported,
	}

	for i, t := range f.Types {
		c.byIdentifier[t.Identifier] = i

		for _, name := range t.HAE {
			c.byHAEName[name] = i
		}
	}

	return c, nil
}

// snakeCase matches a key: lower case words of ASCII letters and digits joined by underscores.
var snakeCase = regexp.MustCompile(`^[a-z][a-z0-9]*(_[a-z0-9]+)*$`)

// validate checks the rules of the catalog, and names the entry that breaks one.
func (f file) validate() error {
	keys := make(map[string]bool, len(f.Types))
	identifiers := make(map[string]bool, len(f.Types))
	haeNames := make(map[string]bool)

	for _, t := range f.Types {
		if err := t.validate(); err != nil {
			return fmt.Errorf("type %q (%s): %w", t.Key, t.Identifier, err)
		}

		if err := validateHAE(t.HAE, haeNames); err != nil {
			return fmt.Errorf("type %q (%s): %w", t.Key, t.Identifier, err)
		}

		if keys[t.Key] {
			return fmt.Errorf("type %q (%s): key is already used", t.Key, t.Identifier)
		}

		if identifiers[t.Identifier] {
			return fmt.Errorf("type %q (%s): identifier is already used", t.Key, t.Identifier)
		}

		keys[t.Key], identifiers[t.Identifier] = true, true
	}

	unsupported := make(map[string]bool, len(f.Unsupported.Identifiers))

	for _, identifier := range f.Unsupported.Identifiers {
		switch {
		case identifier == "":
			return fmt.Errorf("unsupported identifier %q: identifier is missing", identifier)
		case identifiers[identifier]:
			return fmt.Errorf("unsupported identifier %q: a type has this identifier", identifier)
		case unsupported[identifier]:
			return fmt.Errorf("unsupported identifier %q: identifier is already used", identifier)
		}

		unsupported[identifier] = true
	}

	for _, prefix := range f.Unsupported.Prefixes {
		if prefix == "" {
			return fmt.Errorf("unsupported prefix %q: prefix is missing", prefix)
		}

		for _, t := range f.Types {
			if strings.HasPrefix(t.Identifier, prefix) {
				return fmt.Errorf("unsupported prefix %q: type %q (%s) starts with it", prefix, t.Key, t.Identifier)
			}
		}
	}

	return nil
}

// validate checks the rules that apply to one type.
func (t Type) validate() error {
	switch {
	case !snakeCase.MatchString(t.Key):
		return errors.New("key is not in snake case")
	case t.Identifier == "":
		return errors.New("identifier is missing")
	case !t.Kind.Known():
		return fmt.Errorf("kind %q is not quantity or category", t.Kind)
	case !canonicalUnit(t.Unit):
		return fmt.Errorf("unit %q is not a canonical unit", t.Unit)
	case t.Aggregation != AggregationCumulative && t.Aggregation != AggregationDiscrete:
		return fmt.Errorf("aggregation %q is not cumulative or discrete", t.Aggregation)
	case !displayGroup(t.Group):
		return fmt.Errorf("group %q is not a display group", t.Group)
	case t.Kind == KindCategory && len(t.Values) == 0:
		return errors.New("a category has at least one value")
	case t.Kind == KindQuantity && len(t.Values) > 0:
		return errors.New("a quantity has no values")
	}

	if err := t.validateDimension(); err != nil {
		return err
	}

	keys := make(map[string]bool, len(t.Values))
	identifiers := make(map[string]bool, len(t.Values))
	haeNames := make(map[string]bool)

	for _, v := range t.Values {
		if err := validateHAE(v.HAE, haeNames); err != nil {
			return fmt.Errorf("value %q (%s): %w", v.Key, v.Identifier, err)
		}

		switch {
		case !snakeCase.MatchString(v.Key):
			return fmt.Errorf("value %q (%s): key is not in snake case", v.Key, v.Identifier)
		case v.Identifier == "":
			return fmt.Errorf("value %q (%s): identifier is missing", v.Key, v.Identifier)
		case keys[v.Key]:
			return fmt.Errorf("value %q (%s): key is already used", v.Key, v.Identifier)
		case identifiers[v.Identifier]:
			return fmt.Errorf("value %q (%s): identifier is already used", v.Key, v.Identifier)
		}

		keys[v.Key], identifiers[v.Identifier] = true, true
	}

	return nil
}

// validateDimension checks that the dimension of t, when it has one, matches its unit, and that only
// a type of the dimension mass has a display unit, g, mg or mcg.
func (t Type) validateDimension() error {
	if t.Dimension != "" {
		unit, ok := dimensionUnits[t.Dimension]

		switch {
		case !ok:
			return fmt.Errorf("dimension %q is not a dimension", t.Dimension)
		case unit != t.Unit:
			return fmt.Errorf("dimension %q does not match the unit %q", t.Dimension, t.Unit)
		}
	}

	switch {
	case t.Dimension != DimensionMass && t.DisplayUnit != "":
		return fmt.Errorf("display unit %q is only for the dimension mass", t.DisplayUnit)
	case t.Dimension == DimensionMass && t.DisplayUnit == "":
		return errors.New("a type of the dimension mass has a display unit")
	case t.Dimension == DimensionMass && !slices.Contains(massDisplayUnits, t.DisplayUnit):
		return fmt.Errorf("display unit %q is not g, mg or mcg", t.DisplayUnit)
	}

	return nil
}

// validateHAE checks that each name of names is not empty and not in used, the hae names already
// listed in its scope, and adds it to used.
func validateHAE(names []string, used map[string]bool) error {
	for _, name := range names {
		switch {
		case name == "":
			return errors.New("hae name is missing")
		case used[name]:
			return fmt.Errorf("hae name %q is already used", name)
		}

		used[name] = true
	}

	return nil
}

// displayGroup reports whether group is a display group of FR-1.
func displayGroup(group Group) bool {
	switch group {
	case GroupActivity, GroupHeart, GroupBody, GroupSleep, GroupNutrition, GroupRespiratory, GroupVitals,
		GroupMobility, GroupHearing, GroupCycle, GroupSymptoms, GroupOther:
		return true
	}

	return false
}

// Lookup returns the type of a HealthKit identifier and Known, or reports the identifier as
// Unsupported or Unknown with a zero type.
func (c *Catalog) Lookup(identifier string) (Type, Status) {
	if i, ok := c.byIdentifier[identifier]; ok {
		return clone(c.types[i]), Known
	}

	if slices.Contains(c.unsupported.Identifiers, identifier) {
		return Type{}, Unsupported
	}

	for _, prefix := range c.unsupported.Prefixes {
		if strings.HasPrefix(identifier, prefix) {
			return Type{}, Unsupported
		}
	}

	return Type{}, Unknown
}

// ByHAEName returns the type that lists name among its hae names, the names that Health Auto Export
// gives it (FR-5 of Health Auto Export endpoint).
func (c *Catalog) ByHAEName(name string) (Type, bool) {
	i, ok := c.byHAEName[name]
	if !ok {
		return Type{}, false
	}

	return clone(c.types[i]), true
}

// Types returns every type, in the order of the catalog file.
func (c *Catalog) Types() []Type {
	types := make([]Type, 0, len(c.types))
	for _, t := range c.types {
		types = append(types, clone(t))
	}

	return types
}

// clone copies t, so that a caller never changes the catalog.
func clone(t Type) Type {
	if t.Values != nil {
		values := make([]Value, len(t.Values))
		for i, v := range t.Values {
			values[i] = cloneValue(v)
		}

		t.Values = values
	}

	t.HAE = slices.Clone(t.HAE)

	return t
}

// cloneValue copies v, so that a caller never changes the catalog.
func cloneValue(v Value) Value {
	v.HAE = slices.Clone(v.HAE)

	return v
}
