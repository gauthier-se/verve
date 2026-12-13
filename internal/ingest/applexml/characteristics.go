package applexml

import (
	"encoding/xml"

	"github.com/gauthier-se/verve/internal/ingest"
	"github.com/gauthier-se/verve/internal/preferences"
)

// The attributes of the Me element that prefill the profile (FR-9 of User preferences and
// profile). Its other attributes, such as the blood type and the skin type, are skipped.
const (
	dateOfBirthAttr = "HKCharacteristicTypeIdentifierDateOfBirth"
	sexAttr         = "HKCharacteristicTypeIdentifierBiologicalSex"
)

// profileSexes are the sexes of the profile of the biological sexes of HealthKit.
// HKBiologicalSexNotSet and the values that HealthKit may add leave the profile as it is.
var profileSexes = map[string]string{
	"HKBiologicalSexFemale": preferences.SexFemale,
	"HKBiologicalSexMale":   preferences.SexMale,
	"HKBiologicalSexOther":  preferences.SexNotSpecified,
}

// newCharacteristics returns the characteristics of the attributes of a Me element: its date of
// birth as received, and its sex as a sex of the profile, each empty when it leaves the profile as
// it is.
func newCharacteristics(attrs []xml.Attr) ingest.Record {
	a := attributes(attrs)
	dateOfBirth, _ := a.get(dateOfBirthAttr)
	sex, _ := a.get(sexAttr)

	return ingest.Record{Characteristics: &ingest.Characteristics{DateOfBirth: dateOfBirth, Sex: profileSexes[sex]}}
}
