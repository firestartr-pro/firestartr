# SecretsClaim templates: same claim only, pull only in v1

`externalSecrets.templates[]` composes extra keys of the target Secret from the
pulled secrets of the **same** `SecretsClaim`. In v1 it is limited to the pull
direction and to refs to the claim being rendered.

- **Same claim only.** An ingredient can only be a `spec.data` key of the
  `ExternalSecret` being rendered, because the operator evaluates the template
  against that one target Secret. A ref to another claim, or to a key that is
  not in `secrets[]`, fails the render (`validations/secretsClaimTemplates.ts`)
  instead of leaving a value unresolved. Cross-claim refs need a shared
  reference grammar (the optional `<namespace>/<name>` segment is still open in
  prefapp/gitops-k8s#1654) and are left to a later decision. Templates cannot
  reference other templates.
- **Pull only.** `pushSecrets[].template` stays accepted by the schema and
  unrendered. Push has a different lifecycle (generator, remote key) and is out
  of scope.
- **Pulled keys are kept.** The renderer sets `target.template.mergePolicy:
  Merge`. A template whose `secretName` equals a pulled one fails the render,
  because `Merge` would let it silently overwrite the pulled value.
- **Referenceable keys.** Other claims can reference pulled and templated keys
  alike. Template `secretName` is restricted to `^[a-zA-Z0-9_-]+$` (no `.`,
  unlike `secrets[].secretName`) so every templated key matches the reference
  parser. Pulled keys are not restricted: one containing `.` cannot be
  referenced by either parser, and a ref to it in a template stays literal text
  rather than failing. `OrgWebhookClaim` does not cross-check referenced keys
  at render time, so a missing key there is not caught.
- **Escaping.** Only `${{` is special; `${VAR}` passes through. `$${{` writes a
  literal `${{` and any other `{{` is emitted as `{{ "{{" }}`, since the
  operator evaluates static text too. The `$${{` form is this renderer's choice
  and is not yet agreed with prefapp/gitops-k8s#1654; the tokenizer in
  `charts/secrets/templateInterpolation.ts` is the one place to change.

Not yet verified on a cluster: `Merge` keeping pulled keys and the operator
rendering `{{ "{{" }}` as a literal `{{`.
