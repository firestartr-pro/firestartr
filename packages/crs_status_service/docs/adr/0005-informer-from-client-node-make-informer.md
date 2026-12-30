# Informer comes from `@kubernetes/client-node`'s `makeInformer`

`crs_status_service` watches CRs with the `makeInformer` that
`@kubernetes/client-node` ships, wrapped in a small per-kind class. It does not
import the operator's `reflector.ts`, and it does not keep its own list-and-watch
loop.

## Context

The service's reason to exist is isolation from the operator (PRD Decisions 2 &
4): Backstage read-traffic must never touch the reconcile process. Importing
`operator/src/reflector.ts` would drag a compile/runtime dependency on the entire
operator package — and re-trip the operator validation gate — undoing that
isolation.

This ADR originally chose a hand-written list-and-watch loop, pinned to client
`1.4.0`. That loop was wrong in three ways: its initial list always came back
empty, a CR deleted during a disconnect kept its last phase until restart, and the
HTTP server could start before the cache was filled. The client's own informer
already handles list, resume from the last resource version, relist on 410 and
`delete` events for objects missing after a relist.

## Decision

Use the client's `makeInformer`. The wrapper only maps `add`/`update`/`delete`
events to the cache, fails startup if the first list fails, and restarts the
informer after real errors. The package keeps no dependency on `operator`.

## Consequences

- Real code-level isolation from `operator`; no shared-machinery coupling.
- List, resume and relist behaviour is the library's, not ours to maintain.
- The exact `1.4.0` pin is no longer required: the package uses the same
  `^` range as the other packages and moves with them (see [ADR 0007](../../../../docs/adr/0007-dependency-update-policy.md)).
- The informer does not restart itself after an error; the wrapper does, after a
  fixed 5 s delay, resuming from the last resource version.
