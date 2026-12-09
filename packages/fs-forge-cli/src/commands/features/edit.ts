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

export default class FeaturesEdit extends FeatureSchemaCommand {
  static get applyFeatureDefaults(): boolean {
    return false;
  }

  private target?: ComponentTarget;

  static args = COMPONENT_ARG;
  static description =
    'Edit a Feature reference on a ComponentClaim. Pass --name <feature> with --help to load schema-derived args.* flags. Omit --version and --ref to preserve the current pin.';
  static usage =
    '(COMPONENT | --file <path>) --name <feature> [--version <version> | --ref <ref>]';
  static helpRelationships = [FEATURE_TARGET_RELATIONSHIP];
  static examples = [
    '<%= config.bin %> <%= command.id %> my-component --name logging --org my-org',
    '<%= config.bin %> <%= command.id %> --file component.yaml --name logging --ref main',
  ];
  static flags = {
    ...FEATURE_SCHEMA_FLAGS,
    ...FEATURE_TARGET_FLAGS,
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(FeaturesEdit);
    if (!this.featureSchema) this.error('Unable to resolve Feature schema');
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
   * pinned version's schema: `validate` already resolves the claim that way.
   */
  protected async pinnedFeatureVersion(
    feature: string,
    target: FeatureTargetArgv,
  ): Promise<string | undefined> {
    this.target = await loadComponentTarget({
      ...target,
      // `--org` defaults to the same resolution (see `ORG_FLAG`), which the
      // pre-parse cannot see; an explicit `--org` still wins.
      org: target.org ?? orgFromContext(),
    });
    return getFeatureReferences(this.target.claim).find(
      (reference) => reference.name === feature,
    )?.version;
  }
}
