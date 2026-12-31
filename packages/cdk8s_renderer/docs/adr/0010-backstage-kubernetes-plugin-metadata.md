# Backstage Kubernetes plugin metadata comes from a per-repo config file

The renderer adds the identifiers Backstage's Kubernetes plugin needs
(`backstage.io/kubernetes-id` and `kubernetes-namespace` annotations on catalog
entities, a matching `kubernetes-id` label on CRs) when the claims repo opts in
with `.config/renderer-config.yaml`. The id is `<kind>-<name>`; a claim that
sets `kubernetes-id` or `kubernetes-label-selector` itself gets nothing added.
Behaviour and usage are documented in
[the catalog provider docs](../../../../docs/public/providers/catalog/README.md);
this ADR records why.

## Considered Options

- **Namespace in `claims_defaults.yaml`.** Rejected: its top-level keys are
  claim kinds, so a new key would be read as claim defaults.
- **A new CLI flag.** Rejected: every workflow would need changing. The
  `.config` directory is already passed as `--claimsDefaults`, so a file there
  works with no workflow change and older CLIs ignore it.
- **Id = `claim.name`.** Rejected: names are unique per kind only, so a Group
  and a System with the same name would show each other's resources.
- **Always add the metadata, even to claims that set `kubernetes-id`.**
  Rejected: those claims point at application workloads and would stop showing
  them once the operator namespace is added.
- **Extend `BackstageInitializer`.** Rejected: its kind list also drives
  `project-slug` and `edit-url`.
- **A Global.** Rejected: Globals are for behaviour that applies to every
  matching claim, and this one is skipped per claim by the manual-control rule
  and needs a per-claim id. It is an additive baseline, which is what an
  Initializer is for.

## Consequences

- The namespace duplicates `operator_namespace` in the customer's infra; both
  must stay aligned.
- The existing `kubernetes-id` *annotation* on CRs (`claim.name`) stays, because
  the plugin ignores it and changing it would alter every CR. It differs from
  the new label value.
- Repository feature and secrets-section CRs never go through patches, so their
  charts copy the label from the repository CR.
- CRs change only when their claim is hydrated again, while entities change on
  the next catalog render, so entities can be annotated before their CRs are
  labelled. This is harmless.
- `claims_repo` and `catalog_repo` pin their CLI version separately; both need
  the new one.
- Compatible with
  [0006](./0006-firestartr-backstage-dev-annotation-namespace.md), which only
  forbids the `firestartr.backstage.dev/` prefix on CRs.
