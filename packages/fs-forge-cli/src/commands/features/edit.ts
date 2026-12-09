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

const FEATURE_ARG_FLAG = /^--(?:no-)?args\./;

/**
 * The argv minus the schema-derived `args.*` flags. They are unknown until the
 * schema is resolved, and oclif rejects an unknown flag whatever `strict` says.
 * A flag that takes its value from the next argument is dropped with it.
 */
function withoutFeatureArgFlags(argv: string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const value = argv[index];
    if (!FEATURE_ARG_FLAG.test(value)) {
      kept.push(value);
      continue;
    }
    const next = argv[index + 1];
    if (!value.includes('=') && next !== undefined && !next.startsWith('-')) {
      index++;
    }
  }
  return kept;
}

export default class FeaturesEdit extends FeatureSchemaCommand {
  static get applyFeatureDefaults(): boolean {
    return false;
  }

  private target?: ComponentTarget;
  private targetInput?: string;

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
    // The pin lookup read the target from the argv without the args flags: keep
    // its claim only while this parse still names the same target.
    const targetInput = args.component ?? flags.file;
    const target = this.targetInput === targetInput ? this.target : undefined;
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
        target,
      },
      { schemasDir: claimSchemasDir(this.config.root) },
    );
  }

  /**
   * An edit preserves the stored pin, so its `args.*` flags come from the
   * pinned version's schema: `validate` already resolves the claim that way.
   */
  protected async pinnedFeatureVersion(): Promise<string | undefined> {
    const argv = this.argv;
    const { args, flags } = await this.parse(
      { args: FeaturesEdit.args, flags: FeaturesEdit.flags, strict: false },
      withoutFeatureArgFlags(argv),
    );
    // `parse` replaces `this.argv`; the real run still needs every argument.
    this.argv = argv;
    this.target = await loadComponentTarget({
      component: args.component,
      file: flags.file,
      org: flags.org,
    });
    this.targetInput = args.component ?? flags.file;
    return getFeatureReferences(this.target.claim).find(
      ({ name }) => name === flags.name,
    )?.version;
  }
}
