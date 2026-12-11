import { Command, Flags } from '@oclif/core';
import { claimSchemasDir } from '../schema/claimSchemas.js';
import { createClaimValidator } from '../utils/ajvValidation.js';
import {
  readClaimFile,
  validateClaimDocument,
} from '../utils/claimFileValidation.js';
import { DEFAULT_FEATURE_SOURCE } from '../utils/featureSource.js';

export default class Validate extends Command {
  static description = 'Validate a YAML claim file against its schema';

  static flags = {
    file: Flags.string({
      char: 'f',
      multiple: true,
      required: true,
      description:
        'Path to a YAML claim file (can be specified multiple times)',
    }),
    source: Flags.string({
      description: 'Feature source URL or local path',
      default: DEFAULT_FEATURE_SOURCE,
    }),
    refresh: Flags.boolean({
      description: 'Refresh cached Feature schemas',
    }),
  };

  static examples = [
    '<%= config.bin %> <%= command.id %> -f claim.yaml',
    '<%= config.bin %> <%= command.id %> -f component.yaml -f group.yaml',
  ];

  async run(): Promise<void> {
    const { flags } = await this.parse(Validate);
    const files = flags.file as string[];

    const validator = createClaimValidator({
      schemasDir: claimSchemasDir(this.config.root),
    });

    const results: Array<{
      file: string;
      kind: string | null;
      valid: boolean;
      errors: string[];
    }> = [];

    for (const filePath of files) {
      try {
        const read = await readClaimFile(filePath);
        if ('errors' in read) {
          results.push({
            file: filePath,
            kind: null,
            valid: false,
            errors: read.errors,
          });
          continue;
        }

        const errors = await validateClaimDocument(read.claim, read.kind, {
          validator,
          source: flags.source,
          refresh: flags.refresh,
        });
        results.push({
          file: filePath,
          kind: read.kind,
          valid: errors.length === 0,
          errors,
        });
      } catch (err) {
        results.push({
          file: filePath,
          kind: null,
          valid: false,
          errors: [(err as Error).message],
        });
      }
    }

    process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);

    const anyInvalid = results.some((r) => !r.valid);
    if (anyInvalid) {
      this.exit(1);
    }
  }
}
