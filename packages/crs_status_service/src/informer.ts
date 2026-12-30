import {
  KubeConfig,
  CustomObjectsApi,
  makeInformer,
  ERROR,
  type Informer,
} from '@kubernetes/client-node';
import type { StatusProjection, Condition } from './types';
import type { StatusCache } from './cache';
import type { ServiceConfig } from './config';
import { derivePhase } from './phase';
import log from './logger';

function extractClaimRef(item: any): {
  claimKind: string | null;
  claimName: string | null;
} {
  const annotations = item?.metadata?.annotations || {};
  const claimRef = annotations['firestartr.dev/claim-ref'];
  if (!claimRef) return { claimKind: null, claimName: null };
  const parts = claimRef.split('/');
  if (parts.length !== 2) return { claimKind: null, claimName: null };
  return { claimKind: parts[0], claimName: parts[1] };
}

function extractConditions(item: any): Condition[] {
  const raw: any[] = item?.status?.conditions || [];
  return raw.map((c: any) => ({
    type: c.type || '',
    status: c.status || '',
    reason: c.reason || '',
    message: c.message || '',
    lastTransitionTime: c.lastTransitionTime || '',
  }));
}

function buildProjection(item: any, namespace: string): StatusProjection {
  const { claimKind, claimName } = extractClaimRef(item);
  const conditions = extractConditions(item);
  return {
    kind: item.kind || '',
    name: item.metadata?.name || '',
    namespace,
    claimKind,
    claimName,
    phase: derivePhase(conditions),
    conditions,
    observedAt: new Date().toISOString(),
  };
}

function pluralToKind(plural: string): string {
  const map: Record<string, string> = {
    terraformworkspaces: 'FirestartrTerraformWorkspace',
    githubgroups: 'FirestartrGithubGroup',
    githubrepositories: 'FirestartrGithubRepository',
    githubrepositorysecretssections: 'FirestartrGithubRepositorySecretsSection',
    githubrepositoryfeatures: 'FirestartrGithubRepositoryFeature',
    githubmemberships: 'FirestartrGithubMembership',
    githuborgwebhooks: 'FirestartrGithubOrgWebhook',
    githuborgrulesets: 'FirestartrGithubOrgRuleset',
    githuborganizationsettings: 'FirestartrGithubOrganizationSettings',
  };
  return map[plural] || plural;
}

export type InformerFactory = (
  kc: KubeConfig,
  path: string,
  listFn: () => Promise<any>,
) => Informer<any>;

const RESTART_DELAY_MS = 5000;

export class KindInformer {
  private informer: Informer<any>;
  private stopped = false;
  private ready = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private onFirstError: ((err: any) => void) | null = null;

  constructor(
    private config: ServiceConfig,
    private plural: string,
    private cache: StatusCache,
    createInformer: InformerFactory = makeInformer as InformerFactory,
    kc: KubeConfig = KindInformer.defaultKubeConfig(),
  ) {
    const api = kc.makeApiClient(CustomObjectsApi);
    const path = `/apis/${config.apiGroup}/${config.apiVersion}/namespaces/${config.namespace}/${plural}`;
    this.informer = createInformer(kc, path, () =>
      api.listNamespacedCustomObject({
        group: config.apiGroup,
        version: config.apiVersion,
        namespace: config.namespace,
        plural,
      }),
    );
    this.informer.on('add', (obj) => this.upsert('ADDED', obj));
    this.informer.on('update', (obj) => this.upsert('MODIFIED', obj));
    this.informer.on('delete', (obj) => this.remove(obj));
    this.informer.on(ERROR, (err) => this.handleError(err));
  }

  private static defaultKubeConfig(): KubeConfig {
    const kc = new KubeConfig();
    kc.loadFromDefault();
    return kc;
  }

  /**
   * Resolves once the first list has filled the cache. Rejects if the
   * informer errors before that, so the service fails fast at boot.
   */
  async start(): Promise<void> {
    const failed = new Promise<never>((_, reject) => {
      this.onFirstError = reject;
    });
    try {
      // A failed first list fires the error callback (rejecting `failed`)
      // before start() resolves, so `failed` wins the race.
      await Promise.race([this.informer.start(), failed]);
    } finally {
      this.onFirstError = null;
    }
    this.ready = true;
    log.info(`Informer ready for ${this.plural}`);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    await this.informer.stop();
  }

  private upsert(phase: string, obj: any): void {
    if (!obj?.metadata?.name) return;
    const kind = obj.kind || pluralToKind(this.plural);
    const projection = buildProjection(obj, this.config.namespace);
    projection.kind = kind;
    this.cache.upsert(kind, obj.metadata.name, projection);
    log.info(
      `Cache ${phase}: ${kind}/${obj.metadata.name} -> ${projection.phase}`,
    );
  }

  private remove(obj: any): void {
    if (!obj?.metadata?.name) return;
    const kind = obj.kind || pluralToKind(this.plural);
    this.cache.delete(kind, obj.metadata.name, this.config.tombstoneTtlMs);
    log.info(`Cache DELETED: ${kind}/${obj.metadata.name} (tombstone set)`);
  }

  private handleError(err: any): void {
    if (this.stopped) return;
    log.error(`Informer error for ${this.plural}: ${err?.message || err}`);
    if (!this.ready) {
      this.onFirstError?.(err);
      return;
    }
    this.scheduleRestart();
  }

  private scheduleRestart(): void {
    if (this.stopped || this.restartTimer) return;
    log.info(`Restarting informer for ${this.plural} in ${RESTART_DELAY_MS}ms`);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.stopped) return;
      this.informer.start().catch((err: any) => this.handleError(err));
    }, RESTART_DELAY_MS);
  }
}
