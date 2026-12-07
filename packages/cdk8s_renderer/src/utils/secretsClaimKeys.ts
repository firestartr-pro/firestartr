/**
 * Keys of a SecretsClaim's target Secret that other claims can reference:
 * the pulled `externalSecrets.secrets[].secretName`s plus the
 * `externalSecrets.templates[].secretName`s.
 */
export function getReferenceableKeys(secretClaim: any): string[] {
  const externalSecrets =
    secretClaim?.providers?.external_secrets?.externalSecrets;

  return [
    ...(Array.isArray(externalSecrets?.secrets) ? externalSecrets.secrets : []),
    ...(Array.isArray(externalSecrets?.templates)
      ? externalSecrets.templates
      : []),
  ].map((entry: { secretName: string }) => entry.secretName);
}
