import { orgFromContext } from '../../context/resolve.js';
import {
  COMPONENT_ARG,
  FEATURE_SCHEMA_FLAGS,
  FEATURE_TARGET_FLAGS,
  FEATURE_TARGET_RELATIONSHIP,
  FeatureSchemaCommand,
} from '../../utils/featureCommand.js';
import { FEATURE_REFERENCE_SPECS } from '../../features/dynamicFlags.js';
import {
  loadComponentTarget,
  runFeatureMutation,
} from '../../features/mutation.js';
import { auditTrailOptions } from '../../mutations/support.js';
import { claimSchemasDir } from '../../schema/claimSchemas.js';
import {
  buildFeatureReference,
  getFeatureReferences,
} from '../../utils/features.js';

import type { ComponentTarget } from '../../features/mutation.js';
import type { FeatureTargetArgv } from '../../features/dynamicFlags.js';
import type { FeaturePin } from '../../utils/featureSchema.js';

export default class FeaturesEdit extends FeatureSchemaCommand {
  static get applyFeatureDefaults(): boolean {
    return false;
  }

  private target?: ComponentTarget;
  private preloadedTarget?: FeatureTargetArgv;

  static args = COMPONENT_ARG;
  static description =
    'Edit a Feature reference on a ComponentClaim. Pass --name <feature> with --help to load schema-derived args.* flags. Those flags come from the Feature index current version; the pinned version is resolved when the command runs. Omit --version and --ref to preserve the current pin.';
  static usage =
    '(COMPONENT | --file <path>) --name <feature> [--version <version> | --ref <ref>]';
  static helpRelationships = [FEATURE_TARGET_RELATIONSHIP];
  static examples = [
    '<%= config.bin %> <%= command.id %> my-component --name logging --org my-org',
    '<%= config.bin %> <%= command.id %> --file component.yaml --name logging --ref logging-v1',
  ];
  static flags = {
    ...FEATURE_SCHEMA_FLAGS,
    ...FEATURE_TARGET_FLAGS,
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(FeaturesEdit);
    if (!this.featureSchema) this.error('Unable to resolve Feature schema');
    this.assertParsedTarget({
      component: args.component,
      file: flags.file,
      org: flags.org,
    });
    const feature = buildFeatureReference(flags as Record<string, unknown>, [
      ...FEATURE_REFERENCE_SPECS,
      ...this.featureSpecs,
    ]);
    await runFeatureMutation(
      {
        operation: 'edit',
        component: args.component,
        file: flags.file,
        org: flags.org,
        commit: flags.commit,
        noWait: flags['no-wait'],
        waitForChecks: flags['wait-for-checks'],
        stateRepos: flags['state-repos'],
        ...auditTrailOptions(flags),
        json: flags.json,
        feature,
        featureSchema: this.featureSchema,
        target: this.target,
      },
      { schemasDir: claimSchemasDir(this.config.root) },
    );
  }

  /**
   * An edit preserves the stored pin, so its `args.*` flags come from the
   * schema the pinned version or ref names: `validate` already resolves the
   * claim that way.
   */
  protected claimFeaturePin = async (
    feature: string,
    target: FeatureTargetArgv,
  ): Promise<FeaturePin> => {
    this.preloadedTarget = {
      ...target,
      // `--org` defaults to the same resolution (see `ORG_FLAG`), which the
      // pre-parse cannot see; an explicit `--org` still wins.
      org: target.org ?? orgFromContext(),
    };
    this.target = await loadComponentTarget(this.preloadedTarget);
    const pinned = getFeatureReferences(this.target.claim).find(
      (reference) => reference.name === feature,
    );
    return { version: pinned?.version, ref: pinned?.ref };
  };

  /**
   * An edit without `--version` reads its `args.*` flags from the claim the
   * argv named before oclif could parse it. An arg flag only that claim's pin
   * declares changes what the argv means, so the final parse can name another
   * target, whose schema was never resolved: refuse to edit that claim.
   */
  private assertParsedTarget(parsed: FeatureTargetArgv): void {
    const preloaded = this.preloadedTarget;
    if (
      !preloaded ||
      (preloaded.component === parsed.component &&
        preloaded.file === parsed.file &&
        preloaded.org === parsed.org)
    ) {
      return;
    }
    this.error(
      `The args flags of the pinned Feature version change the edit target: ${describeTarget(preloaded)} before, ${describeTarget(parsed)} once parsed. Pass --version <version> to choose the args flags.`,
    );
  }
}

/** How a target reading reads in an error message. */
function describeTarget(target: FeatureTargetArgv): string {
  const named = [
    target.component ? `COMPONENT ${target.component}` : undefined,
    target.file ? `--file ${target.file}` : undefined,
  ].filter((part): part is string => part !== undefined);
  return named.length > 0 ? named.join(' and ') : 'no target';
}
