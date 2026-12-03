import { Command, Flags } from '@oclif/core';

import { assertExplicitPath } from '../claims/deterministicPath.js';
import { isClaimKind } from '../claims/kindRegistry.js';
import { parseStateRepos } from '../context/resolve.js';
import { runClaimApply } from '../mutations/apply.js';
import {
  AUDIT_TRAIL_FLAGS,
  MUTATION_CONTROL_FLAGS,
  auditTrailOptions,
} from '../mutations/support.js';
import { claimSchemasDir } from '../schema/claimSchemas.js';
import { createClaimValidator } from '../utils/ajvValidation.js';
import {
  readClaimFile,
  validateClaimDocument,
} from '../utils/claimFileValidation.js';
import { DEFAULT_FEATURE_SOURCE } from '../utils/featureSource.js';

export default class Apply extends Command {
  static description =
    'Validate a claim file and provision it. Dry run unless --commit. Network access requires GITHUB_TOKEN authentication.';

  static flags = {
    file: Flags.string({
      char: 'f',
      required: true,
      description: 'Path to a YAML claim file',
    }),
    source: Flags.string({
      description: 'Feature source URL or local path',
      default: DEFAULT_FEATURE_SOURCE,
    }),
    refresh: Flags.boolean({
      description: 'Refresh cached Feature schemas',
    }),
    path: Flags.string({
      description:
        'Destination path for a new SecretsClaim or TFWorkspaceClaim; must match an existing claim path',
    }),
    org: MUTATION_CONTROL_FLAGS.org,
    commit: MUTATION_CONTROL_FLAGS.commit,
    'no-wait': MUTATION_CONTROL_FLAGS['no-wait'],
    'wait-for-checks': MUTATION_CONTROL_FLAGS['wait-for-checks'],
    'state-repos': MUTATION_CONTROL_FLAGS['state-repos'],
    ...AUDIT_TRAIL_FLAGS,
  };

  static examples = [
    '<%= config.bin %> <%= command.id %> -f claim.yaml',
    '<%= config.bin %> <%= command.id %> -f claim.yaml --org my-org',
    '<%= config.bin %> <%= command.id %> -f claim.yaml --org my-org --commit --issue 42',
    '<%= config.bin %> <%= command.id %> -f secret.yaml --path claims/secrets/my-secret.yaml --commit',
  ];

  async run(): Promise<void> {
    const { flags } = await this.parse(Apply);

    const read = await readClaimFile(flags.file);
    if ('errors' in read) {
      this.error(read.errors.join('\n'));
    }
    const claim = read.claim;
    const { kind } = read;
    if (!isClaimKind(kind)) {
      this.error(`Unknown claim kind: ${kind}`);
    }
    const name = claim.name;
    if (typeof name !== 'string' || name.length === 0) {
      this.error('Claim is missing the required "name" field');
    }

    // `--path` is the user's own input: reject a bad one before validating,
    // which may resolve Feature schemas over the network.
    if (flags.path !== undefined) {
      assertExplicitPath(kind, name, flags.path);
    }

    const validator = createClaimValidator({
      schemasDir: claimSchemasDir(this.config.root),
    });
    const errors = await validateClaimDocument(claim, kind, {
      validator,
      source: flags.source,
      refresh: flags.refresh,
    });
    if (errors.length > 0) {
      this.error(errors.join('\n'));
    }

    await runClaimApply({
      org: flags.org,
      kind,
      name,
      claim,
      commit: flags.commit,
      noWait: flags['no-wait'],
      waitForChecks: flags['wait-for-checks'],
      path: flags.path,
      stateRepos:
        flags.commit && flags.org
          ? parseStateRepos(flags['state-repos'], flags.org)
          : undefined,
      ...auditTrailOptions(flags),
      writeOutput: (output) => this.log(output),
      writeDiagnostic: (output) => process.stderr.write(output),
    });
  }
}
