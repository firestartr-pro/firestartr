# fs-forge-cli — Package Rules

- `src/commands/create/*.ts`, `src/commands/kinds.ts` and `src/claims/kinds.ts`
  are generated from the claim schemas of `@firestartr/firestartr-claims_schemas`
  (`npm run generate`, also run by `prebuild`). Never hand-write create flags.
- Claim schemas are not defined here: to change a claim's contract, change
  `packages/cdk8s_renderer`. What belongs to the CLI (kind icon and summary,
  flag descriptions, hidden flags, extra keywords) lives in
  `src/schema/claimOverlay.ts`; a patch whose path no longer exists throws.
  Load claim schemas only through `src/schema/claimSchemas.ts`.
- After a build or codegen change, regenerate and commit `oclif.manifest.json`
  (`npx oclif manifest`); CI checks it is in sync.
- Tests load claim schemas with `loadClaimSchema(claimSchemasDir(root), kind)` (or
  `createClaimValidator`), never inline them, and invoke commands through `@oclif/test` instead
  of setting up files with raw `fs` calls.

## Review

Rules a reviewer checks on every diff. Each one was missed by our own review
and caught later by Copilot.

- New code matches the guards its **siblings** apply: another command of the
  same kind, or the other read or write path of the same file. A guard the
  sibling applies and the new code skips is a bug until the diff says why.
- Resolve the org, the state repos and the claims repo through
  `src/context/resolve.ts` (`orgFromContext`, `parseStateRepos`,
  `resolveClaimsRepository`), never from a flag or variable read in place.
  Check that a fetched claim is the one asked for with `assertClaimIdentity`
  (`src/mutations/support.ts`).
- Validate an existing document against its schema before reporting it as
  unchanged, satisfied or noop.
- Check local input (a `--path`, a file, a flag combination) before the first
  network call.
- Start a timeout's deadline at function entry, so time spent before the loop
  counts.
- With `--json`, stdout carries exactly one JSON document; progress and logs go
  to stderr. A helper that writes to stdout (such as `waitForDispatch`) takes
  its presentation from the caller, and a JSON-mode caller passes one that keeps
  stdout clean. Test each `--json` path that publishes or dispatches by parsing
  the whole stdout with `JSON.parse`.

## Validation

After any change, from `packages/fs-forge-cli/`, in order:

```sh
npm run lint-fix
npx tsc --noEmit
npm run build
export ORG=firestartr-test && npm test -- --runInBand
```
