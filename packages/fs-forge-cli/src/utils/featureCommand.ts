import { Args, Command, Flags } from '@oclif/core';

import {
  applyDynamicFeatureFlags,
  resolveFeatureArgs,
} from '../features/dynamicFlags.js';
import {
  AUDIT_TRAIL_FLAGS,
  MUTATION_CONTROL_FLAGS,
  ORG_FLAG,
} from '../mutations/support.js';
import { DEFAULT_FEATURE_SOURCE } from './featureSource.js';

import type { FlagSpec } from './deriveFlags.js';
import type { FeaturePin } from './featureSchema.js';
import type { FeatureTargetArgv } from '../features/dynamicFlags.js';

export const COMPONENT_ARG = {
  component: Args.string({ description: 'ComponentClaim name' }),
};

export const FEATURE_TARGET_RELATIONSHIP = {
  type: 'exactlyOne',
  args: ['component'],
  flags: ['file'],
};

export const FEATURE_READ_FLAGS = {
  file: Flags.string({
    char: 'f',
    description: 'Local ComponentClaim YAML file',
  }),
  org: ORG_FLAG,
  json: Flags.boolean({ description: 'Output as JSON' }),
};

export const FEATURE_TARGET_FLAGS = {
  ...FEATURE_READ_FLAGS,
  commit: Flags.boolean({
    description: 'Commit the claim and dispatch provisioning',
  }),
  'no-wait': Flags.boolean({
    description: 'Skip waiting for the provision workflow to complete',
  }),
  ...AUDIT_TRAIL_FLAGS,
  'wait-for-checks': MUTATION_CONTROL_FLAGS['wait-for-checks'],
  'state-repos': MUTATION_CONTROL_FLAGS['state-repos'],
};

export const FEATURE_SCHEMA_FLAGS = {
  name: Flags.string({ description: 'Feature name', required: true }),
  version: Flags.string({
    description: 'Feature version to pin',
    exclusive: ['ref'],
  }),
  ref: Flags.string({
    description: 'Feature git reference to pin',
    exclusive: ['version'],
  }),
  repo: Flags.string({ description: 'Feature repository metadata' }),
  source: Flags.string({
    description: 'Feature source URL or local path',
    default: DEFAULT_FEATURE_SOURCE,
  }),
  refresh: Flags.boolean({ description: 'Refresh the cached Feature schema' }),
};

export abstract class FeatureSchemaCommand extends Command {
  /**
   * A static getter rather than a field: oclif's manifest builder copies
   * enumerable statics into the published oclif.manifest.json.
   */
  static get applyFeatureDefaults(): boolean {
    return true;
  }

  protected featureSchema: Record<string, unknown> | undefined;
  protected featureSpecs: FlagSpec[] = [];

  /**
   * The pin the target claim already stores, used when the argv pins none. Only
   * a command that edits a stored reference can know it, so a command that does
   * not override this asks for no claim pin at all.
   */
  declare protected claimFeaturePin?: (
    feature: string,
    target: FeatureTargetArgv,
  ) => Promise<FeaturePin>;

  protected async init(): Promise<void> {
    await super.init();
    const resolved = await resolveFeatureArgs(this.argv, {
      flags: this.ctor.flags,
      claimPin: this.claimFeaturePin?.bind(this),
    });
    if (!resolved) return;
    this.featureSchema = resolved.schema;
    this.featureSpecs = resolved.specs;
    applyDynamicFeatureFlags(
      this.ctor as typeof Command & { FLAG_SPECS?: FlagSpec[] },
      this.argv,
      {
        applyDefaults: (this.ctor as typeof FeatureSchemaCommand)
          .applyFeatureDefaults,
        resolved,
      },
    );
  }
}
