package config

import (
	"bytes"
	"fmt"
	"net/netip"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func writeFile(t *testing.T, content string) string {
	t.Helper()

	path := filepath.Join(t.TempDir(), "verve.yaml")
	require.NoError(t, os.WriteFile(path, []byte(content), 0o600))

	return path
}

// joined returns the individual errors of an errors.Join result.
func joined(t *testing.T, err error) []error {
	t.Helper()

	var multi interface{ Unwrap() []error }
	require.ErrorAs(t, err, &multi)

	return multi.Unwrap()
}

// Given no file and no environment variable, when loading, then the defaults are used.
func TestLoad_Defaults(t *testing.T) {
	t.Parallel()

	cfg, err := Load(LoadOptions{})

	require.NoError(t, err)
	require.Equal(t, "/data", cfg.DataDir)
	require.Equal(t, ":8080", cfg.ListenAddr)
	require.Equal(t, "info", cfg.Log.Level)
	require.Equal(t, "text", cfg.Log.Format)
	require.Equal(t, ByteSize(10_000_000_000), cfg.MaxUploadSize)
	require.Equal(t, ByteSize(1_000_000_000), cfg.MaxIngestBody)
	require.True(t, cfg.PublicURL.IsZero())
	require.Empty(t, cfg.PublicURL.String())
	require.Empty(t, cfg.TrustedProxies)
	require.Empty(t, cfg.MetricsAddr)
	require.Equal(t, 365, cfg.Audit.RetentionDays)
	require.Equal(t, "0 3 * * *", cfg.Backup.Schedule)
	require.Equal(t, 7, cfg.Backup.Keep)
	require.Equal(t, 7, cfg.RawMaxDays)

	def := Default()
	def.Sources = cfg.Sources
	require.Equal(t, def, cfg)
}

// Given no file and no environment variable, then every setting comes from the defaults.
func TestLoad_DefaultSources(t *testing.T) {
	t.Parallel()

	cfg, err := Load(LoadOptions{})

	require.NoError(t, err)
	require.Equal(t, Sources{
		"data_dir":             SourceDefault,
		"listen_addr":          SourceDefault,
		"public_url":           SourceDefault,
		"trusted_proxies":      SourceDefault,
		"secret_key":           SourceDefault,
		"log.level":            SourceDefault,
		"log.format":           SourceDefault,
		"max_upload_size":      SourceDefault,
		"max_ingest_body":      SourceDefault,
		"metrics_addr":         SourceDefault,
		"audit.retention_days": SourceDefault,
		"backup.schedule":      SourceDefault,
		"backup.keep":          SourceDefault,
		"raw_max_days":         SourceDefault,
	}, cfg.Sources)
}

// Given a YAML file passed with --config containing `listen_addr: ":9090"`,
// then the listen address is `:9090`.
func TestLoad_FileSetsValue(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "listen_addr: \":9090\"\n")

	cfg, err := Load(LoadOptions{File: path})

	require.NoError(t, err)
	require.Equal(t, ":9090", cfg.ListenAddr)
	require.Equal(t, SourceFile, cfg.Sources["listen_addr"])
	require.Equal(t, SourceDefault, cfg.Sources["data_dir"])
}

// Given a YAML file passed with VERVE_CONFIG, then it is loaded like --config.
func TestLoad_FileFromVerveConfig(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "listen_addr: \":9090\"\n")

	cfg, err := Load(LoadOptions{Env: map[string]string{"VERVE_CONFIG": path}})

	require.NoError(t, err)
	require.Equal(t, ":9090", cfg.ListenAddr)
	require.Equal(t, SourceFile, cfg.Sources["listen_addr"])
}

// Given both --config and VERVE_CONFIG, then the explicit --config file wins.
func TestLoad_FileOptionWinsOverVerveConfig(t *testing.T) {
	t.Parallel()

	flagFile := writeFile(t, "listen_addr: \":9090\"\n")
	envFile := writeFile(t, "listen_addr: \":9191\"\n")

	cfg, err := Load(LoadOptions{File: flagFile, Env: map[string]string{"VERVE_CONFIG": envFile}})

	require.NoError(t, err)
	require.Equal(t, ":9090", cfg.ListenAddr)
}

// Given nested keys in the YAML file, then they map to the nested settings.
func TestLoad_FileNestedKeys(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "log:\n  level: debug\n  format: json\nmax_upload_size: 512MiB\n")

	cfg, err := Load(LoadOptions{File: path})

	require.NoError(t, err)
	require.Equal(t, "debug", cfg.Log.Level)
	require.Equal(t, "json", cfg.Log.Format)
	require.Equal(t, ByteSize(536_870_912), cfg.MaxUploadSize)
	require.Equal(t, SourceFile, cfg.Sources["log.level"])
	require.Equal(t, SourceFile, cfg.Sources["log.format"])
	require.Equal(t, SourceFile, cfg.Sources["max_upload_size"])
}

// Given the same file and `VERVE_LISTEN_ADDR=:7070`, then the listen address is `:7070`.
func TestLoad_EnvironmentWinsOverFile(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "listen_addr: \":9090\"\n")

	cfg, err := Load(LoadOptions{File: path, Env: map[string]string{"VERVE_LISTEN_ADDR": ":7070"}})

	require.NoError(t, err)
	require.Equal(t, ":7070", cfg.ListenAddr)
	require.Equal(t, SourceEnv, cfg.Sources["listen_addr"])
}

// Given an environment variable set to an empty string, then it is ignored.
func TestLoad_EmptyEnvironmentVariableIsIgnored(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "listen_addr: \":9090\"\n")

	cfg, err := Load(LoadOptions{File: path, Env: map[string]string{"VERVE_LISTEN_ADDR": ""}})

	require.NoError(t, err)
	require.Equal(t, ":9090", cfg.ListenAddr)
	require.Equal(t, SourceFile, cfg.Sources["listen_addr"])
}

// Given nested settings in the environment, then the prefixed variables set them.
func TestLoad_EnvironmentNestedAndTyped(t *testing.T) {
	t.Parallel()

	cfg, err := Load(LoadOptions{Env: map[string]string{
		"VERVE_DATA_DIR":        "/srv/verve",
		"VERVE_LOG_LEVEL":       "warn",
		"VERVE_LOG_FORMAT":      "json",
		"VERVE_MAX_UPLOAD_SIZE": "512MiB",
		"VERVE_MAX_INGEST_BODY": "1048576",
		"VERVE_METRICS_ADDR":    "127.0.0.1:9100",
		"UNRELATED":             "ignored",
	}})

	require.NoError(t, err)
	require.Equal(t, "/srv/verve", cfg.DataDir)
	require.Equal(t, "warn", cfg.Log.Level)
	require.Equal(t, "json", cfg.Log.Format)
	require.Equal(t, ByteSize(536_870_912), cfg.MaxUploadSize)
	require.Equal(t, ByteSize(1_048_576), cfg.MaxIngestBody)
	require.Equal(t, "127.0.0.1:9100", cfg.MetricsAddr)
	require.Equal(t, SourceEnv, cfg.Sources["log.level"])
	require.Equal(t, SourceEnv, cfg.Sources["max_ingest_body"])
}

// Given a YAML file with an unknown key `listen_adress`, then loading fails
// with an error naming the key and the file.
//
//nolint:misspell // the misspelled key is what the test is about
func TestLoad_UnknownKeyInFile(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "listen_adress: \":9090\"\n")

	_, err := Load(LoadOptions{File: path})

	require.Error(t, err)
	require.Contains(t, err.Error(), "listen_adress")
	require.Contains(t, err.Error(), path)
}

// Given an unknown nested key, then the error names its full path.
//
//nolint:misspell // the misspelled key is what the test is about
func TestLoad_UnknownNestedKeyInFile(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "log:\n  levle: debug\n")

	_, err := Load(LoadOptions{File: path})

	require.Error(t, err)
	require.Contains(t, err.Error(), "log.levle")
	require.Contains(t, err.Error(), path)
}

// Given a --config file that does not exist, then loading fails naming the file.
func TestLoad_MissingFile(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "missing.yaml")

	_, err := Load(LoadOptions{File: path})

	require.Error(t, err)
	require.Contains(t, err.Error(), path)
}

// Given a file that is not valid YAML, then loading fails naming the file.
func TestLoad_MalformedFile(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "listen_addr: [\n")

	_, err := Load(LoadOptions{File: path})

	require.Error(t, err)
	require.Contains(t, err.Error(), path)
}

// Given an empty file, then the defaults are used.
func TestLoad_EmptyFile(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "")

	cfg, err := Load(LoadOptions{File: path})

	require.NoError(t, err)
	require.Equal(t, ":8080", cfg.ListenAddr)
}

// Given several invalid values at once, then loading returns all of them,
// each naming the setting (YAML key and environment variable) and the invalid value.
func TestLoad_AggregatesAllErrors(t *testing.T) {
	t.Parallel()

	_, err := Load(LoadOptions{Env: map[string]string{
		"VERVE_TRUSTED_PROXIES": "10.0.0.0/33",
		"VERVE_LOG_LEVEL":       "verbose",
		"VERVE_PUBLIC_URL":      "verve.local",
	}})

	require.Error(t, err)

	errs := joined(t, err)
	require.Len(t, errs, 3)

	msg := err.Error()
	require.Contains(t, msg, `trusted_proxies (VERVE_TRUSTED_PROXIES): invalid value "10.0.0.0/33"`)
	require.Contains(t, msg, `log.level (VERVE_LOG_LEVEL): invalid value "verbose": must be one of debug, info, warn, error`)
	require.Contains(t, msg, `public_url (VERVE_PUBLIC_URL): invalid value "verve.local"`)
}

// Given invalid values in the file, then the errors name the setting, the value and the file,
// and are reported together with the validation errors.
func TestLoad_FileValueErrors(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "max_upload_size: 10XB\nlog:\n  format: xml\n")

	_, err := Load(LoadOptions{File: path})

	require.Error(t, err)
	require.Len(t, joined(t, err), 2)

	msg := err.Error()
	require.Contains(t, msg, path)
	require.Contains(t, msg, `max_upload_size (VERVE_MAX_UPLOAD_SIZE): invalid value "10XB"`)
	require.Contains(t, msg, `log.format (VERVE_LOG_FORMAT): invalid value "xml": must be one of text, json`)
}

// Given a size of zero, then loading fails: uploads and ingestion need a positive limit.
func TestLoad_ZeroSizeIsInvalid(t *testing.T) {
	t.Parallel()

	_, err := Load(LoadOptions{Env: map[string]string{"VERVE_MAX_INGEST_BODY": "0"}})

	require.Error(t, err)
	require.Contains(t, err.Error(), `max_ingest_body (VERVE_MAX_INGEST_BODY): invalid value "0": must be greater than zero`)
}

// Given the default configuration, then audit events are kept 365 days. Given
// VERVE_AUDIT_RETENTION_DAYS or the YAML key audit.retention_days, then that value applies, and the
// environment wins over the file.
func TestLoad_AuditRetentionDays(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		file    string
		environ map[string]string
		want    int
		source  Source
	}{
		{name: "default", want: 365, source: SourceDefault},
		{name: "environment", environ: map[string]string{"VERVE_AUDIT_RETENTION_DAYS": "30"}, want: 30, source: SourceEnv},
		{name: "file", file: "audit:\n  retention_days: 90\n", want: 90, source: SourceFile},
		{name: "100 years", environ: map[string]string{"VERVE_AUDIT_RETENTION_DAYS": "36500"}, want: 36_500, source: SourceEnv},
		{
			name:    "environment over file",
			file:    "audit:\n  retention_days: 90\n",
			environ: map[string]string{"VERVE_AUDIT_RETENTION_DAYS": "30"},
			want:    30,
			source:  SourceEnv,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			opts := LoadOptions{Env: tt.environ}
			if tt.file != "" {
				opts.File = writeFile(t, tt.file)
			}

			cfg, err := Load(opts)

			require.NoError(t, err)
			require.Equal(t, tt.want, cfg.Audit.RetentionDays)
			require.Equal(t, tt.source, cfg.Sources["audit.retention_days"])
		})
	}
}

// Given an audit retention below 1 day, in the environment or the file, then configuration
// validation fails, naming the setting and the value.
func TestLoad_AuditRetentionDaysBelowOneIsInvalid(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		file    string
		environ map[string]string
		value   string
	}{
		{name: "zero in the environment", environ: map[string]string{"VERVE_AUDIT_RETENTION_DAYS": "0"}, value: "0"},
		{name: "negative in the environment", environ: map[string]string{"VERVE_AUDIT_RETENTION_DAYS": "-1"}, value: "-1"},
		{name: "zero in the file", file: "audit:\n  retention_days: 0\n", value: "0"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			opts := LoadOptions{Env: tt.environ}
			if tt.file != "" {
				opts.File = writeFile(t, tt.file)
			}

			_, err := Load(opts)

			require.EqualError(t, err,
				`audit.retention_days (VERVE_AUDIT_RETENTION_DAYS): invalid value "`+tt.value+`": must be at least 1`)
		})
	}
}

// Given an audit retention over 100 years, such as a huge value meant to keep events forever, then
// configuration validation fails: the purge would overflow its cutoff and remove every event. The
// environment parser reads 32 bits, so only the file can hold the huge value.
func TestLoad_AuditRetentionDaysOver100YearsIsInvalid(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		file    string
		environ map[string]string
		value   string
	}{
		{name: "one day over in the environment", environ: map[string]string{"VERVE_AUDIT_RETENTION_DAYS": "36501"}, value: "36501"},
		{name: "huge in the file", file: "audit:\n  retention_days: 1000000000000000\n", value: "1000000000000000"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			opts := LoadOptions{Env: tt.environ}
			if tt.file != "" {
				opts.File = writeFile(t, tt.file)
			}

			_, err := Load(opts)

			require.EqualError(t, err,
				`audit.retention_days (VERVE_AUDIT_RETENTION_DAYS): invalid value "`+tt.value+`": must be at most 36500`)
		})
	}
}

// Given an audit retention that is not a whole number, then loading fails, naming the setting.
func TestLoad_AuditRetentionDaysMustBeAWholeNumber(t *testing.T) {
	t.Parallel()

	_, err := Load(LoadOptions{Env: map[string]string{"VERVE_AUDIT_RETENTION_DAYS": "a year"}})

	require.Error(t, err)
	require.Contains(t, err.Error(), "audit.retention_days (VERVE_AUDIT_RETENTION_DAYS)")
}

// Given the default configuration, then a raw samples read spans at most 7 days. Given
// VERVE_RAW_MAX_DAYS or the YAML key raw_max_days, then that value applies, and the environment wins
// over the file.
func TestLoad_RawMaxDays(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		file    string
		environ map[string]string
		want    int
		source  Source
	}{
		{name: "default", want: 7, source: SourceDefault},
		{name: "environment", environ: map[string]string{"VERVE_RAW_MAX_DAYS": "31"}, want: 31, source: SourceEnv},
		{name: "file", file: "raw_max_days: 14\n", want: 14, source: SourceFile},
		{name: "one day", environ: map[string]string{"VERVE_RAW_MAX_DAYS": "1"}, want: 1, source: SourceEnv},
		{name: "a leap year", file: "raw_max_days: 366\n", want: 366, source: SourceFile},
		{
			name:    "environment over file",
			file:    "raw_max_days: 14\n",
			environ: map[string]string{"VERVE_RAW_MAX_DAYS": "31"},
			want:    31,
			source:  SourceEnv,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			opts := LoadOptions{Env: tt.environ}
			if tt.file != "" {
				opts.File = writeFile(t, tt.file)
			}

			cfg, err := Load(opts)

			require.NoError(t, err)
			require.Equal(t, tt.want, cfg.RawMaxDays)
			require.Equal(t, tt.source, cfg.Sources["raw_max_days"])
		})
	}
}

// Given a raw samples range below 1 day or over 366, in the environment or the file, then
// configuration validation fails, naming the setting and the value.
func TestLoad_RawMaxDaysOutOfRangeIsInvalid(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		file    string
		environ map[string]string
		reason  string
		value   string
	}{
		{name: "zero in the environment", environ: map[string]string{"VERVE_RAW_MAX_DAYS": "0"}, value: "0", reason: "must be at least 1"},
		{name: "negative in the file", file: "raw_max_days: -3\n", value: "-3", reason: "must be at least 1"},
		{name: "over a year in the environment", environ: map[string]string{"VERVE_RAW_MAX_DAYS": "367"}, value: "367", reason: "must be at most 366"},
		{name: "huge in the file", file: "raw_max_days: 1000000000000000\n", value: "1000000000000000", reason: "must be at most 366"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			opts := LoadOptions{Env: tt.environ}
			if tt.file != "" {
				opts.File = writeFile(t, tt.file)
			}

			_, err := Load(opts)

			require.EqualError(t, err, `raw_max_days (VERVE_RAW_MAX_DAYS): invalid value "`+tt.value+`": `+tt.reason)
		})
	}
}

// Given a raw samples range that is not a whole number, then loading fails, naming the setting.
func TestLoad_RawMaxDaysMustBeAWholeNumber(t *testing.T) {
	t.Parallel()

	for _, opts := range []LoadOptions{
		{Env: map[string]string{"VERVE_RAW_MAX_DAYS": "a week"}},
		{Env: map[string]string{"VERVE_RAW_MAX_DAYS": "7.5"}},
	} {
		_, err := Load(opts)

		require.Error(t, err)
		require.Contains(t, err.Error(), "raw_max_days (VERVE_RAW_MAX_DAYS)")
	}
}

// Given the defaults, then backups run daily at 03:00. Given VERVE_BACKUP_SCHEDULE or the YAML key
// backup.schedule with a cron expression, then it replaces the default. Given off, then backups are
// not scheduled: Cron is empty.
func TestLoad_BackupSchedule(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		file    string
		environ map[string]string
		want    string
		cron    string
		source  Source
	}{
		{name: "default", want: "0 3 * * *", cron: "0 3 * * *", source: SourceDefault},
		{
			name:    "environment",
			environ: map[string]string{"VERVE_BACKUP_SCHEDULE": "30 1 * * 0"},
			want:    "30 1 * * 0",
			cron:    "30 1 * * 0",
			source:  SourceEnv,
		},
		{name: "file", file: "backup:\n  schedule: \"15 */6 * * *\"\n", want: "15 */6 * * *", cron: "15 */6 * * *", source: SourceFile},
		{name: "off in the environment", environ: map[string]string{"VERVE_BACKUP_SCHEDULE": "off"}, want: "off", source: SourceEnv},
		{name: "off in the file", file: "backup:\n  schedule: \"off\"\n", want: "off", source: SourceFile},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			opts := LoadOptions{Env: tt.environ}
			if tt.file != "" {
				opts.File = writeFile(t, tt.file)
			}

			cfg, err := Load(opts)

			require.NoError(t, err)
			require.Equal(t, tt.want, cfg.Backup.Schedule)
			require.Equal(t, tt.cron, cfg.Backup.Cron())
			require.Equal(t, tt.source, cfg.Sources["backup.schedule"])
		})
	}
}

// Given a backup schedule that is neither off nor a cron expression with the five standard fields
// that matches a date, then configuration validation fails, naming the setting and the value.
func TestLoad_InvalidBackupScheduleIsInvalid(t *testing.T) {
	t.Parallel()

	for _, schedule := range []string{
		"daily",
		"Off",
		"0 3 * *",
		"0 0 3 * * *",
		"99 3 * * *",
		"0 3 30 2 *",
		"@daily",
		"CRON_TZ=Europe/Paris 0 3 * * *",
	} {
		t.Run(schedule, func(t *testing.T) {
			t.Parallel()

			_, err := Load(LoadOptions{Env: map[string]string{"VERVE_BACKUP_SCHEDULE": schedule}})

			require.ErrorContains(t, err,
				`backup.schedule (VERVE_BACKUP_SCHEDULE): invalid value "`+schedule+`": must be off or a cron expression`)
		})
	}
}

// Given an empty backup schedule in the file, then configuration validation fails rather than
// disabling backups silently: off disables them.
func TestLoad_EmptyBackupScheduleInTheFileIsInvalid(t *testing.T) {
	t.Parallel()

	_, err := Load(LoadOptions{File: writeFile(t, "backup:\n  schedule: \"\"\n")})

	require.ErrorContains(t, err, `backup.schedule (VERVE_BACKUP_SCHEDULE): invalid value "": must be off or a cron expression`)
}

// Given the defaults, then 7 scheduled backups are kept. Given VERVE_BACKUP_KEEP or the YAML key
// backup.keep, then that number applies, and the environment wins over the file.
func TestLoad_BackupKeep(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		file    string
		environ map[string]string
		want    int
		source  Source
	}{
		{name: "default", want: 7, source: SourceDefault},
		{name: "environment", environ: map[string]string{"VERVE_BACKUP_KEEP": "30"}, want: 30, source: SourceEnv},
		{name: "file", file: "backup:\n  keep: 14\n", want: 14, source: SourceFile},
		{name: "one", environ: map[string]string{"VERVE_BACKUP_KEEP": "1"}, want: 1, source: SourceEnv},
		{
			name:    "environment over file",
			file:    "backup:\n  keep: 14\n",
			environ: map[string]string{"VERVE_BACKUP_KEEP": "30"},
			want:    30,
			source:  SourceEnv,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			opts := LoadOptions{Env: tt.environ}
			if tt.file != "" {
				opts.File = writeFile(t, tt.file)
			}

			cfg, err := Load(opts)

			require.NoError(t, err)
			require.Equal(t, tt.want, cfg.Backup.Keep)
			require.Equal(t, tt.source, cfg.Sources["backup.keep"])
		})
	}
}

// Given a number of backups to keep below 1, then configuration validation fails: retention would
// remove the backup that just ran.
func TestLoad_BackupKeepBelowOneIsInvalid(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		file    string
		environ map[string]string
		value   string
	}{
		{name: "zero in the environment", environ: map[string]string{"VERVE_BACKUP_KEEP": "0"}, value: "0"},
		{name: "negative in the environment", environ: map[string]string{"VERVE_BACKUP_KEEP": "-1"}, value: "-1"},
		{name: "zero in the file", file: "backup:\n  keep: 0\n", value: "0"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			opts := LoadOptions{Env: tt.environ}
			if tt.file != "" {
				opts.File = writeFile(t, tt.file)
			}

			_, err := Load(opts)

			require.EqualError(t, err, `backup.keep (VERVE_BACKUP_KEEP): invalid value "`+tt.value+`": must be at least 1`)
		})
	}
}

// Given a size `10XB` or `-1` in the environment, then loading fails.
func TestLoad_InvalidSizesFromEnvironment(t *testing.T) {
	t.Parallel()

	_, err := Load(LoadOptions{Env: map[string]string{
		"VERVE_MAX_UPLOAD_SIZE": "10XB",
		"VERVE_MAX_INGEST_BODY": "-1",
	}})

	require.Error(t, err)
	require.Contains(t, err.Error(), `max_upload_size (VERVE_MAX_UPLOAD_SIZE): invalid value "10XB"`)
	require.Contains(t, err.Error(), `max_ingest_body (VERVE_MAX_INGEST_BODY): invalid value "-1"`)
}

// Given VERVE_PUBLIC_URL, then only absolute http(s) URLs without a sub-path are accepted,
// and a trailing `/` is normalized away.
func TestLoad_PublicURL(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		in      string
		want    string
		wantErr string
	}{
		{name: "https", in: "https://verve.example.com", want: "https://verve.example.com"},
		{name: "trailing slash", in: "https://verve.example.com/", want: "https://verve.example.com"},
		{name: "http with port", in: "http://localhost:8080", want: "http://localhost:8080"},
		{name: "sub-path", in: "https://verve.example.com/sub", wantErr: "sub-path"},
		{name: "sub-path with slash", in: "https://verve.example.com/sub/", wantErr: "sub-path"},
		{name: "no scheme", in: "verve.local", wantErr: "http or https"},
		{name: "other scheme", in: "ftp://verve.example.com", wantErr: "http or https"},
		{name: "no host", in: "https://", wantErr: "host"},
		{name: "query", in: "https://verve.example.com?x=1", wantErr: "query"},
		{name: "fragment", in: "https://verve.example.com#x", wantErr: "fragment"},
		{name: "user info", in: "https://user:pass@verve.example.com", wantErr: "user info"}, //nolint:gosec // G101: fake credentials, rejected by the test
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			cfg, err := Load(LoadOptions{Env: map[string]string{"VERVE_PUBLIC_URL": tt.in}})

			if tt.wantErr != "" {
				require.Error(t, err)
				require.Contains(t, err.Error(), `public_url (VERVE_PUBLIC_URL): invalid value "`+tt.in+`"`)
				require.Contains(t, err.Error(), tt.wantErr)

				return
			}

			require.NoError(t, err)
			require.False(t, cfg.PublicURL.IsZero())
			require.Equal(t, tt.want, cfg.PublicURL.String())
			require.Equal(t, tt.want, cfg.PublicURL.URL().String())
		})
	}
}

// Given `VERVE_TRUSTED_PROXIES="10.0.0.0/8, 172.16.0.0/12,fd00::/8"`, then three prefixes
// are parsed; a single address is accepted as a host prefix.
func TestLoad_TrustedProxiesFromEnvironment(t *testing.T) {
	t.Parallel()

	tests := []struct {
		in   string
		want Prefixes
	}{
		{
			in: "10.0.0.0/8, 172.16.0.0/12,fd00::/8",
			want: Prefixes{
				netip.MustParsePrefix("10.0.0.0/8"),
				netip.MustParsePrefix("172.16.0.0/12"),
				netip.MustParsePrefix("fd00::/8"),
			},
		},
		{in: "192.168.1.10", want: Prefixes{netip.MustParsePrefix("192.168.1.10/32")}},
		{in: "::1", want: Prefixes{netip.MustParsePrefix("::1/128")}},
	}

	for _, tt := range tests {
		t.Run(tt.in, func(t *testing.T) {
			t.Parallel()

			cfg, err := Load(LoadOptions{Env: map[string]string{"VERVE_TRUSTED_PROXIES": tt.in}})

			require.NoError(t, err)
			require.Equal(t, tt.want, cfg.TrustedProxies)
			require.Equal(t, SourceEnv, cfg.Sources["trusted_proxies"])
		})
	}
}

// Given trusted proxies in YAML, then the setting is a list.
func TestLoad_TrustedProxiesFromFile(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "trusted_proxies:\n  - 10.0.0.0/8\n  - 192.168.1.10\n")

	cfg, err := Load(LoadOptions{File: path})

	require.NoError(t, err)
	require.Equal(t, Prefixes{
		netip.MustParsePrefix("10.0.0.0/8"),
		netip.MustParsePrefix("192.168.1.10/32"),
	}, cfg.TrustedProxies)
	require.Equal(t, SourceFile, cfg.Sources["trusted_proxies"])
}

// Given trusted proxies as a YAML string instead of a list, then loading fails.
func TestLoad_TrustedProxiesFromFileMustBeList(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "trusted_proxies: 10.0.0.0/8\n")

	_, err := Load(LoadOptions{File: path})

	require.Error(t, err)
	require.Contains(t, err.Error(), "trusted_proxies (VERVE_TRUSTED_PROXIES)")
	require.Contains(t, err.Error(), "must be a list")
}

// Given an invalid trusted proxy in a YAML list, then the error names the entry.
func TestLoad_TrustedProxiesFromFileInvalidEntry(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "trusted_proxies:\n  - 10.0.0.0/8\n  - 10.0.0.0/33\n")

	_, err := Load(LoadOptions{File: path})

	require.Error(t, err)
	require.Contains(t, err.Error(), `trusted_proxies (VERVE_TRUSTED_PROXIES): invalid value "10.0.0.0/33"`)
}

// Given an empty entry in VERVE_TRUSTED_PROXIES, then loading fails.
func TestLoad_TrustedProxiesEmptyEntry(t *testing.T) {
	t.Parallel()

	_, err := Load(LoadOptions{Env: map[string]string{"VERVE_TRUSTED_PROXIES": "10.0.0.0/8,,fd00::/8"}})

	require.Error(t, err)
	require.Contains(t, err.Error(), `trusted_proxies (VERVE_TRUSTED_PROXIES): invalid value ""`)
}

// Given VERVE_SECRET_KEY, then it sets the secret key.
func TestLoad_SecretKeyFromEnvironment(t *testing.T) {
	t.Parallel()

	key := strings.Repeat("k", 32)

	cfg, err := Load(LoadOptions{Env: map[string]string{"VERVE_SECRET_KEY": key}})

	require.NoError(t, err)
	require.Equal(t, key, cfg.SecretKey)
	require.Equal(t, SourceEnv, cfg.Sources["secret_key"])
}

// Given no VERVE_SECRET_KEY, or an empty one, then no key is configured: serve uses secret.key.
func TestLoad_NoSecretKey(t *testing.T) {
	t.Parallel()

	for _, environ := range []map[string]string{nil, {"VERVE_SECRET_KEY": ""}} {
		cfg, err := Load(LoadOptions{Env: environ})

		require.NoError(t, err)
		require.Empty(t, cfg.SecretKey)
		require.Equal(t, SourceDefault, cfg.Sources["secret_key"])
	}
}

// Given a value of VERVE_SECRET_KEY shorter than 32 characters, then validation fails, naming the
// variable and never the value.
func TestLoad_SecretKeyLength(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		name    string
		key     string
		wantErr bool
	}{
		{name: "31 characters", key: strings.Repeat("k", 31), wantErr: true},
		{name: "32 characters", key: strings.Repeat("k", 32)},
		{name: "31 characters of 62 bytes", key: strings.Repeat("é", 31), wantErr: true},
		{name: "32 characters of 64 bytes", key: strings.Repeat("é", 32)},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			_, err := Load(LoadOptions{Env: map[string]string{"VERVE_SECRET_KEY": tt.key}})

			if !tt.wantErr {
				require.NoError(t, err)

				return
			}

			require.EqualError(t, err, "VERVE_SECRET_KEY: must be at least 32 characters")
		})
	}
}

// Given `secret_key` in the YAML file, then it is an unknown key: the setting has no YAML key, and
// the error does not hold the value.
func TestLoad_SecretKeyInFileIsUnknown(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "secret_key: from-a-file-that-must-stay-out-of-errors\n")

	_, err := Load(LoadOptions{File: path})

	require.EqualError(t, err, path+`:1: unknown key "secret_key"`)
}

// Given VERVE_SECRET_KEY, then WriteYAML masks it. Given no key, then there is no value to mask.
func TestConfig_WriteYAML_MasksTheSecretKey(t *testing.T) {
	t.Parallel()

	key := strings.Repeat("k", 32)

	for _, tt := range []struct {
		name    string
		environ map[string]string
		want    string
	}{
		{name: "set", environ: map[string]string{"VERVE_SECRET_KEY": key}, want: `secret_key: "********" # env` + "\n"},
		{name: "unset", want: `secret_key: "" # default` + "\n"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			cfg, err := Load(LoadOptions{Env: tt.environ})
			require.NoError(t, err)

			var buf bytes.Buffer
			require.NoError(t, cfg.WriteYAML(&buf))

			require.Contains(t, buf.String(), tt.want)
			require.NotContains(t, buf.String(), key)
		})
	}
}

// Given a configuration without VERVE_PUBLIC_URL, then Warnings gives one warning of code
// public_url_missing, whose English message explains that secure cookies, OIDC and absolute links
// depend on it and what to set it to.
func TestConfig_WarningsWithoutPublicURL(t *testing.T) {
	t.Parallel()

	cfg, err := Load(LoadOptions{})
	require.NoError(t, err)

	require.Equal(t, []Warning{{
		Code: "public_url_missing",
		Message: "VERVE_PUBLIC_URL is not set: secure cookies, OIDC and absolute links depend on it. " +
			"Set it to the URL users reach Verve at, for example https://verve.example.com",
	}}, cfg.Warnings())
}

// Given a configuration with VERVE_PUBLIC_URL, then there is no warning.
func TestConfig_NoWarningsWithPublicURL(t *testing.T) {
	t.Parallel()

	cfg, err := Load(LoadOptions{Env: map[string]string{"VERVE_PUBLIC_URL": "https://verve.example.com"}})
	require.NoError(t, err)

	require.Empty(t, cfg.Warnings())
}

// Given a group key with a value instead of settings under it, then the error says the group
// must be a mapping.
func TestLoad_GroupWithValueInFile(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "log: debug\n")

	_, err := Load(LoadOptions{File: path})

	require.Error(t, err)
	require.Contains(t, err.Error(), path+`:1: log: must be a mapping of settings`)
	require.NotContains(t, err.Error(), "unknown key")
}

// Given a group key without settings under it, then it is ignored like an empty setting.
func TestLoad_EmptyGroupInFileIsIgnored(t *testing.T) {
	t.Parallel()

	for _, content := range []string{"log:\n", "log: ~\n"} {
		path := writeFile(t, content)

		cfg, err := Load(LoadOptions{File: path})

		require.NoError(t, err, content)
		require.Equal(t, "info", cfg.Log.Level, content)
	}
}

// Given a setting with an empty value in YAML, then it is ignored: the default stays.
func TestLoad_NullValueInFileIsIgnored(t *testing.T) {
	t.Parallel()

	path := writeFile(t, "max_upload_size: ~\nlisten_addr:\nlog:\n  level: null\n")

	cfg, err := Load(LoadOptions{File: path})

	require.NoError(t, err)
	require.Equal(t, ByteSize(10_000_000_000), cfg.MaxUploadSize)
	require.Equal(t, ":8080", cfg.ListenAddr)
	require.Equal(t, "info", cfg.Log.Level)
	require.Equal(t, SourceDefault, cfg.Sources["max_upload_size"])
	require.Equal(t, SourceDefault, cfg.Sources["listen_addr"])
	require.Equal(t, SourceDefault, cfg.Sources["log.level"])
}

// integerSettings lists the YAML paths of the integer settings of the file, found by reflection so
// that a new integer setting is covered without changing the tests.
func integerSettings(t *testing.T) []string {
	t.Helper()

	cfg := Default()

	var paths []string
	for path, s := range cfg.settings() {
		if isInteger(s.value) && !s.envOnly {
			paths = append(paths, path)
		}
	}

	slices.Sort(paths)
	require.Subset(t, paths, []string{"audit.retention_days", "backup.keep", "raw_max_days"})

	return paths
}

// yamlSetting writes a setting given by its YAML path, for example "audit.retention_days", as a
// YAML document with one mapping per group.
func yamlSetting(path, value string) string {
	var b strings.Builder

	keys := strings.Split(path, ".")
	for i, key := range keys {
		b.WriteString(strings.Repeat("  ", i) + key + ":")
		if i < len(keys)-1 {
			b.WriteString("\n")
		}
	}

	b.WriteString(" " + value + "\n")

	return b.String()
}

// integerSource loads one integer setting, given by its YAML path, from the YAML file or from the
// environment. The prefix is what an error of that source starts with, before the setting name.
type integerSource struct {
	name   string
	source Source
	load   func(t *testing.T, path, value string) (cfg Config, prefix string, err error)
}

// integerSources are the two sources an integer setting is read from, which must accept the same
// values and report the same mistakes.
var integerSources = []integerSource{
	{
		name:   "file",
		source: SourceFile,
		load: func(t *testing.T, path, value string) (Config, string, error) {
			t.Helper()

			file := writeFile(t, yamlSetting(path, value))
			cfg, err := Load(LoadOptions{File: file})

			return cfg, fmt.Sprintf("%s:%d: ", file, strings.Count(path, ".")+1), err
		},
	},
	{
		name:   "env",
		source: SourceEnv,
		load: func(t *testing.T, path, value string) (Config, string, error) {
			t.Helper()

			defaults := Default()
			cfg, err := Load(LoadOptions{Env: map[string]string{defaults.settings()[path].env: value}})

			return cfg, "", err
		},
	},
}

// requireIntegerError loads value for every integer setting from every source and requires the
// error `invalid value "value": reason`, naming the setting.
func requireIntegerError(t *testing.T, value, reason string) {
	t.Helper()

	for _, path := range integerSettings(t) {
		for _, src := range integerSources {
			t.Run(src.name+"/"+path+"="+value, func(t *testing.T) {
				t.Parallel()

				defaults := Default()
				s := defaults.settings()[path]

				_, prefix, err := src.load(t, path, value)

				require.EqualError(t, err, fmt.Sprintf(`%s%s: invalid value %q: %s`, prefix, s.name(), value, reason))
			})
		}
	}
}

// Given a fraction for any integer setting, in the YAML file or in the environment, then loading
// fails, naming the setting and the value. Given a whole number written as a float, such as 7.0,
// or a text that is not a number, then loading fails the same way.
func TestLoad_NotAWholeNumberForAnIntegerSettingIsInvalid(t *testing.T) {
	t.Parallel()

	for _, value := range []string{"7.5", "7.0", "1e2", ".inf", "a week"} {
		requireIntegerError(t, value, "must be a whole number")
	}
}

// Given a hexadecimal, octal, binary or underscore-separated integer for any integer setting, in
// the YAML file or in the environment, then loading fails in both, asking for decimal digits.
func TestLoad_NonDecimalIntegerForAnIntegerSettingIsInvalid(t *testing.T) {
	t.Parallel()

	for _, value := range []string{"0x10", "0o17", "0b101", "1_0"} {
		requireIntegerError(t, value, "must be written in decimal digits")
	}
}

// Given a fraction reached through a YAML alias for an integer setting, then the error names the
// value of the anchor, not the name of the alias.
func TestLoad_FractionThroughAnAliasNamesTheValue(t *testing.T) {
	t.Parallel()

	file := writeFile(t, "audit:\n  retention_days: &days 7.5\nraw_max_days: *days\n")

	_, err := Load(LoadOptions{File: file})

	require.Error(t, err)
	require.Contains(t, err.Error(), file+`:3: raw_max_days (VERVE_RAW_MAX_DAYS): invalid value "7.5": must be a whole number`)
}

// Given a quoted whole number in the YAML file for any integer setting, then it loads as the same
// text does from the environment. Given a quoted fraction, then loading fails the same way.
func TestLoad_QuotedValueForAnIntegerSettingInTheFile(t *testing.T) {
	t.Parallel()

	for _, path := range integerSettings(t) {
		t.Run(path, func(t *testing.T) {
			t.Parallel()

			cfg, err := Load(LoadOptions{File: writeFile(t, yamlSetting(path, `"8"`))})

			require.NoError(t, err)
			require.EqualValues(t, 8, cfg.settings()[path].value.Interface())
			require.Equal(t, SourceFile, cfg.Sources[path])

			defaults := Default()
			file := writeFile(t, yamlSetting(path, `"7.5"`))

			_, err = Load(LoadOptions{File: file})

			require.EqualError(t, err, fmt.Sprintf(`%s:%d: %s: invalid value "7.5": must be a whole number`,
				file, strings.Count(path, ".")+1, defaults.settings()[path].name()))
		})
	}
}

// Given a whole number too large or too small for an integer, which YAML reads as a float, for any
// integer setting, in the YAML file or in the environment, then loading fails, saying so rather
// than reporting a fraction.
func TestLoad_HugeWholeNumberForAnIntegerSettingIsOutOfRange(t *testing.T) {
	t.Parallel()

	requireIntegerError(t, "99999999999999999999", "too large")
	requireIntegerError(t, "-99999999999999999999", "too small")
}

// Given a whole number in decimal digits for any integer setting, in the YAML file or in the
// environment, with an optional sign or leading zeros, then it loads from that source. A leading
// zero does not make the number octal.
func TestLoad_WholeNumberForAnIntegerSetting(t *testing.T) {
	t.Parallel()

	for _, path := range integerSettings(t) {
		for _, src := range integerSources {
			for _, value := range []string{"8", "+8", "08", "010"} {
				t.Run(src.name+"/"+path+"="+value, func(t *testing.T) {
					t.Parallel()

					want, err := strconv.Atoi(value)
					require.NoError(t, err)

					cfg, _, err := src.load(t, path, value)

					require.NoError(t, err)
					require.EqualValues(t, want, cfg.settings()[path].value.Interface())
					require.Equal(t, src.source, cfg.Sources[path])
				})
			}
		}
	}
}

// sameFieldNames has two settings with the same Go field name and type in different groups,
// which the environment parser cannot tell apart in its errors.
type sameFieldNames struct {
	A struct {
		Size ByteSize `yaml:"size" env:"SIZE"`
	} `yaml:"a" envPrefix:"A_"`
	B struct {
		Size ByteSize `yaml:"size" env:"SIZE"`
	} `yaml:"b" envPrefix:"B_"`
}

// Given an invalid environment variable for a setting whose Go field name is not unique,
// then the error names the right setting.
func TestLoadEnv_ErrorNamesSettingWithAmbiguousFieldName(t *testing.T) {
	t.Parallel()

	var v sameFieldNames
	settings := indexSettings(settingsOf(reflect.ValueOf(&v).Elem()))

	errs := loadEnv(&v, map[string]string{"VERVE_B_SIZE": "10XB"}, settings, Sources{})

	require.Len(t, errs, 1)
	require.EqualError(t, errs[0], `b.size (VERVE_B_SIZE): invalid value "10XB": unknown unit "XB", must be one of KB, MB, GB, TB, KiB, MiB, GiB, TiB`)
}
