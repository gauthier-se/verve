package httpapi

import (
	"encoding/json"
	"reflect"

	"github.com/danielgtaylor/huma/v2"
)

// Optional is a field of a request body that can be left out, null or a value, which a Go pointer
// cannot tell apart: a PATCH keeps a field left out and unsets a field given as null. Its field tag
// needs omitempty, so that the spec marks it optional.
type Optional[T any] struct {
	// Sent tells that the field was in the body.
	Sent bool
	// Value is the value of the field, nil for null.
	Value *T
}

// UnmarshalJSON records that the field was sent, as null or as a value. encoding/json calls it for
// a field in the body only, null included.
func (o *Optional[T]) UnmarshalJSON(data []byte) error {
	o.Sent = true
	o.Value = nil

	if string(data) == "null" {
		return nil
	}

	var value T
	if err := json.Unmarshal(data, &value); err != nil {
		return err
	}

	o.Value = &value

	return nil
}

// Schema returns the schema of T that also takes null, so that the generated client types the field
// as optional and nullable. A struct, which Huma cannot make nullable, is any of its schema or null.
func (o Optional[T]) Schema(r huma.Registry) *huma.Schema {
	s := r.Schema(reflect.TypeFor[T](), true, "")
	if s.Ref != "" {
		return &huma.Schema{AnyOf: []*huma.Schema{s, {Type: huma.TypeNull}}}
	}

	s.Nullable = true

	return s
}
