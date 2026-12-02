const SECRET_REF =
  /\$\{\{\s*ref:secretsclaim:([a-zA-Z0-9_-]+):([a-zA-Z0-9_-]+)\s*\}\}/g;

export interface SecretRef {
  raw: string;
  claim: string;
  key: string;
}

/**
 * Lists every `${{ ref:secretsclaim:<claim>:<key> }}` in a template value.
 */
export function findSecretRefs(value: string): SecretRef[] {
  return [...value.matchAll(SECRET_REF)].map(([raw, claim, key]) => ({
    raw,
    claim,
    key,
  }));
}

/**
 * Turns every `${{ ref:secretsclaim:<claim>:<key> }}` in a template value
 * into the External Secrets template placeholder for that key. Any other
 * text, including a single-brace `${VAR}`, is left untouched.
 *
 * Key names are always indexed (`{{ index . "my-key" }}`) because
 * `{{ .my-key }}` is not valid Go-template syntax for names with `-`.
 */
export function interpolateSecretRefs(value: string): string {
  return value.replace(
    SECRET_REF,
    (_match, _claim: string, key: string) => `{{ index . "${key}" }}`,
  );
}
