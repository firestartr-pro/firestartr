# watch-checks command and --wait-for-checks provision integration

The CLI currently polls the provision workflow run but has no visibility into the
downstream wet PR check runs that reflect actual reconciliation status. A provision
workflow can report "success" while the wet PR's plan or apply check runs have failed.

We add a standalone `watch-checks` command and an opt-in `--wait-for-checks` flag
on `create`/`edit --commit`. The command discovers the wet PR by matching
claim-ref annotations (branch name first, content fallback), polls all check runs
on the PR until completion, and reports per-CR status with output summaries.

State repos are discovered by convention (`<org>/state-github`, `<org>/state-infra`)
with a `--state-repos` override. The most recent open wet PR is selected when
multiple match. Timeout defaults to 30 minutes with 10s polling. Exit codes are
distinct: 0=pass, 1=fail, 2=timeout, 3=wet-PR-not-found.

## Update: a merged wet PR is judged by its completed runs

The provision workflow merges the wet PR and then stops; the operator reconciles
afterwards. Waiting for every check run on a merged PR made a change that was
already applied end in `Wet PR checks failed: timeout` whenever a slow run after
the apply (for example `synth`) outlived the timeout.

For the `--commit` post-provision watch only (`watchWetPrChecks`), once the PR is
merged the watch stops as soon as the completed runs give a verdict: a completed
failure, or every `apply` run completed (a wet PR can hold several resources,
each with its own apply). Without a verdict, such as an apply that is still
running or never registered, the watch still ends in `timeout`: the change is not
reported as applied without evidence, and a line says the apply is not
confirmed. An open PR keeps the rule above: every run must complete. The
standalone `watch-checks` command is unchanged.

### Known limit: the expected set of applies is not known

The watch only sees check runs that are already registered. The operator
registers the runs of a dependent resource later, when it starts reconciling it,
so the watch can settle on the first applies and miss a dependent's later
failure. Likewise, if every registered run is complete but no `apply` is
registered yet, `watchCheckRuns` returns as it did before this update. Fixing
both needs a reliable list of the resources a wet PR will apply, which is not
derived here (tracked in #317).
