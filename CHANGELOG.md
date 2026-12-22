# Changelog

All notable changes to `@framedash/cli` are documented here. This project follows
[Keep a Changelog](https://keepachangelog.com/) and
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.5] - 2026-12-22

### Fixed

- `builds` and `run-diff` no longer fail on the first 5xx, timeout or dropped
  connection while the analytics database resumes from idle. They retry like
  `perf-diff`: every 10 seconds for up to 180 seconds with one warning, then
  fail with the same message and exit code as before, noting how long they
  retried. Other 4xx responses still fail at once, and 429 handling is
  unchanged.

## [0.2.4] - 2026-12-20

### Added

- `run-diff` accepts UE5 subsystem Tick captures. Use the same capture method
  for the baseline, repeat and candidate. Mixing Unity and UE5 is rejected.

### Fixed

- Strip trailing slashes from the map upload base URL in linear time.

## [0.2.3] - 2026-12-05

### Added

- `content list` accepts `--limit` (1-1000) and `--offset`, and prints a stderr
  warning with the next `--offset` when the server reports more entries.

### Changed

- `run-profile-test --ingest-timeout` defaults to 300 seconds instead of 180, so
  events delayed by an analytics database resuming from idle still count. The
  wait still ends as soon as fresh events arrive; pass `--ingest-timeout 180` to
  keep the old bound.
- `framedash query` help and the OAuth-login refusal name the new `query:read`
  scope. A key with `query:read` can run SQL without the export and erase
  capability of `data:admin`; `data:admin` keys keep working.

### Fixed

- `run-profile-test` and `perf-diff` no longer fail on the first 5xx, timeout or
  dropped connection while the analytics database resumes from idle. The
  pre-run snapshot and the regression-gate comparison of `run-profile-test`, and
  the `perf-diff` comparison, retry every 10 seconds for up to 180 seconds with
  one warning, then fail with the same message and exit code as before, noting
  how long they retried. Other 4xx responses still fail at once, and 429
  handling is unchanged.
- `map-capture` accepts `captured_at` timestamps with UTC offsets such as `+00:00`
  and names the field when validation fails.
- `framedash login` prints control characters in the scope reported by the token
  endpoint as `\uXXXX` escapes, like the status lines.

## [0.2.2] - 2026-11-14

### Added

- `perf-diff` JSON adds `gate` metadata (P50, selected metric, threshold,
  evaluated/breached metrics and applied status) and `comparison_context`
  (window, filters, unverified ingestion readiness and unknown null causes).
  Table/CSV retain their diff rows and send neutral context to stderr. Existing P50
  defaults, `isRegression` fields and opt-in gate exit behavior are unchanged.

### Fixed

- `map-capture --help` documents sidecar version 1.1 and `up_axis` Y/Z ground planes.
- Large tables no longer exceed JavaScript's argument-count limit while measuring column widths.

- `--format table` and `--format csv` print control characters in cells as
  `\uXXXX` escapes (CSV keeps tab), and status lines on stderr do the same, so
  event names or build IDs can no longer send terminal escape sequences or
  start a new output line. CSV cells containing a line break now stay on one
  line instead of being quoted across lines.
- `run-diff --format csv` no longer prefixes interval cells such as `-1..1`
  with `'`.
- A relative `XDG_CONFIG_HOME` is ignored, as the XDG spec requires;
  `framedash login` stores credentials under `~/.config` instead of the
  current directory.

- `framedash query --format csv` now prints the result rows with the column
  names as the header, as `--format table` already did. It previously printed
  the response envelope (`rows,rowCount` and one JSON cell).
- CSV output no longer prefixes numeric, bigint, or boolean cells with `'`.
  Negative numbers such as a `perf-diff` delta of `-3.2` were emitted as
  `'-3.2`. String cells that are a plain numeric literal are also left
  unprefixed, so a negative `Int64`/`UInt64` query column (which ClickHouse
  returns as a JSON string such as `"-5"`) prints as `-5`. Other string cells
  starting with `=`, `+`, `-`, or `@`, such as `-1+cmd|...` or `=1+2`, keep
  the formula-injection prefix.
- `framedash perf-diff` requests a fresh comparison (`fresh=1`) like
  `run-profile-test`, so a CI re-run no longer gates on a comparison cached
  for up to 60 seconds before the latest ingest.
- An empty or whitespace-only `FRAMEDASH_BASE_URL` or `FRAMEDASH_FORMAT`
  (for example an unset GitHub Actions `vars.X`) now falls back to the
  default instead of failing with `Invalid base URL: ""` or `Invalid format`.
- API keys from `--api-key` and `FRAMEDASH_API_KEY` are trimmed like
  `--api-key-file` already was, and a key containing a control character
  (such as an embedded newline) now exits with an error that names its
  source. Previously the request failed with an HTTP header error that
  printed the full key to stderr. A stored `framedash login` access token with
  a control character likewise exits with a prompt to log in again.

## [0.2.1] - 2026-11-04

### Added

- `framedash map-capture`: support sidecar version "1.1" with an optional
  `up_axis` ("y" | "z"), uploading Y-up ground bounds as X = x and Y = z.
  Version "1.0" sidecars specifying `up_axis` are rejected because older CLIs
  strip unknown keys and would upload a Y-up sidecar's X/Y bounds, and they
  reject version "1.1". Dry run prints `up_axis=y, ` and the ground bounds.

## [0.2.0] - 2026-10-31

### Fixed

- `map-capture` now honors `FRAMEDASH_BASE_URL` when `--base-url` is absent,
  like every other command. Uploads to a self-hosted instance previously went
  to the hosted service unless the flag was set.
- Require Zod 4.6.6 or later for the reviewed validation security fix.

### Changed

- **Breaking:** Require Node.js 22 or later (`engines.node` `>=22.0.0`). This
  breaks Node 20 users: Node.js 20 reached end of life and does not
  receive the CVE-2026-111497 fix; on Node 20 npm warns (EBADENGINE) and
  support is no longer tested. Upgrade to Node.js 22.23.4+ or 24.22.1+.

## [0.1.12] - 2026-09-25

### Fixed

- Extend API-key-authenticated `framedash query` requests from 120 to 240 seconds
  for ClickHouse idle resume. Other requests retain 30 seconds; OAuth login
  cannot run this command because it cannot grant `data:admin`.

## [0.1.11] - 2026-09-12

Published through the public mirror's [OIDC release workflow](https://github.com/crane-valley/framedash-cli/actions/runs/34701431079)
on 2026-09-12 UTC. Registry artifact integrity and SLSA provenance were verified.
The registry-installed command preserves actual Unity probe evidence through a
local read adapter; this does not prove production ingestion or customer value.

### Added

- `framedash run-diff` compares explicit Unity performance-run UUIDs within the
  last seven days. It reports quantile intervals, hitch counts, completion and
  condition evidence, with an optional unchanged repeat. Exit 0 means comparable,
  2 means inconclusive, and 1 means a command/API error. This opt-in pilot requires
  Unity SDK 0.1.8 and the matching endpoint; COPPA-enabled organizations cannot
  use it. Existing `perf-diff` and `run-profile-test` gates are unchanged.
- Uses API client 0.1.6 for the new run contract.
- Validates required run evidence and comparison consistency before reporting
  success, including duration and hitch bounds implied by nearest-rank quantiles
  on the same sorted frame population. Quantile intervals must match one of the
  method's fixed histogram bins. Inconclusive results must retain every
  locally expected reason while allowing additional server reasons. Table/CSV output uses supported
  quantiles while tolerating additive response fields.

## [0.1.10] - 2026-09-07

### Fixed

- `framedash query` now allows 120 seconds for ClickHouse idle resume. It still
  requires an API key with the `data:admin` scope. Other API requests keep their
  30-second timeout. Uses `@framedash/api-client` 0.1.5.

## [0.1.9] - 2026-07-23

### Fixed

- `framedash login`: keep the loopback redirect URI stable on Windows by
  starting the authorization flow with `localhost`; Linux and macOS retain
  `127.0.0.1`. The callback receiver still binds strictly to IPv4 loopback,
  validates the registered loopback host and exact ephemeral port, and now
  passes the effective callback URI to the token exchange. This prevents
  Windows URL-handler normalization from producing
  `invalid_grant: redirect_uri does not match`.

## [0.1.8] - 2026-07-22

### Added

- `framedash threshold-profiles delete <profile-id>`: delete a threshold
  profile via the API/CLI without opening the dashboard. Returns a conflict
  if the profile is still referenced by an alert rule.

### Fixed

- `framedash run-profile-test`: report the first failed ingest poll while
  continuing to retry, so a transient API failure no longer looks like an
  unexplained hang at the waiting step.
- 429 fallback message misread `X-RateLimit-Reset` as a seconds unix
  timestamp; the server has always emitted it in milliseconds (#1304
  confirmed this contract), so an absent `Retry-After` produced an
  absurd far-future "Resets at" time. Parsed as milliseconds now.

## [0.1.7] - 2026-07-17

### Added

- `framedash threshold-profiles create`: create a threshold profile (perf budget)
  via the API/CLI without opening the dashboard.

## [0.1.6] - 2026-07-17

### Added

- `framedash alerts create` / `framedash alerts update`:
  `--threshold-profile-ids <id1,id2,...>` attaches up to 10 threshold
  profiles to a single alert rule (each profile fires and resolves
  independently). The existing `--threshold-profile-id` remains for the
  single-profile case; `alerts create` requires at least one of the two,
  and when both are supplied `--threshold-profile-ids` takes precedence.
  (This entry was backfilled: the flag shipped in 0.1.6 but was missing
  from the changelog at publish time.)
- Package `description` and `keywords` for discoverability on npm.

### Changed

- The "no credentials found" error now points to the project API Keys page
  (https://app.framedash.dev) and the docs URL so an AI agent can self-serve
  setup.
- `framedash login`: surface an OAuth loopback host mismatch clearly. If the
  browser callback lands on a host other than the one the `redirect_uri` was
  registered with (e.g. an authorize URL rewritten from `127.0.0.1` to
  `localhost` by a proxy or by hand), the receiver now warns that the URL was
  altered and that token exchange will fail. When the exchange itself fails with
  `invalid_grant` on a `redirect_uri` mismatch, the error is followed by an
  actionable hint to re-run and open the printed authorization URL exactly as-is.
- `framedash run-profile-test`: a `429` during the pre-run event-count snapshot
  no longer aborts before the engine launches. The snapshot now honors
  `Retry-After` and retries with a capped cumulative wait (up to 120s; a longer
  `Retry-After` fails fast), and on exhaustion exits with a rate-limit-specific
  message that surfaces the server's detail (the hourly rate limit that was hit).
  A 429 with no `Retry-After` (the limiter failing closed on a backend outage,
  `retryable: false`) is not retried and is reported as a transient outage rather
  than a rate limit. The snapshot is still fail-closed (never skipped).
- `framedash alerts delete`: help and success output now describe the operation
  as a deactivation (soft-delete). A deactivated rule stops firing and no longer
  counts against quota but is retained and can be reactivated with
  `framedash alerts update <id> --is-active true`. The command name is unchanged.

## [0.1.5] - 2026-07-11

### Added

- `framedash perf-diff` / `framedash run-profile-test`: four new comparable
  metrics for `--metric` -- disk I/O (`io.read_bytes`, `io.read_time_ms`,
  `io.read_ops`, from the SDK perf-heartbeat disk metrics) and map/level load
  time (`load_time_ms`, from the SDK `map_load` event). All lower-is-better,
  P95 tail, gated build-over-build like the core three.
- Zero-baseline regression detection: a metric whose baseline is 0 (or absent
  baseline samples with candidate samples present) and whose candidate moved
  away from zero now counts as a regression offender even though a percent
  diff is undefined; the diff output prints
  `baseline 0 -> N (regression from zero)`.

### Changed

- `--metric load_time_ms` combined with `--map` is rejected with an explicit
  validation error: `map_load` events deliberately carry an empty `map_id`
  (the per-map load-time breakdown lives in the dashboard). Documented on
  `--map` in `--help` for both commands.

## [0.1.4] - 2026-07-06

### Added

- `framedash projects list`: list the projects your credentials can read
  (id, name, createdAt) via `GET /api/v1/projects`, requiring no
  `--project-id`. Gives onboarding a first-class way to discover a project id
  instead of inferring it from `framedash auth` output.

## [0.1.3] - 2026-07-05

### Added

- `framedash login` / `framedash logout`: interactive browser sign-in via OAuth
  2.1 authorization code + PKCE (S256) with CSRF `state` validation. The
  loopback redirect receiver binds strictly to `127.0.0.1` on an ephemeral port
  (RFC 8252) with a 5-minute timeout; the authorization URL is always printed in
  case the browser cannot be opened. Tokens are stored per API origin in
  `~/.config/framedash/credentials.json` (honors `XDG_CONFIG_HOME`; same path on
  Windows) with `0600` permissions and atomic writes. Credential precedence is
  `--api-key` > `--api-key-file` > `FRAMEDASH_API_KEY` > stored OAuth login for
  the resolved base URL origin; access tokens auto-refresh shortly before expiry
  and once after a 401, and rotated refresh tokens are persisted. `framedash
  logout` revokes the refresh token (RFC 7009, best effort) before removing it
  locally, and `--all` clears every stored origin. `framedash auth` now reports
  the active credential source. CI/non-interactive use keeps
  `FRAMEDASH_API_KEY`.
- `framedash threshold-profiles list`: list a project's threshold profiles
  (the performance budgets referenced by alert rules), so the
  `--threshold-profile-id` UUID for `alerts create` is discoverable from the
  CLI; `alerts create --help` now points at `framedash maps list` and
  `framedash threshold-profiles list` for the `--map-id` /
  `--threshold-profile-id` options.

### Changed

- Raise the minimum supported Node.js runtime to `>=20.0.0` (was `>=18.0.0`) so
  Node's default Happy Eyeballs / `autoSelectFamily` concurrent IPv4 fallback is
  a guaranteed contract. On a broken-IPv6 network (a global AAAA advertised with
  no working route) an older runtime without that default would wedge every
  connect on the unreachable address; requiring Node 20+ makes the fast IPv4
  fallback part of the supported-runtime contract, not a Node-20 default
  assumption on an older supported runtime.
- `framedash run-profile-test`: bound the launched game/profiling process with a
  new `--command-timeout <seconds>` option (default 1800, `0` disables). A game
  that never self-quits previously hung the command -- and any CI job -- forever;
  the wait is now bounded and, on timeout, the whole process tree is killed
  (`taskkill /T /F` on Windows, a process-group signal on POSIX) and the run
  fails closed without gating on incomplete data. The ingest-wait timeout message
  and `--help` now spell out that `--build-id` reaches the game only via the
  exported `FRAMEDASH_BUILD_ID` and the SDK's
  `BeginAutomatedSessionFromEnvironment()` pickup, so a hardcoded in-game build id
  will never match the awaited build.
- `--format table` now renders an envelope response whose fields are all nested
  values (e.g. the dashboard's `kpis` / `dailyActiveUsers` / `topEvents`) as one
  titled section per key -- an object becomes key/value rows, an array of
  objects becomes a sub-table with one-level dot-path flattening -- instead of a
  single row of JSON blob cells. Flat arrays (maps, alerts, builds lists),
  objects that mix scalar and nested fields, and `json`/`csv` output are
  unchanged.

## [0.1.2] - 2026-06-30

### Added

- `framedash run-profile-test`: run an automated profiling build end-to-end for
  CI. Exports the `FRAMEDASH_*` automated-session contract (build id, branch,
  commit, scenario) to the launched game/profiling command, waits for its
  performance data to ingest (a cache-bypassing live read that requires the
  build's event count to grow past its pre-run value, so a re-run is not
  satisfied by old data), then runs the `perf-diff` regression gate against a
  baseline build -- the turnkey companion to `builds` and `perf-diff`.

## [0.1.1] - 2026-06-07

Published from the public mirror via npm Trusted Publishing (OIDC) with a
provenance attestation; the published manifest now carries repository metadata.
No API changes.

## [0.1.0] - 2026-06-06

Initial public pre-release (beta).

- `framedash` CLI for analytics queries, alerts, maps, and content management.
- Designed for CI/CD pipelines and coding-agent workflows.
