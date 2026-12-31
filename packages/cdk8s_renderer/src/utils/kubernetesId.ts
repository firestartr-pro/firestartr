export const KUBERNETES_ID_KEY = 'backstage.io/kubernetes-id';
export const KUBERNETES_NAMESPACE_KEY = 'backstage.io/kubernetes-namespace';
export const KUBERNETES_LABEL_SELECTOR_KEY =
  'backstage.io/kubernetes-label-selector';

export const MAX_LABEL_VALUE_LENGTH = 63;

const LABEL_VALUE = /^([A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?)?$/;

/**
 * `<kind>-<name>` with the kind lowercased and without the `Claim` suffix
 * (`component-platform`). `claim.name` is used, not `_parentClaimName`, so
 * TFWorkspace variants match their own catalog entity.
 */
export function buildKubernetesId(claim: any): string {
  const kind = String(claim.kind)
    .replace(/Claim$/, '')
    .toLowerCase();
  const id = `${kind}-${claim.name}`;

  if (id.length > MAX_LABEL_VALUE_LENGTH || !LABEL_VALUE.test(id)) {
    throw new Error(
      `Cannot set the Backstage Kubernetes plugin id for ${claim.kind} '${claim.name}': ` +
        `'${id}' is not a valid label value (at most ${MAX_LABEL_VALUE_LENGTH} characters, ` +
        `matching ${LABEL_VALUE}). Shorten the claim name or set '${KUBERNETES_ID_KEY}' by hand.`,
    );
  }

  return id;
}

/**
 * Repository feature and secrets-section CRs never go through the patch
 * pipeline, so they build their labels from the repository CR they follow.
 */
export function kubernetesLabelsFromRepo(repoCr: any): {
  labels?: Record<string, string>;
} {
  const id = repoCr?.metadata?.labels?.[KUBERNETES_ID_KEY];

  return id ? { labels: { [KUBERNETES_ID_KEY]: id } } : {};
}
