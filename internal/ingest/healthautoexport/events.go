package healthautoexport

import (
	"encoding/json"

	"github.com/gauthier-se/verve/internal/catalog"
	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/store"
)

// cycleStartKey is the metadata entry that marks the first day of a cycle, as the XML export writes
// it (FR-12).
const cycleStartKey = "HKMenstrualCycleStart"

// eventSection is a section of the payload whose items are category samples of the catalog (FR-12).
type eventSection struct {
	// label names an item of the section in a reason.
	label string
	// nameField is the field of an item that names its type.
	nameField string
	// valueField is the field that holds its value, empty for a section whose type has one value.
	valueField string
	// cycleStartField is the boolean field that marks the start of a cycle, empty when there is none.
	cycleStartField string
	// hasSource tells whether an item names its source: the cycle tracking items do not.
	hasSource bool
	// threshold tells whether an item carries a threshold, kept in its metadata.
	threshold bool
}

// The sections of FR-12.
var (
	symptomSection = eventSection{
		label: "symptom", nameField: "name", valueField: "severity", cycleStartField: "cycleStart", hasSource: true,
	}
	cycleTrackingSection = eventSection{
		label: "cycle tracking item", nameField: "name", valueField: "value", cycleStartField: "isCycleStart",
	}
	heartNotificationSection = eventSection{
		label: "heart rate notification", nameField: "heartNotification", hasSource: true, threshold: true,
	}
)

// eventItem returns the record of the item raw of the section s: a category sample of the type of its
// name, whose value is the one of its value field, or else the only value of its type (FR-12). The
// reason of an invalid record names the type, never a value.
func (d *pointDecoder) eventItem(s eventSection, raw json.RawMessage) ingest.Record {
	var p point
	if json.Unmarshal(raw, &p) != nil || p == nil {
		return invalidEvent("", s.label+" is not an object")
	}

	name, ok := p.text(s.nameField)
	if !ok || name == "" {
		return invalidEvent("", s.label+" has no "+s.nameField)
	}

	typ, ok := d.catalog.ByHAEName(name)
	if !ok || typ.Kind != catalog.KindCategory {
		return ingest.Record{Unsupported: &ingest.Unsupported{
			Identifier: name,
			Reason:     "the catalog lists no category type for the " + s.label + " " + name + ", so Verve does not store it",
		}}
	}

	value, reason := eventValue(s, typ, p)
	if reason != "" {
		return invalidEvent(typ.Identifier, s.label+" "+name+" "+reason)
	}

	start, end, ok := d.span(p, "start", "end")
	if !ok {
		return invalidEvent(typ.Identifier, s.label+" "+name+" has a start or an end that is not a date of the app")
	}

	source := store.SourceInfo{Name: unknownSourceName}
	if s.hasSource {
		source = sourceOrUnknown(p["source"])
	}

	metadata := make(map[string]json.RawMessage)

	if s.cycleStartField != "" && string(p[s.cycleStartField]) == "true" {
		metadata[cycleStartKey] = mustMarshal("1")
	}

	if s.threshold && p.has("threshold") {
		metadata["threshold"] = p["threshold"]
	}

	return ingest.Record{Category: &ingest.CategorySample{
		Type: typ.Identifier, Start: start, End: end, Value: value.Identifier, Source: source, Metadata: encode(metadata),
	}}
}

// eventValue returns the value of the item p of the type typ, and otherwise the reason that the item
// is invalid. An empty value, or none, stands for the only value of a type that has one, and so does
// every item of a section without value field.
func eventValue(s eventSection, typ catalog.Type, p point) (catalog.Value, string) {
	var name string

	if s.valueField != "" && p.has(s.valueField) {
		var ok bool
		if name, ok = p.text(s.valueField); !ok {
			return catalog.Value{}, "has a " + s.valueField + " that is not a string"
		}
	}

	if len(typ.Values) == 1 && (s.valueField == "" || name == "") {
		return typ.Values[0], ""
	}

	if value, ok := typ.ValueByHAEName(name); ok {
		return value, ""
	}

	return catalog.Value{}, "has a " + s.valueField + " that the catalog does not list for it"
}

// invalidEvent returns the invalid record of an item of an events section, of the type identifier
// when it has one.
func invalidEvent(identifier, reason string) ingest.Record {
	return ingest.Record{Invalid: &ingest.Invalid{Of: ingest.SampleRecord, Type: identifier, Reason: reason}}
}
