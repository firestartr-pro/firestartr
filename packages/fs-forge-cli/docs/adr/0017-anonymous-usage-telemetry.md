# ADR 0017: Anonymous usage telemetry

## Status

Accepted. Implemented for
[firestartr-github-project#31](https://github.com/firestartr-pro/firestartr-github-project/issues/31);
no endpoint is published yet.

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
| `fs.install_id` | random UUID v4 | Created on first use, not derived from the user, machine, email or org |
| `fs.command` | `validate` | Command id, never its arguments |
| `fs.flags` | `["json","org"]` | Names only, never values |
| `fs.cli_version` | `3.2.0` | |
| `fs.node_version` | `22.13.0` | |
| `fs.os` | `linux` | `process.platform` |
| `fs.is_ci` | `false` | |
| `fs.success` | `true` | |
| `fs.duration_ms` | `412` | Finish minus start, in milliseconds |

The record's `timeUnixNano` and `observedTimeUnixNano` are the finish time.
`severityNumber` is `9` (`INFO`) on success and `17` (`ERROR`) on failure. The
`body` is always the empty string: it is free text, so it never carries data
and the collector forces it empty. `service.name` is `fs-forge-cli` and
`service.version` is the CLI version.

Logs were chosen over spans because the events are counted, not traced. Datadog
APM does not retain every span, so counting distinct installations would need a
100% retention filter billed per indexed span, and APM can bill per host. A log
record fits "one event per run" and distinct counts over `fs.install_id` are
cheap. The runs have no parent/child relation, so nothing is lost besides the
native start and end timestamps, replaced by `fs.duration_ms`.

The CLI never sends flag values, organization or repository names, claim data,
paths, hostnames, usernames, emails, tokens or the client IP. The collector
enforces the same allowlist on its side.

### The `finally` hook, not `postrun`

`postrun` is skipped when a command throws, so with `postrun` `success` would
always be `true`. `finally` runs on both paths and receives the error. `prerun`
records the start time; `finally` computes `fs.duration_ms` and sends.

A command that fails — including one that succeeds through `this.exit(0)` —
makes oclif call `process.exit()`. On those paths the hook awaits the send
(300 ms timeout) so the log record is not killed in flight. When a command returns
normally the hook does not await: the process exits once the event loop drains
and the CLI pays no extra latency.

`help`, `version` and `telemetry` are never sent. `--help` and `--version` do
not produce an event either, because oclif resolves no command for them.

### Opt-out precedence

1. `DO_NOT_TRACK=1` disables telemetry.
2. `FS_FORGE_TELEMETRY=0|false|no|off` disables it; `1|true|yes|on` enables it,
   including in CI.
3. The stored preference from `fs-forge telemetry disable`.
4. CI (`CI`, `GITHUB_ACTIONS`, `GITLAB_CI`, `JENKINS_URL`, `BUILDKITE`,
   `CIRCLECI`, `TF_BUILD`, `TEAMCITY_VERSION`) disables it by default.
5. Otherwise it is enabled.

`FS_FORGE_TELEMETRY_ENDPOINT` overrides the compiled endpoint. The compiled
default is empty on purpose: with no endpoint, telemetry is inert, which is the
state until the collector is deployed.

### Identity, state and notice

State lives in `telemetry.json` next to the context config file
(`$XDG_CONFIG_HOME/fs-forge/` by default, or next to `$FS_FORGE_CONFIG`). Writes
are atomic. The install UUID is created on first tracked run and only when it
can be persisted: an ID regenerated on every run would corrupt the installation
count, so an unwritable config directory drops the event instead.

The first run in a terminal shows a one-time notice on stderr, never stdout,
and never in CI. `--json` output stays byte-identical. `fs-forge telemetry
status` prints the effective decision, its reason, the state path, the endpoint
and the install id; `enable` and `disable` persist the preference.

## Alternatives considered

### `postrun` with a synthetic success flag

Rejected: `postrun` does not run on failure, so the failure path cannot be
reported without a second hook.

### An OpenTelemetry SDK

Rejected: a short-lived CLI should not pay SDK startup and dependencies for one
event. The payload is built by hand and sent with `fetch`.

### A per-run UUID

Rejected: installations are counted by distinct `fs.install_id`. A fresh value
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

- Usage, command mix, version, OS, CI share and success rate are observable per
  environment without user-identifying data.
- Telemetry is off until a release ships a non-empty endpoint, and remains
  inert on machines where the state file cannot be written.
- Two concurrent first runs may both generate an install id; the last write
  wins and the other run reports an id that is no longer stored.
- Publishing the endpoint, the collector and the dashboards is separate work.
