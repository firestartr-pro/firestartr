# External Secrets Provider

The `external_secrets` provider renders [External Secrets Operator](https://external-secrets.io/latest/)
resources from a `SecretsClaim`. It supports both directions:

- **Pull** (`externalSecrets`) — an `external-secrets.io/v1` `ExternalSecret` that
  fetches keys from an external provider into a Kubernetes Secret.
- **Push** (`pushSecrets`) — an `external-secrets.io/v1alpha1` `PushSecret` that
  pushes a generated secret to an external provider.

> **This provider does not configure your secrets backend.** It references an
> **existing** `SecretStore` or `ClusterSecretStore`. Installing the External
> Secrets Operator, creating the store, and configuring its provider (AWS
> Secrets Manager/Parameter Store, Vault, Azure Key Vault, …) are separate
> concerns. See the [External Secrets documentation](https://external-secrets.io/latest/).

## Example

```yaml
kind: SecretsClaim
name: secret_a
system: system:system_a
owner: group:group_a
version: "1.0"
providers:
  external_secrets:
    name: app-tenant-env
    secretStore:
      name: app-tenant-env
      kind: SecretStore           # SecretStore | ClusterSecretStore (default SecretStore)
    externalSecrets:              # pull
      refreshInterval: 90d
      secrets:
        - secretName: rds_conn
          remoteRef: rds_conn
    pushSecrets:                  # push
      - secretName: my-postgres
        refreshInterval: 90d
        generator:
          name: pg-generator
          kind: Password
```

A claim must declare `secretStore` and **at least one** of `externalSecrets` or
`pushSecrets`.

## Fields

### `providers.external_secrets`

| Field | Required | Description |
| --- | --- | --- |
| `name` | Yes | Entity/external name; recorded as an annotation. |
| `secretStore` | Yes | Reference to an existing store (below). |
| `externalSecrets` | One of | Pull configuration. |
| `pushSecrets` | One of | Push configuration. |

### `secretStore`

| Field | Required | Description |
| --- | --- | --- |
| `name` | Yes | Name of the existing `SecretStore`/`ClusterSecretStore`. |
| `kind` | No | `SecretStore` or `ClusterSecretStore`. Defaults to `SecretStore`. |

### `externalSecrets` (pull)

| Field | Required | Description |
| --- | --- | --- |
| `refreshInterval` | No | How often to refresh. Defaults to `1y`. |
| `secrets[]` | No | List of pulled keys. |
| `secrets[].secretName` | Yes | Kubernetes Secret key. |
| `secrets[].remoteRef` | No | Remote key; defaults to `secretName`. |
| `secrets[].property` | No | Non-empty. Selects one field of a JSON-valued remote secret. Passed verbatim to `remoteRef.property`. |
| `templates[]` | No | Extra keys composed from the pulled keys. See [Templates](#templates-pull). |
| `templates[].secretName` | Yes | Key in the target Secret. Only letters, digits, `-` and `_`. |
| `templates[].value` | Yes | Text with any number of `${{ ref:secretsclaim:<claim>:<key> }}`. |

#### Reading a field from a JSON secret

Some backends, such as OVHcloud Secret Manager, store each secret as a JSON
document. Without `property`, ESO stores the **whole JSON** under `secretName`.
Set `property` to pick one value; several entries can share the same
`remoteRef`:

```yaml
secrets:
  - secretName: kevin_token
    remoteRef: creds
    property: users.kevin.token
  - secretName: creds_type
    remoteRef: creds
    property: type
```

The renderer does not parse `property`: each ESO provider interprets it (OVH
uses dot notation for nested values). A path that does not exist fails in ESO at
sync time, not at render time. References such as
`ref:secretsclaim:<claim>:kevin_token` still resolve by `secretName`.

#### Templates (pull)

`templates[]` composes new keys of the target Secret from the pulled keys of the
same claim:

```yaml
externalSecrets:
  secrets:
    - { secretName: user, remoteRef: prod/db/user }
    - { secretName: pass, remoteRef: prod/db/pass }
    - { secretName: token, remoteRef: prod/api/token }
  templates:
    # several refs in one value
    - secretName: dsn
      value: "postgres://${{ ref:secretsclaim:my-claim:user }}:${{ ref:secretsclaim:my-claim:pass }}@db.internal:5432/app"
    # static text plus one ref
    - secretName: auth-header
      value: "Bearer ${{ ref:secretsclaim:my-claim:token }}"
    # single-brace ${VAR} stays plain text
    - secretName: shell-snippet
      value: "export CACHE=${HOME}/cache TOKEN=${{ ref:secretsclaim:my-claim:token }}"
```

Rules:

- Refs use `ref:secretsclaim:<claim>:<key>` inside `${{ ... }}`. `<claim>` is the
  claim itself and `<key>` a pulled `secretName`.
- Pulled keys stay in the target Secret next to the templated keys. A claim
  without `templates[]` renders as before.
- Only `${{` is special. `${VAR}` passes through, `$${{` writes a literal `${{`
  (not resolved or validated), and any other `{{` in the text is kept literally.
  The `$${{` escape is not yet agreed with
  [prefapp/gitops-k8s#1654](https://github.com/prefapp/gitops-k8s/issues/1654).
- Other claims reference a templated key like a pulled one, for example
  `value: "ref:secretsclaim:my-claim:dsn"`. A missing key fails the render for
  `ComponentClaim`, `OrgSettingsClaim` and `TfWorkspaceClaim`; `OrgWebhookClaim`
  does not cross-check keys at render time.
- Reference parsing accepts only letters, digits, `-` and `_` in `<key>`. A
  pulled `secretName` containing `.` cannot be referenced: in a template it is
  left as literal text (not interpolated, not rejected), and other claims cannot
  reference it. Use a `secretName` without dots and select the remote field with
  `remoteRef` or `property`.

The render fails, naming the claim and the template, when:

```yaml
templates:
  - secretName: a
    value: "${{ ref:secretsclaim:other-claim:user }}"   # ref to another claim
  - secretName: b
    value: "${{ ref:secretsclaim:my-claim:missing }}"   # key not in secrets[]
  - secretName: user                                    # same name as a pulled key
    value: "static"
  - secretName: b                                       # duplicate template name
    value: "x"
```

The render also fails when `templates[]` is non-empty and `secrets[]` is
omitted or empty. A template `secretName` with a `.` is also rejected, so every
templated key can be referenced from other claims.

Limits in v1: same claim only (templates cannot reference other claims or other
templates) and pull only (`pushSecrets[].template` is still not rendered).

### `pushSecrets[]` (push)

| Field | Required | Description |
| --- | --- | --- |
| `secretName` | Yes | Target remote name and default remote key. |
| `refreshInterval` | No | Push refresh interval. Defaults to `5m`. |
| `updatePolicy` | No | Defaults to `Replace`. |
| `deletionPolicy` | No | Defaults to `None`. |
| `conversionStrategy` | No | Defaults to `None`. |
| `generator` | Yes | Generator used to produce the secret value. |
| `data` / `template` | No | Accepted by the schema but **not rendered** — see Notes. |
| `generator.conversionStrategy` | No | Accepted by the schema but **not rendered** — see Notes. |

### `generator`

| Field | Required | Description |
| --- | --- | --- |
| `name` | Yes | Name of the generator resource. |
| `kind` | No | Generator kind. Defaults to `Password`. |
| `apiVersion` | No | Defaults to `generators.external-secrets.io/v1`. |
| `outputKey` | No | Secret key produced. Defaults to `password`. |

Supported generator kinds: `ACRAccessToken`, `ClusterGenerator`,
`ECRAuthorizationToken`, `Fake`, `GCRAccessToken`, `GithubAccessToken`,
`QuayAccessToken`, `Password`, `STSSessionToken`, `UUID`, `VaultDynamicSecret`,
`Webhook`, `Grafana`. These are External Secrets generator resource kinds — they
identify which controller-side generator produces the value; they are not cloud
integrations implemented by Firestartr.

## Rendered resources

### `ExternalSecret`

- `metadata.name`: normalized claim name.
- `spec.refreshInterval`: `externalSecrets.refreshInterval` or `1y`.
- `spec.secretStoreRef`: `{ name, kind }` from `secretStore` (kind defaults to
  `SecretStore`).
- `spec.target`: `{ name: <normalized claim name>, creationPolicy: Owner, deletionPolicy: Delete }`.
- `spec.data[]`: one entry per `secrets[]`, with `secretKey` = `secretName` and
  `remoteRef.key` = `remoteRef` or `secretName`, plus `remoteRef.property` only
  when `property` is set.
- `spec.target.template`: only when `templates[]` is non-empty.
  `data[<secretName>]` is the `value` with each ref replaced by
  `{{ index . "<key>" }}` and each literal `{{` by `{{ "{{" }}`;
  `mergePolicy: Merge` keeps the pulled keys. With no `templates[]`, or an empty
  one, there is no `spec.target.template`.

No `ExternalSecret` is rendered when `externalSecrets.secrets` is omitted. A
non-empty `templates[]` with `secrets` omitted or empty fails the render, even
though the schema accepts it: templates only compose pulled keys, so declare at
least one `secrets[]` entry.

All secrets in a single claim are merged into **one** `ExternalSecret` with
multiple `data` entries.

### `PushSecret`

- `metadata.name`: `<secretName>-<claim-name>` normalized.
- `spec.updatePolicy` / `spec.deletionPolicy` / `spec.refreshInterval`.
- `spec.secretStoreRefs[]`: `{ kind, name }` from `secretStore`.
- `spec.selector.generatorRef`: `{ apiVersion, kind, name }` from `generator`.
- `spec.data[]`: `conversionStrategy` and a `match` with
  `remoteRef.remoteKey = secretName` and
  `secretKey = generator.outputKey || password`.

One `PushSecret` is rendered per `pushSecrets` entry.

Both resources carry `firestartr.dev/claim-ref` and `firestartr.dev/external-name`
annotations.

## Notes

- **Reference, not configuration.** The store must already exist. The rendered
  resources only point at it.
- **Renderer modes.** A `SecretsClaim` renders in the `externalSecrets` and `all`
  renderer modes, and also under the legacy `terraform` mode.
- **`data`, `template`, and `generator.conversionStrategy` are declarative-only.**
  The claim schema accepts them on `pushSecrets[]`, but the renderer does not copy
  them into the generated `PushSecret`. Only the top-level
  `pushSecrets[].conversionStrategy` is rendered.
- **One pull target per claim.** Because all pulled keys share a single
  `ExternalSecret`, they share one target Secret named after the claim.
