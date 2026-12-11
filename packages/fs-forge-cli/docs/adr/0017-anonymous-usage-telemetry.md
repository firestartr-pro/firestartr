# ADR 0017: Anonymous usage telemetry

## Status

Accepted. Follows section 5 of the review comment on
[firestartr-github-project#31](https://github.com/firestartr-pro/firestartr-github-project/issues/31)
(client UUID, WAF, exclusion in the analysis). Implemented for
[firestartr-github-project#31](https://github.com/firestartr-pro/firestartr-github-project/issues/31).

## Context

The CLI team cannot answer how many installations use `fs-forge`, how often, or
which commands matter. Answering that needs an event per run, and an event per
run is only acceptable if it is anonymous, small, easy to turn off and
impossible to confuse with the claim data the CLI handles.

The CLI never carries a Datadog API key. It sends OTLP/HTTP to a collector that
the platform team operates; the collector keeps the key, stamps the environment
and applies an allowlist. Environments and the collector deployment are out of
scope here.

## Decision

### One log record per command run

Every tracked command sends one OTLP/HTTP JSON log record to `/v1/logs`. The
record carries exactly these attributes:

| Attribute | Example | Note |
|---|---|---|
| `fs.installation_id` | random UUID v4 | Created on first use, not derived from the user, machine, email or org. Also sent as the `X-Fs-Installation-Id` header |
| `fs.command` | `validate` | Command id, never its arguments |
| `fs.flags` | `["json","org"]` | Names only, never values |
| `fs.cli_version` | `3.2.0` | |
| `fs.node_version` | `22.13.0` | |
| `os.type` | `linux` | `linux`, `darwin` or `windows` |
| `host.arch` | `amd64` | `amd64`, `arm64`... |
| `fs.kind` | `interactive` | `interactive` or `ci` |
| `fs.channel` | `release` | `release` (installed from npm) or `dev` |
| `fs.result` | `success` | `success` or `failure` |
| `fs.duration_ms` | `412` | Finish minus start, in milliseconds |

The record's `timeUnixNano` and `observedTimeUnixNano` are the finish time.
`severityNumber` is `9` (`INFO`) on success and `17` (`ERROR`) on failure. The
`body` is always the empty string: it is free text, so it never carries data
and the collector forces it empty. `service.name` is `fs-forge-cli` and
`service.version` is the CLI version.

Logs were chosen over spans because the events are counted, not traced. Datadog
APM does not retain every span, so counting distinct installations would need a
100% retention filter billed per indexed span, and APM can bill per host. A log
record fits "one event per run" and distinct counts over `fs.installation_id` are
cheap. The runs have no parent/child relation, so nothing is lost besides the
native start and end timestamps, replaced by `fs.duration_ms`.

The identifier travels in a header as well as in the payload because the WAF in
front of the collector cannot read the OTLP body. It limits requests per
`X-Fs-Installation-Id`, and the collector overwrites `fs.installation_id` with
the header value so that what the WAF limits and what is analysed coincide. The
client may invent or reuse a UUID: the data is indicative.

The CLI never sends flag values, organization or repository names, claim data,
paths, hostnames, usernames, emails, tokens or the client IP. The collector
enforces the same allowlist on its side.

### The `finally` hook, not `postrun`

`postrun` is skipped when a command throws, so with `postrun` `success` would
always be `true`. `finally` runs on both paths and receives the error. `prerun`
records the start time; `finally` computes `fs.duration_ms` and sends.

A command that fails — including one that succeeds through `this.exit(0)` —
makes oclif call `process.exit()`. On those paths the hook awaits the send
(1 s timeout) so the log record is not killed in flight. When a command returns
normally the hook does not await: the process exits once the event loop drains,
so the send adds no latency unless the endpoint hangs, and then at most the timeout.

`help`, `version` and `telemetry` are never sent. `--help` and `--version` do
not produce an event either, because oclif resolves no command for them.

### Opt-out precedence

1. `DO_NOT_TRACK=1` disables telemetry.
2. `FS_FORGE_TELEMETRY=0|false|no|off` disables it; `1|true|yes|on` enables it,
   including in CI and in `dev` builds.
3. The stored preference from `fs-forge telemetry disable`.
4. CI (`CI`, `GITHUB_ACTIONS`, `GITLAB_CI`, `JENKINS_URL`, `BUILDKITE`,
   `CIRCLECI`, `TF_BUILD`, `TEAMCITY_VERSION`) disables it by default.
5. Builds not installed from npm (sources, `npm link`, branches; the package
   root is not under `node_modules`) are `channel=dev` and send nothing.
6. Otherwise it is enabled.

`FS_FORGE_TELEMETRY_ENDPOINT` overrides the compiled endpoint, which is
`https://telemetry.firestartr.dev/v1/logs`. Without any endpoint telemetry is
inert.

### Custom mode

`OTEL_EXPORTER_OTLP_ENDPOINT` (a base URL, `/v1/logs` is appended) or
`OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` (used as is) sends the same events to the
user's own collector and nothing to Firestartr. A set value that is not an
`http(s)` URL disables sending instead of falling back to Firestartr. The rules
above still apply.

### CI

Off by default. With `FS_FORGE_TELEMETRY=1` events carry `fs.kind=ci`, and
`FS_FORGE_INSTALLATION_ID` (a UUID, kept as a pipeline secret) pins a stable id
so each pipeline is one profile instead of one per runner. The pinned id is
never written to disk.

### Identity, state and notice

State lives in `${XDG_CONFIG_HOME:-$HOME/.config}/firestartr/telemetry.json`
with mode `0600`:

```json
{ "enabled": true, "installation_id": "0b1f7a52-...", "notice_shown": true }
```

Writes are atomic. The installation UUID is created on first tracked run and
only when it can be persisted: an ID regenerated on every run would corrupt the
installation count, so an unwritable config directory drops the event instead.

The first run in a terminal shows a one-time notice on stderr, never stdout,
and never in CI. `--json` output stays byte-identical. `TELEMETRY.md` documents
what is sent, what is not, retention and how to disable it. `fs-forge telemetry
status` prints the effective decision, its reason, the channel, the mode, the
state path, the endpoint and the installation id; `enable` and `disable`
persist the preference, and `disable --forget` also deletes the local id (the
disabled preference stays, so it does not re-enable telemetry).

## Alternatives considered

### `postrun` with a synthetic success flag

Rejected: `postrun` does not run on failure, so the failure path cannot be
reported without a second hook.

### An OpenTelemetry SDK

Rejected: a short-lived CLI should not pay SDK startup and dependencies for one
event. The payload is built by hand and sent with `fetch`.

### A per-run UUID

Rejected: installations are counted by distinct `fs.installation_id`. A fresh value
per run would count runs, not installations, exactly where volume is highest
(CI, containers).

### Spans/traces

Rejected: each run was sent as one span to `/v1/traces`. Datadog APM does not
retain all spans, so a reliable count of distinct installations would need a
100% retention filter billed per indexed span, and APM can bill per host. Spans
add nothing here: there is no parent/child relation between runs.

### Tracking the environment in the CLI

Rejected: the CLI does not know whether it targets test or production. The
collector stamps `deployment.environment.name` from its own configuration, so
switching environments is a collector change, not a new CLI release.

## Consequences

- Usage, command mix, version, OS, CI share and result are observable per
  environment without user-identifying data.
- Telemetry remains inert on machines where the state file cannot be written.
- Two concurrent first runs may both generate an installation id; the last
  write wins and the other run reports an id that is no longer stored.
- Without a central registry, forgetting only deletes the local UUID; events
  already in Datadog expire with the index retention (see `TELEMETRY.md`).
- Publishing the endpoint, the collector and the dashboards is separate work.
