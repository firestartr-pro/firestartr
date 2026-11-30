# ADR 0017: Feature schemas resolve per version; the cache is keyed by version

## Status
Accepted. Supersedes decision 1 of [ADR 0004](./0004-feature-crud-architecture.md).

## Context

ADR 0004 resolved every Feature-args contract through the version the Feature
index marked current, whatever version the caller pinned, and cached the result
as `~/.cache/fs-forge/features/<name>.json`. That made two things wrong
([#115](https://github.com/firestartr-pro/firestartr/issues/115),
[#116](https://github.com/firestartr-pro/firestartr/issues/116)):

- `features add --version 1.8.1` validated against the index's version, and
  failed with `Unknown version for feature release_please: 2.0.0` whenever the
  index listed a version whose schema was not published yet.
- The name-keyed cache never expired, so after a release the CLI kept showing and
  validating the previous version's args until someone passed `--refresh`.

Persisted cache entries are the only data here; a name-keyed entry carries no
version, so it cannot be migrated and is left to be ignored.

## Decision

- The resolver is `resolveFeatureSchema(source, name, {version, refresh})`.
  A pinned version selects the schema, and the Feature index is not read at all.
  Without a pinned version the index is read on every run to learn the current
  version, which is what picks up a new release without `--refresh`.
- Cache entries are `<name>@<version>.json`. `--refresh` still forces a fetch
  from the Feature source, and an unparseable entry is still replaced.
- Name and version are validated against the same segment pattern before they
  become a file name.
- Old `<name>.json` entries are ignored; there is no migration step.

The callers pass what they already know: `features add|edit` read `--version`
from argv, and `validate` uses each reference's `version`. `--help --json` does
not gain a field saying which schema version produced the flags.

## Consequences

- Pinning a version is now authoritative for the args contract, so a claim can be
  validated against the schema of the version it actually deploys.
- Every run without a pinned version reads one extra index file; offline runs
  keep working only from a `<name>@<version>.json` entry the caller pinned.
- A user upgrading from an older CLI keeps a stale `<name>.json` file in the
  cache directory that nothing reads.
