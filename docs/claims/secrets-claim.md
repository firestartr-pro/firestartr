# Claim SecretsClaim

A secrets claim manages secrets in Kubernetes using the External Secrets Operator, enabling secure synchronization of secrets from external secret stores. It provides secure synchronization between external secret stores and Kubernetes secrets, supporting both pulling secrets from external stores and pushing generated secrets to them.

## Example

```yaml
kind: SecretsClaim
name: app-secrets
version: "1.0"
description: "Application secrets for user service"
type: "application"
lifecycle: "production"
system: "system:user-management"
profile:
  displayName: "App Secrets"
  email: "platform-team@example.com"
  picture: "https://example.com/icons/secrets.png"
annotations:
  team: "backend"
  security-level: "high"
providers:
  external_secrets:
    name: "app-secrets-store"
    secretStore:
      kind: "SecretStore"
      name: "aws-secrets-manager"
    pushSecrets:
      - secretName: "database-password"
        refreshInterval: "90d"
        generator:
          name: "pg-password-generator"
          kind: "Password"
          apiVersion: "external-secrets.io/v1alpha1"
          outputKey: "password"
          conversionStrategy: "None"
        data:
          username: "postgres"
        template:
          type: "Opaque"
    externalSecrets:
      refreshInterval: "1h"
      secrets:
        - secretName: "database-credentials"
          remoteRef: "prod/database/credentials"
        - secretName: "third-party-api-keys"
          remoteRef: "prod/integrations/api-keys"
        # Pick one field out of a JSON-valued remote secret
        - secretName: "kevin_token"
          remoteRef: "creds"
          property: "users.kevin.token"
      # Compose new keys from the pulled secrets of this claim
      templates:
        - secretName: "kevin_auth_header"
          value: "Bearer ${{ ref:secretsclaim:app-secrets:kevin_token }}"
```

When the remote secret is a JSON document, `property` selects one field of it
(ESO `remoteRef.property`). Without it, the whole JSON is stored under
`secretName`. See
[External Secrets provider](../public/providers/external_secrets/README.md#externalsecrets-pull)
for details.

## API

```yaml
# Base ClaimEnvelope properties (inherited)
name: string                    # Required. The name of the claim
kind: string                   # Required. Must be "SecretsClaim"
description: string            # Optional. A description of the claim
type: string                   # Optional. Secrets type
lifecycle: string              # Optional. Lifecycle stage
version: string                # Optional. Version of the claim
providers: object              # Required. Provider configurations
profile: object                # Optional. Secrets profile information
  displayName: string          # Optional. Display name for the secrets
  email: string               # Optional. Contact email
  picture: string             # Optional. Secrets icon/logo URL
annotations: object            # Optional. Key-value annotations
  # Pattern properties: '^[a-zA-Z0-9/.-]+$'
  <key>: string               # Annotation value

# SecretsClaim specific properties
system: string                 # Optional. Reference to parent system (pattern: '^system:[^:]+$')

# Provider configurations (anyOf: external secrets OR push secrets)
providers:
  external_secrets: object     # Required. External Secrets provider configuration
    name: string              # Required. SecretStore name
    secretStore: object       # Required. SecretStore configuration
      name: string            # Required. SecretStore name
      kind: string            # Optional. SecretStore kind
        # Enum values: ["SecretStore", "ClusterSecretStore"]
    
    # Option 1: External Secrets (pull secrets from external store)
    externalSecrets: object   # Required when using external secrets
      refreshInterval: string # Optional. Refresh interval for external secrets
      secrets: array          # Optional. List of external secrets to sync
        - object              # External secret configuration
          secretName: string  # Required. Name of the secret in Kubernetes
          remoteRef: string   # Optional. Reference to the external secret
          property: string    # Optional. Non-empty. Field of a JSON-valued remote secret (ESO remoteRef.property)
      templates: array        # Optional. Extra keys composed from the pulled secrets of this claim
        - object
          secretName: string  # Required. Key in the target Secret (pattern: '^[a-zA-Z0-9_-]+$')
          value: string       # Required. Text with any number of ${{ ref:secretsclaim:<claim>:<key> }}
    
    # Option 2: Push Secrets (generate and push secrets to external store)
    pushSecrets: array        # Required when using push secrets
      - object                # Push secret configuration
        secretName: string    # Required. Name of the Kubernetes secret
        refreshInterval: string # Optional. Refresh interval
        generator: object     # Required. Secret generator configuration
          name: string        # Required. Generator name
          kind: string        # Optional. Generator kind
            # Enum values: ["ACRAccessToken", "ClusterGenerator", "ECRAuthorizationToken", "Fake", "GCRAccessToken", "GithubAccessToken", "QuayAccessToken", "Password", "STSSessionToken", "UUID", "VaultDynamicSecret", "Webhook", "Grafana"]
          apiVersion: string  # Optional. Generator API version
          conversionStrategy: string # Optional. Conversion strategy
          outputKey: string   # Optional. Output key for generated secret
        data: object          # Optional. Secret data
        template: object      # Optional. Secret template
```

## Templates

`externalSecrets.templates[]` builds extra keys of the target Secret out of the
secrets the claim pulls, for example a connection string made of a user, a
password and a host. Each entry has a `secretName` (the new key) and a `value`:
static text with any number of references to pulled keys.

```yaml
externalSecrets:
  secrets:
    - secretName: user
      remoteRef: prod/db/user
    - secretName: pass
      remoteRef: prod/db/pass
  templates:
    - secretName: dsn
      value: "postgres://${{ ref:secretsclaim:my-claim:user }}:${{ ref:secretsclaim:my-claim:pass }}@db.internal:5432/app"
    - secretName: auth-header
      value: "Bearer ${{ ref:secretsclaim:my-claim:pass }}"
```

The target Secret keeps every pulled key (`user`, `pass`) and adds the templated
ones (`dsn`, `auth-header`). A claim without `templates[]` renders exactly as
before. More examples are in the
[External Secrets provider](../public/providers/external_secrets/README.md#templates-pull).

### Reference syntax

A reference is `${{ ref:secretsclaim:<claim>:<key> }}`, the same
`ref:secretsclaim:<claim>:<key>` used by other claims, wrapped in `${{ ... }}`
so it is unambiguous inside a string.

- `<claim>` must be the name of the claim being rendered: references to another
  `SecretsClaim` are not supported.
- `<key>` must be a `secrets[].secretName` of the same claim. Templates cannot
  reference other templates.
- `<key>` accepts only letters, digits, `-` and `_`. A pulled `secretName` that
  contains `.` cannot be referenced: in a template the ref is left as literal
  text (not interpolated, not rejected), and other claims cannot reference it.
  Use a `secretName` without dots and select the remote field with `remoteRef`
  or `property`.

`templates[]` only composes pulled keys, so it needs `secrets[]`. A non-empty
`templates[]` with `secrets` omitted or empty passes schema validation but fails
the render (see [Rendering fails when](#rendering-fails-when)).
`templates: []` adds no `spec.target.template`.

### Literal text and escaping

Only the `${{` opener is special.

| You write | The key contains |
| --- | --- |
| `${HOME}` | `${HOME}` (single-brace text passes through) |
| `$${{ ref:secretsclaim:my-claim:user }}` | the literal `${{ ref:secretsclaim:my-claim:user }}`, not resolved and not validated |
| `{{ something }}` | the literal `{{ something }}` |

> The `$${{` escape is the renderer's own choice. It is not yet agreed with the
> reference alignment in
> [prefapp/gitops-k8s#1654](https://github.com/prefapp/gitops-k8s/issues/1654)
> and may change.

### Rendering fails when

The error names the claim and, when one is at fault, the template.

- `templates[]` is non-empty but `externalSecrets.secrets` is omitted or empty;
- a reference points at another claim;
- a reference uses a key that is not in `externalSecrets.secrets[]`;
- a template `secretName` equals a pulled `secretName` (even if the values would
  be the same);
- two templates share a `secretName`;
- `secretName` does not match `^[a-zA-Z0-9_-]+$`, which the claim schema also
  rejects. Dots are not allowed, unlike in `secrets[].secretName`.

`pushSecrets[]` are separate resources and never collide with these keys.

### Using a templated key from another claim

Every key of the target Secret, pulled or templated, can be referenced from any
claim that references secrets (`ComponentClaim`, `OrgSettingsClaim`,
`OrgWebhookClaim`, `TfWorkspaceClaim`) with the same whole-value syntax:

```yaml
kind: ComponentClaim
name: my-service
providers:
  github:
    secrets:
      actions:
        - name: DATABASE_URL
          value: "ref:secretsclaim:my-claim:dsn"    # templated key
        - name: DATABASE_USER
          value: "ref:secretsclaim:my-claim:user"   # pulled key
```

A key that is neither pulled nor templated still fails the render for
`ComponentClaim`, `OrgSettingsClaim` and `TfWorkspaceClaim`. `OrgWebhookClaim`
resolves the ref but does not cross-check the key at render time, so a typo there
is not caught by the render. Pulled keys containing `.` cannot be referenced (see
[Reference syntax](#reference-syntax)). See
[Secret references in `value`](../public/providers/github/org-settings.md#secret-references-in-value).

### Limits (v1)

Same claim only and pull only. The reasons are in
[ADR 0009](../../packages/cdk8s_renderer/docs/adr/0009-secretsclaim-templates-same-claim-pull-only.md).
`pushSecrets[].template` is still accepted by the schema and not rendered.
