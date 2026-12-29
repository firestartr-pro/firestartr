import { Command, Flags } from '@oclif/core';
import { claimSchemasDir, listClaimKinds } from '../schema/claimSchemas.js';
import { dotFirestartrSchemasDir } from '../schema/dotFirestartrSchemas.js';
import { createClaimValidator } from '../utils/ajvValidation.js';
import {
  readYamlObject,
  validateClaimDocument,
} from '../utils/claimFileValidation.js';
import { DEFAULT_FEATURE_SOURCE } from '../utils/featureSource.js';
import {
  isPlatformFilePath,
  validatePlatformDocument,
} from '../utils/platformFileValidation.js';

import type { ClaimValidationOptions } from '../utils/claimFileValidation.js';

interface ValidatedFile {
  /** The claim's kind, `platform`, or null when the file is neither. */
  kind: string | null;
  errors: string[];
}

export default class Validate extends Command {
  static description =
    'Validate YAML claim files and platform files against their schemas';

  static flags = {
    file: Flags.string({
      char: 'f',
      multiple: true,
      required: true,
      description:
        'Path to a YAML claim file, or to a platform file directly under platforms/ (can be specified multiple times)',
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
    '<%= config.bin %> <%= command.id %> -f platforms/cluster-a.yaml',
  ];

  async run(): Promise<void> {
    const { flags } = await this.parse(Validate);
    const files = flags.file as string[];

    const validator = createClaimValidator({
      schemasDir: claimSchemasDir(this.config.root),
    });

    const results: Array<ValidatedFile & { file: string; valid: boolean }> = [];

    for (const file of files) {
      let validated: ValidatedFile;
      try {
        validated = await this.validateFile(file, {
          validator,
          source: flags.source,
          refresh: flags.refresh,
        });
      } catch (err) {
        validated = { kind: null, errors: [(err as Error).message] };
      }
      const { kind, errors } = validated;
      results.push({ file, kind, valid: errors.length === 0, errors });
    }

    process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);

    const anyInvalid = results.some((r) => !r.valid);
    if (anyInvalid) {
      this.exit(1);
    }
  }

  private async validateFile(
    filePath: string,
    options: ClaimValidationOptions,
  ): Promise<ValidatedFile> {
    const read = await readYamlObject(filePath);
    if ('errors' in read) return { kind: null, errors: read.errors };

    const { document } = read;
    if (document.kind) {
      const kind = document.kind as string;
      if (
        isPlatformFilePath(filePath) &&
        !listClaimKinds(claimSchemasDir(this.config.root)).includes(kind)
      ) {
        return {
          kind,
          errors: [
            `No schema found for claim kind: ${kind}. ` +
              'Platform files must not have a "kind" field; did you mean "type"?',
          ],
        };
      }
      return {
        kind,
        errors: await validateClaimDocument(document, kind, options),
      };
    }

    if (isPlatformFilePath(filePath)) {
      return {
        kind: 'platform',
        errors: validatePlatformDocument(
          document,
          dotFirestartrSchemasDir(this.config.root),
        ),
      };
    }

    return {
      kind: null,
      errors: [
        'Claim is missing the required "kind" field. ' +
          'A platform file, which has no "kind", must be a .yaml or .yml file directly under a "platforms/" directory',
      ],
    };
  }
}
