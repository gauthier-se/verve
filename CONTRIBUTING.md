# Contributing

## Workflow

- Work is tracked in GitHub issues: epics group user stories (as sub-issues), and milestones `M0` to `M5` follow the [roadmap](docs/roadmap.md).
- Issue titles carry a stable reference: epics `[M<milestone>-E<epic>] <name>` (for example `[M0-E5] HTTP server and embedded SPA`), stories `[M<milestone>-<epic>.<story>] <summary>` (for example `[M0-5.3] Add the Huma API skeleton`). A new story takes the next free number in its epic. The number is a reference, not an execution order: dependencies define the order. Bugs are not numbered.
- A story is ready to be implemented once it carries the `agent-ready` label, after review.
- One story, one branch (`<type>/<issue number>-<short-slug>`), one pull request, squash merged.
- Development is test-driven. The rules, commands and conventions are in [AGENTS.md](AGENTS.md), which applies to humans as well as coding agents.

## Continuous integration

Every pull request runs these required checks:

| Check | What it verifies | Run it locally |
|---|---|---|
| `go` | Passes when its two jobs pass, which run at once: `go-checks` runs golangci-lint (linters and formatting), the tests with a total coverage of at least 80 percent outside `cmd/` and generated code, and govulncheck; `go-race` runs every test with the race detector, where the property tests draw 10 cases instead of 100 | `task go:lint`, `task test:coverage`, `task vuln`, `task go:test` |
| `generated` | Generated code up to date: sqlc queries, OpenAPI spec (`web/openapi.json`), TypeScript API client (`web/src/api/generated`), translation files and types | `task generate`, then no change in `git status` |
| `web` | Dependencies install from the lockfile without changes, ESLint, Prettier format check, TypeScript type check, translation check (files up to date with the keys in code, no hardcoded user-facing text), Vitest tests with coverage, production build | `task web:lint`, `pnpm coverage` in `web/`, `task web:build` |
| `e2e` | Playwright smoke tests and end-to-end tests, such as the setup wizard and the upload of a synthetic export written by `tools/synthexport`, in Chromium and WebKit against the production binary. On failure, the HTML report is uploaded as the `playwright-report` artifact | `task e2e` |
| `import-check` | A synthetic export of at least 1 GB of XML imports with `verve import xml` under 300 MB of peak resident memory and within 30 minutes. The size, duration and peak memory go to the run summary | `go build -o bin/verve ./cmd/verve`, then `go run ./tools/importcheck -verve bin/verve` (Linux only) |
| `docker` | `compose.yaml` is valid, the image builds for `linux/amd64` and `linux/arm64` without pushing, and the amd64 image passes the smoke test. Layers are restored from the GitHub Actions cache | `docker compose config --quiet`, `docker buildx build --platform linux/amd64 --load --tag verve:smoke .`, then `scripts/docker-smoke.sh verve:smoke` |
| `pr-title` | The pull request title follows the commit message format below | |

A pull request that only changes documentation, files under `docs/` and Markdown files at the root, skips `go-checks`, `go-race`, `go`, `generated`, `web`, `e2e`, `import-check` and `docker`: the `changes` job finds it, and GitHub reports a skipped job as passed to a required check. `docs/features/ingestion-pipeline.md` counts as code, since a test decodes its example payload: a test that reads another file under `docs/` must add it to the `changes` job. When `changes` fails, every job runs. A push to `main` always runs every job.

On a push to `main`, once `docker` has passed, the `docker-publish` job pushes the multi-arch image to `ghcr.io/gauthier-se/verve` with the tags `edge` and `sha-<7 chars>`, and attaches a build provenance attestation. Pull requests never run this job, and it is the only job of the CI workflow with write permissions.

The `go-checks` job writes a per-package coverage table to the run summary (`task test:coverage-summary` locally). The `web` job writes the Vitest coverage summary to the run summary, without a threshold for now (`web/coverage/coverage-summary.txt` after `pnpm coverage` locally), and the translation coverage per language (`pnpm i18n:status` in `web/`).

CodeQL analyzes the Go and JavaScript/TypeScript code on every pull request that is not documentation only, on every push to `main` and weekly, and reports alerts in the repository Security tab.

Dependabot checks Go modules, the npm packages of `web/`, the Dockerfile base images and GitHub Actions every Monday. Minor and patch updates are grouped into one pull request per ecosystem, major updates get their own pull request. Its pull requests are labeled `type: chore` and use the commit message format below. `@playwright/test` is excluded: it stays on the `playwright-driver` version of `flake.lock`, so bump both by hand in the same pull request. The `golang` and `node` images get digest updates only: their versions follow `flake.nix`, so bump them by hand in the same pull request.

## Releases

On every push to `main`, release-please opens or updates a release pull request titled `chore: release <version>`, with the next version and the `CHANGELOG.md` entries. Merging it publishes the release.

- Before 1.0, `feat` and breaking changes bump the minor version, and other releasable commits bump the patch version. The first release is `0.1.0`.
- The changelog lists features, bug fixes, performance improvements and reverts. Other commit types stay out of it and do not open a release pull request on their own.
- The `Release` workflow creates the `vX.Y.Z` tag and the GitHub release, attaches the archives and the signed `checksums.txt`, and pushes the signed multi-arch image to `ghcr.io/gauthier-se/verve` with the tags `X.Y.Z`, `X.Y`, `X` and `latest`.
- When a job fails, use **Re-run failed jobs**: re-running the whole workflow creates no new release, so the jobs would be skipped.
- The `RELEASE_PLEASE_TOKEN` repository secret is a fine-grained token on this repository with Contents, Issues and Pull requests read and write. With the default `GITHUB_TOKEN`, CI would not run on the release pull request.

Verify a release with cosign:

```sh
cosign verify-blob checksums.txt \
  --bundle checksums.txt.sigstore.json \
  --certificate-identity https://github.com/gauthier-se/verve/.github/workflows/release.yml@refs/heads/main \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

A pull request that changes the release configuration also runs `release-dry-run`, which is `goreleaser check` and a snapshot build that publishes nothing. goreleaser is not part of the devshell, so run it locally with:

```sh
nix shell --inputs-from . nixpkgs#goreleaser
goreleaser check
goreleaser release --snapshot --clean --skip=sign
```

## Commit messages

Verve follows [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/). The release changelog is generated from commit messages, so the format matters.

```
<type>(<optional scope>): <description>

<optional body>

<optional footer(s)>
```

### Types

| Type | Use for |
|---|---|
| `feat` | A new user-facing feature |
| `fix` | A bug fix |
| `docs` | Documentation only |
| `refactor` | Code change that neither fixes a bug nor adds a feature |
| `perf` | Performance improvement |
| `test` | Adding or fixing tests |
| `build` | Build system, dependencies, Docker image |
| `ci` | CI configuration |
| `style` | Formatting, no code change |
| `chore` | Maintenance that fits nowhere else |
| `revert` | Reverts a previous commit |

### Scopes

Optional, lowercase, one area of the codebase. Scopes match the `area: *` labels on GitHub: `api`, `web`, `server`, `cli`, `config`, `store`, `ingest`, `auth`, `jobs`, `sleep`, `workouts`, `energy`, `plans`, `notify`, `backup`, `audit`, `i18n`, `obs`, `deploy`, `ci`, `docs`. Dependabot uses `deps` and `deps-dev` (for example `build(deps): bump ...` for production dependencies, `build(deps-dev): bump ...` for development dependencies and `ci(deps): bump ...` for GitHub Actions).

### Rules

- Description in English, imperative mood, lowercase first letter, no trailing period, 72 characters maximum for the first line.
- Breaking changes add `!` after the type or scope and a `BREAKING CHANGE:` footer explaining the migration.
- Reference feature requirements when relevant, for example `Refs: ingestion-pipeline FR-6`.
- Pull request titles follow the same format, since pull requests are squash merged.

### Examples

```
feat(ingest): accept Health Auto Export version 2 payloads
fix(sleep): attribute naps outside the sleep window to the right day
docs: add decision record for the storage interface
feat(api)!: rename series bucket parameter

BREAKING CHANGE: the `granularity` query parameter is now `bucket`.
```
