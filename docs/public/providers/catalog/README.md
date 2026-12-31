# Catalog Provider (implicit)

The `catalog` provider is **implicit**: you never declare a `providers.catalog`
block. Whenever catalog output is enabled, every claim that has a catalog mapping
is projected into a [Backstage](https://backstage.io/) catalog entity as part of
normal rendering. The entity is derived from the claim itself — its kind, name,
`owner`, `system`, `profile`, and other fields. `OrgSettingsClaim` is the
exception: it renders only GitHub CRs and no catalog entity.

Catalog output is produced in the `catalog` and `all` renderer modes. There is no
default renderer mode: you must select at least one provider (`--provider`, or
`--all-providers` for `all`). When `all` is selected, catalog output is included
alongside the provider's managed resources.

## Claim-to-entity mapping

| Claim kind | Entity kind | Notable `spec` fields |
| --- | --- | --- |
| `DomainClaim` | `Domain` | `owner` |
| `SystemClaim` | `System` | `owner`, `domain` |
| `GroupClaim` | `Group` | `type`, `profile`, `parent`, `children`, `members` |
| `UserClaim` | `User` | `profile`, `memberOf`; an admin GitHub role adds the `firestartr.backstage.dev/org-role: owner` annotation |
| `ComponentClaim` | `Component` | `type`, `lifecycle`, `owner`, `system`, `subComponentOf`, `providesApis`, `consumesApis` |
| `ComponentClaim` + `providesApis` | `API` (one per entry) | `type`, `lifecycle`, `owner`, `system`, definition URL |
| `TFWorkspaceClaim` | `Resource` | `type` (`resourceType` or `tfresource`), `owner`, `system`, `values`, `dependsOn` |
| `SecretsClaim` | `Resource` | `type: secret-set`, `owner`, `system`, `secrets` |
| `ArgoDeployClaim` | `Resource` | `type` (`type` or `argodeploy`) |
| `OrgWebhookClaim` | `Resource` | `type: webhook`, `owner`, `system` |
| `OrgRulesetClaim` | `Resource` | `type: ruleset`, `owner`, `system` |

All entities use `apiVersion: backstage.io/v1alpha1`. Annotations on the claim
are copied onto the entity. `OrgSettingsClaim` does **not** produce a catalog
entity.

## Examples

A component and its API:

```yaml
kind: ComponentClaim
name: component_a
type: service
lifecycle: production
system: "system:system_a"
owner: "group:group_a"
providesApis:
  - name: component-a-api
    type: openapi
    definitionfile: api/openapi.yaml
providers:
  github:
    org: firestartr-test
    name: component_a
    visibility: private
    branchStrategy:
      name: main
```

A Terraform workspace becomes a `Resource` whose `dependsOn` lists references
found in its values:

```yaml
kind: TFWorkspaceClaim
name: data-processor
resourceType: tfresource
owner: "group:firestartr-team"
system: "system:firestartr-system"
providers:
  terraform:
    name: data-processor
    source: Inline
    values:
      source_bucket: ${{ tfworkspace:s3-bucket:outputs.bucket_arn }}
```

The rendered `Resource` gets `dependsOn: ["resource:s3-bucket"]`.

## What it needs

- A `name` (present on every claim).
- `owner` where the entity spec requires it; components default a missing owner
  to `nobody`, and webhook resources do the same.
- `system` / `domain` references where applicable.
- For `ComponentClaim` APIs, a resolvable GitHub `org` and repository `name`,
  plus a default branch (from an optional `branchStrategy.defaultBranch`,
  falling back to `main`), to build the definition URL.

## Notes

- **No configuration block.** `providers.catalog` is not read. Where a claim
  schema exposes it (for example `DomainClaim`/`SystemClaim`), it is not consumed
  by the catalog charts.
- **Entity names.** Most entities use the claim name directly. Resource entities
  for secrets and webhooks use a prefixed, normalized name
  (`secrets-<claim>` / `orgwebhook-<claim>`), and Terraform workspaces use the
  normalized claim name with the claim name as the entity `title`.
- **Automatic for every mapped claim.** There is no per-claim opt-in or opt-out
  at the claim level; catalog generation is controlled by the renderer mode.

## Backstage Kubernetes plugin metadata

Backstage's Kubernetes plugin shows the Firestartr resources of an entity when
both sides carry the same identifier. When the claims repo opts in, the
renderer adds it automatically:

- **Catalog entities** get the annotations `backstage.io/kubernetes-id` and
  `backstage.io/kubernetes-namespace`.
- **Firestartr CRs** rendered from the claim get the label
  `backstage.io/kubernetes-id`, with the same value. This includes repository
  features and repository secrets sections.

The id is `<kind>-<name>` with the kind lowercased and without the `Claim`
suffix, for example `component-platform` or `group-platform`.

Covered claim kinds: `ComponentClaim`, `SystemClaim`, `DomainClaim`,
`GroupClaim`, `UserClaim`, `TFWorkspaceClaim`, `OrgWebhookClaim` and
`OrgRulesetClaim` (`SystemClaim` and `DomainClaim` only get entity
annotations, as they have no CRs). Not covered: `SecretsClaim`,
`ArgoDeployClaim`, `OrgSettingsClaim` and the `API` entities generated from
`providesApis`.

### Opt in

The namespace cannot be inferred. Set it once in `.config/renderer-config.yaml`
of the claims repo:

```yaml
kubernetes:
  namespace: acme-firestartr
```

It must be a valid namespace name (a DNS-1123 label of at most 63 characters)
and must match the namespace where the operator runs (`operator_namespace` in
your infra). Without the file the output does not change. An invalid file, an
invalid namespace or an id that is not a valid label value (longer than 63
characters) stops the render with an error that names the file or the claim.

### Manual control

A claim that sets `backstage.io/kubernetes-id` or
`backstage.io/kubernetes-label-selector` in its `annotations` keeps full
control: nothing is added to its entity or its CRs. A claim that only sets
`backstage.io/kubernetes-namespace` keeps that value and gets the id and the
label.

### Notes

- The CRs already carry a `backstage.io/kubernetes-id` *annotation* with the
  claim name. The plugin does not read it and it is left as it is, so it
  differs from the new label value.
- A CR gets the label when its claim is hydrated again, so adoption is
  gradual; entities are annotated as soon as the catalog is re-rendered.
- Group and User entities have no Kubernetes tab in Backstage by default.
- Backstage still needs `kubernetes.customResources` for the Firestartr CRDs,
  RBAC to list them and the operator's cluster registered.

See [ADR 0010](../../../../packages/cdk8s_renderer/docs/adr/0010-backstage-kubernetes-plugin-metadata.md).
