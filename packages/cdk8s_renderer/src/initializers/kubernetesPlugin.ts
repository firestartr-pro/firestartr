import { InitializerPatches } from './base';
import { getKubernetesNamespace } from '../rendererConfig';
import {
  KUBERNETES_ID_KEY,
  KUBERNETES_LABEL_SELECTOR_KEY,
  KUBERNETES_NAMESPACE_KEY,
  buildKubernetesId,
} from '../utils/kubernetesId';

/**
 * Adds what Backstage's Kubernetes plugin needs to find the Firestartr
 * resources of a claim: `kubernetes-id` and `kubernetes-namespace`
 * annotations on the catalog entity and a matching `kubernetes-id` label on
 * the rendered CRs.
 *
 * Opt-in (a namespace in `renderer-config.yaml`). A claim that declares
 * `kubernetes-id` or `kubernetes-label-selector` keeps full control.
 */
export class KubernetesPluginInitializer extends InitializerPatches {
  // each patch below declares its own providers
  applicableProviders: string[] = [];

  static applicableKinds = [
    'ComponentClaim',
    'SystemClaim',
    'DomainClaim',
    'GroupClaim',
    'UserClaim',
    'TFWorkspaceClaim',
    'OrgWebhookClaim',
    'OrgRulesetClaim',
  ];

  async __validate() {
    return true;
  }

  async __patches(claim: any, _previousCR: any) {
    const namespace = getKubernetesNamespace();

    if (!namespace) return [];

    const annotations = claim.annotations ?? {};

    if (
      KUBERNETES_ID_KEY in annotations ||
      KUBERNETES_LABEL_SELECTOR_KEY in annotations
    )
      return [];

    // fail fast, naming the claim
    const id = buildKubernetesId(claim);

    return [
      {
        validate() {
          return true;
        },

        apply(cr: any) {
          cr.metadata = cr.metadata ?? {};

          // copy: the catalog and the CR charts share `claim.annotations`,
          // so writing into it would leak the entity annotations to the CR
          const annotations = { ...(cr.metadata.annotations ?? {}) };

          annotations[KUBERNETES_ID_KEY] = id;

          if (!(KUBERNETES_NAMESPACE_KEY in annotations)) {
            annotations[KUBERNETES_NAMESPACE_KEY] = namespace;
          }

          cr.metadata.annotations = annotations;

          return cr;
        },

        identify() {
          return 'initializers/KubernetesPluginInitializer';
        },

        applicable() {
          return { applicableProviders: ['catalog'] };
        },
      },

      {
        validate() {
          return true;
        },

        apply(cr: any) {
          cr.metadata = cr.metadata ?? {};
          cr.metadata.labels = cr.metadata.labels ?? {};

          cr.metadata.labels[KUBERNETES_ID_KEY] = id;

          return cr;
        },

        identify() {
          return 'initializers/KubernetesPluginInitializer';
        },

        applicable() {
          return { applicableProviders: ['github', 'terraform'] };
        },
      },
    ];
  }
}
