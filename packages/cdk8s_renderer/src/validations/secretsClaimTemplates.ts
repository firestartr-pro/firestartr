import { RenderClaims } from '../renderer/types';
import { findSecretRefs } from '../charts/secrets/templateInterpolation';

const IS_SECRETS_CLAIM = /^SecretsClaim-/;

// cdk8s drops a `__proto__` key when it serializes the ExternalSecret, so the
// templated key would silently vanish from the target Secret.
const FORBIDDEN_TEMPLATE_NAMES = new Set(['__proto__']);

/**
 * Fails the render when a SecretsClaim `externalSecrets.templates[]` entry
 * would produce a wrong or missing key in the target Secret:
 * - the claim pulls no `externalSecrets.secrets[]`, so no ExternalSecret
 *   renders the templates (or there is nothing for them to compose);
 * - its `secretName` repeats another template or a pulled `secretName`;
 * - its `secretName` is one cdk8s cannot serialize;
 * - a `${{ ref:secretsclaim:<claim>:<key> }}` in its `value` points at
 *   another claim or at a key not declared in `externalSecrets.secrets[]`.
 *
 * `pushSecrets[]` are separate resources and never collide with these keys.
 */
export function validateSecretsClaimTemplates(renderClaims: RenderClaims) {
  for (const ref of Object.keys(renderClaims)) {
    if (!IS_SECRETS_CLAIM.test(ref)) continue;

    const claim = renderClaims[ref].claim;
    const externalSecrets = claim.providers?.external_secrets?.externalSecrets;
    const templates: { secretName: string; value: string }[] =
      externalSecrets?.templates || [];

    if (templates.length === 0) continue;

    const pulledKeys = new Set<string>(
      (externalSecrets.secrets || []).map(
        (secret: { secretName: string }) => secret.secretName,
      ),
    );
    const templateKeys = new Set<string>();
    const prefix = `SecretsClaim/${claim.name}`;

    if (pulledKeys.size === 0) {
      throw new Error(
        `${prefix}: externalSecrets.templates[] needs at least one entry in externalSecrets.secrets[]`,
      );
    }

    for (const { secretName, value } of templates) {
      const where = `${prefix} template '${secretName}'`;

      if (FORBIDDEN_TEMPLATE_NAMES.has(secretName)) {
        throw new Error(`${where}: '${secretName}' is not a valid key name`);
      }

      if (pulledKeys.has(secretName)) {
        throw new Error(
          `${where}: key '${secretName}' collides with a pulled secret of the same claim`,
        );
      }

      if (templateKeys.has(secretName)) {
        throw new Error(
          `${where}: key '${secretName}' is declared by more than one template`,
        );
      }

      templateKeys.add(secretName);

      for (const secretRef of findSecretRefs(value)) {
        if (secretRef.claim !== claim.name) {
          throw new Error(
            `${where}: ref '${secretRef.raw}' points at another claim; only '${claim.name}' is allowed`,
          );
        }

        if (!pulledKeys.has(secretRef.key)) {
          throw new Error(
            `${where}: ref '${secretRef.raw}' uses key '${secretRef.key}', which is not declared in externalSecrets.secrets[]`,
          );
        }
      }
    }
  }
}
