import path from 'path';
import featuresPreparer from 'features_preparer';

import type { RendererTestContext } from './auxiliar';
import { createTestContext, rendererTestFixtures } from './auxiliar';
import { App } from 'cdk8s';
import { AllowedProviders, reconfigureProvider, setPath } from '../src/config';
import { getRendererConfig } from '../src/rendererConfig';
import { renderClaims } from '../src/renderer/claims-render';
import { MOCK_FEATURES } from '../src/overriders/featureOverride';
import { MOCK_STITCHING_FEATURES } from '../src/claims/stitching/stitching';
import {
  KUBERNETES_ID_KEY as ID,
  KUBERNETES_LABEL_SELECTOR_KEY as SELECTOR,
  KUBERNETES_NAMESPACE_KEY as NS,
  buildKubernetesId,
} from '../src/utils/kubernetesId';

describe('Backstage Kubernetes plugin metadata', () => {
  jest.setTimeout(60000);

  process.env.ORG = 'firestartr-test';

  let context: RendererTestContext;

  beforeAll(async () => {
    context = await createTestContext({});
  });

  beforeEach(async () => {
    context = await context.resetRendererState();
  });

  afterAll(async () => {
    await context.destroy();
  });

  const config = (namespace: any = 'acme-firestartr') =>
    context.addInitializerFixture('renderer-config', {
      kubernetes: { namespace },
    });

  const render = async (claimRefs?: string[]) =>
    (
      await context.renderClaims(
        claimRefs ? { claimRefs } : undefined,
        { crsPath: rendererTestFixtures.noCrs, excludeGithubCrs: true },
      )
    ).renderedMap;

  const find = (map: any, kind: string, name: string) =>
    Object.values(map).find(
      (cr: any) => cr.kind === kind && cr.metadata.name === name,
    ) as any;

  const ofKind = (map: any, kind: string) =>
    Object.values(map).filter((cr: any) => cr.kind === kind) as any[];

  describe('without the config file', () => {
    it('adds neither annotations nor labels', async () => {
      const map = await render();

      for (const cr of Object.values(map) as any[]) {
        expect(cr.metadata.labels?.[ID]).toBeUndefined();
        expect(cr.metadata.annotations?.[NS]).toBeUndefined();
      }
      // the legacy annotation of the entity is untouched
      expect(
        find(map, 'Component', 'component-a').metadata.annotations[ID],
      ).toBeUndefined();
    });
  });

  describe('with the config file', () => {
    it('annotates catalog entities with <kind>-<name>', async () => {
      config();
      const map = await render();

      const expected: [string, string, string][] = [
        ['Component', 'component-a', 'component-component_a'],
        ['Group', 'group-a', 'group-group_a'],
        ['User', 'user-a', 'user-user_a'],
        ['System', 'system-a', 'system-system_a'],
        ['Domain', 'domain-a', 'domain-domain_a'],
        ['Resource', 'orgwebhook-a', 'orgwebhook-orgwebhook_a'],
        ['Resource', 'orgruleset-a', 'orgruleset-orgruleset_a'],
        ['Resource', 'tfworkspace-a', 'tfworkspace-tfworkspace_a'],
      ];

      for (const [kind, name, id] of expected) {
        const entity = find(map, kind, name);
        expect(entity).toBeDefined();
        expect(entity.metadata.annotations[ID]).toBe(id);
        expect(entity.metadata.annotations[NS]).toBe('acme-firestartr');
      }
    });

    it('labels the repository, feature and secrets section CRs', async () => {
      config();
      await context.applyPatches('component_a', [
        {
          op: 'add',
          path: '/providers/github/features',
          value: [{ name: 'feature_a', version: '' }],
        },
      ]);
      // Render the fixture feature instead of downloading it.
      MOCK_FEATURES(() =>
        featuresPreparer.renderFeatureFromPath(
          path.join(__dirname, 'fixtures/features/feature_a'),
          '/tmp/feature_rendered',
          undefined,
          {},
        ),
      );
      MOCK_STITCHING_FEATURES(async () => []);

      let map: any;
      try {
        map = await render(['ComponentClaim-component_a']);
      } finally {
        MOCK_FEATURES(undefined);
        MOCK_STITCHING_FEATURES(undefined);
      }

      const repo = ofKind(map, 'FirestartrGithubRepository')[0];
      expect(repo.metadata.labels[ID]).toBe('component-component_a');

      const sections = ofKind(map, 'FirestartrGithubRepositorySecretsSection');
      expect(sections.length).toBeGreaterThan(0);
      for (const cr of sections) {
        expect(cr.metadata.labels[ID]).toBe('component-component_a');
      }

      const features = ofKind(map, 'FirestartrGithubRepositoryFeature');
      expect(features.length).toBeGreaterThan(0);
      for (const cr of features) {
        expect(cr.metadata.labels[ID]).toBe('component-component_a');
      }
    });

    it('labels group, membership, webhook and ruleset CRs', async () => {
      config();
      const map = await render();

      const checks: [string, string][] = [
        ['FirestartrGithubGroup', 'group-'],
        ['FirestartrGithubMembership', 'user-'],
        ['FirestartrGithubOrgWebhook', 'orgwebhook-'],
        ['FirestartrGithubOrgRuleset', 'orgruleset-'],
      ];

      for (const [kind, prefix] of checks) {
        // the generated `<org>-all` group is not rendered from a claim
        const crs = ofKind(map, kind).filter(
          (cr: any) => cr.metadata.labels['claim-ref'] !== 'firestartr-test-all',
        );
        expect(crs.length).toBeGreaterThan(0);
        for (const cr of crs) {
          expect(cr.metadata.labels[ID]).toMatch(new RegExp(`^${prefix}`));
        }
      }
    });

    it('does not label OrgSettings CRs', async () => {
      config();
      const map = await render();

      for (const cr of Object.values(map) as any[]) {
        if (cr.kind.startsWith('FirestartrGithubOrganization')) {
          expect(cr.metadata.labels?.[ID]).toBeUndefined();
        }
      }
      expect(
        ofKind(map, 'FirestartrGithubOrganizationSettings').length,
      ).toBeGreaterThan(0);
    });

    it('does not leak entity annotations onto TFWorkspace CRs', async () => {
      config();
      const map = await render(['TFWorkspaceClaim-tfworkspace_variants']);

      const crs = ofKind(map, 'FirestartrTerraformWorkspace');
      expect(crs.length).toBeGreaterThan(0);
      for (const cr of crs) {
        expect(cr.metadata.annotations[NS]).toBeUndefined();
      }
    });

    it('matches entity and CR ids for TFWorkspace variants', async () => {
      config();
      const map = await render(['TFWorkspaceClaim-tfworkspace_variants']);

      const entity = find(map, 'Resource', 'parent-workspace-dr-eu');
      const cr = ofKind(map, 'FirestartrTerraformWorkspace').find(
        (c: any) =>
          c.metadata.annotations['firestartr.dev/external-name'] ===
          'parent-workspace-dr-eu',
      );

      expect(entity.metadata.annotations[ID]).toBe(
        'tfworkspace-parent-workspace-dr-eu',
      );
      expect(cr.metadata.labels[ID]).toBe(entity.metadata.annotations[ID]);
    });

    it('gives claims of different kinds with the same name different ids', () => {
      expect(buildKubernetesId({ kind: 'GroupClaim', name: 'shared' })).toBe(
        'group-shared',
      );
      expect(buildKubernetesId({ kind: 'SystemClaim', name: 'shared' })).toBe(
        'system-shared',
      );
    });
  });

  describe('manual control', () => {
    it('adds nothing when the claim sets kubernetes-id', async () => {
      config();
      await context.applyPatches('component_a', [
        { op: 'add', path: '/annotations', value: { [ID]: 'mine' } },
      ]);
      const map = await render(['ComponentClaim-component_a']);

      const entity = find(map, 'Component', 'component-a');
      expect(entity.metadata.annotations[ID]).toBe('mine');
      expect(entity.metadata.annotations[NS]).toBeUndefined();

      const repo = ofKind(map, 'FirestartrGithubRepository')[0];
      expect(repo.metadata.labels[ID]).toBeUndefined();
      for (const cr of ofKind(map, 'FirestartrGithubRepositorySecretsSection')) {
        expect(cr.metadata.labels?.[ID]).toBeUndefined();
      }
    });

    it('adds nothing when the claim sets a label selector', async () => {
      config();
      await context.applyPatches('component_a', [
        { op: 'add', path: '/annotations', value: { [SELECTOR]: 'app=x' } },
      ]);
      const map = await render(['ComponentClaim-component_a']);

      const entity = find(map, 'Component', 'component-a');
      expect(entity.metadata.annotations[SELECTOR]).toBe('app=x');
      expect(entity.metadata.annotations[ID]).toBeUndefined();
      expect(entity.metadata.annotations[NS]).toBeUndefined();
      expect(
        ofKind(map, 'FirestartrGithubRepository')[0].metadata.labels[ID],
      ).toBeUndefined();
    });

    it('keeps a declared namespace and adds id and label', async () => {
      config();
      await context.applyPatches('component_a', [
        { op: 'add', path: '/annotations', value: { [NS]: 'custom' } },
      ]);
      const map = await render(['ComponentClaim-component_a']);

      const entity = find(map, 'Component', 'component-a');
      expect(entity.metadata.annotations[NS]).toBe('custom');
      expect(entity.metadata.annotations[ID]).toBe('component-component_a');
      expect(
        ofKind(map, 'FirestartrGithubRepository')[0].metadata.labels[ID],
      ).toBe('component-component_a');
    });
  });

  describe('validation', () => {
    it('fails when the id is not a valid label value', async () => {
      config();
      await context.applyPatches('group_a', [
        { op: 'replace', path: '/name', value: 'g'.repeat(60) },
      ]);

      await expect(render(['GroupClaim-' + 'g'.repeat(60)])).rejects.toThrow(
        /GroupClaim 'g{60}'.*not a valid label value/,
      );
    });

    it.each([
      ['an uppercase namespace', 'Acme'],
      ['a namespace with underscores', 'acme_ns'],
      ['a namespace over 63 characters', 'a'.repeat(64)],
      ['a non-string namespace', 5],
    ])('fails with %s', async (_label, namespace) => {
      config(namespace);

      await expect(render()).rejects.toThrow(/Invalid renderer config .*renderer-config\.yaml/);
    });

    it('fails even when no in-scope claim is rendered', async () => {
      config('Bad_NS');

      await expect(render(['SecretsClaim-secret_a'])).rejects.toThrow(
        /Invalid renderer config/,
      );
    });

    it('fails with an unknown key', async () => {
      context.addInitializerFixture('renderer-config', {
        kubernetes: { namespace: 'ok', extra: true },
      });

      await expect(render()).rejects.toThrow(/unknown key 'kubernetes.extra'/);
    });

    it('fails when the root is not a mapping', async () => {
      context.addInitializerFixture('renderer-config', ['kubernetes']);

      await expect(render()).rejects.toThrow(/the root must be a mapping/);
    });

    it('treats an unset claimsDefaults path as no configuration', async () => {
      // direct callers (renderFromImports) may render without defaults;
      // the next render() sets the path again
      setPath('claimsDefaults', undefined as any);

      expect(getRendererConfig()).toEqual({});
      await expect(
        renderClaims(new App(), new App(), {
          renderClaims: {},
          crs: {},
          renames: [],
        } as any),
      ).resolves.toEqual({});
    });

    it('fails with an unknown top-level key', async () => {
      context.addInitializerFixture('renderer-config', { k8s: {} });

      await expect(render()).rejects.toThrow(/unknown key 'k8s'/);
    });
  });

  describe('provider selection', () => {
    it.each(['github', 'catalog'])('works with --provider %s alone', async (provider) => {
      config();
      try {
        reconfigureProvider(provider as any);
        const map = await render(['ComponentClaim-component_a']);
        const kind = provider === 'github' ? 'FirestartrGithubRepository' : 'Component';
        const cr = ofKind(map, kind)[0];
        const value =
          provider === 'github' ? cr.metadata.labels[ID] : cr.metadata.annotations[ID];
        expect(value).toBe('component-component_a');
      } finally {
        reconfigureProvider(AllowedProviders.all);
      }
    });
  });
});
