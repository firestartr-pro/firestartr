import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import YAML from 'yaml';

import { getFeatureReferences } from './features.js';
import { resolveFeatureSchema, validateFeatureArgs } from './featureSchema.js';
import { isRecord } from './isRecord.js';

import type { ClaimValidator } from './ajvValidation.js';

/** A claim file read from disk, with the `kind` its envelope declares. */
export type ClaimFileRead =
  { claim: Record<string, unknown>; kind: string } | { errors: string[] };

export interface ClaimValidationOptions {
  validator: ClaimValidator;
  /** Feature source URL or local path, as `validate --source` takes it. */
  source: string;
  refresh?: boolean;
}

/** A YAML file read from disk, whatever kind of document it holds. */
export type YamlObjectRead =
  { document: Record<string, unknown> } | { errors: string[] };

/**
 * Reads and parses a YAML file. A missing file or a YAML that is not an object
 * comes back as the errors `validate` reports.
 */
export async function readYamlObject(
  filePath: string,
): Promise<YamlObjectRead> {
  if (!existsSync(filePath)) {
    return { errors: [`File not found: ${filePath}`] };
  }

  const content = await readFile(filePath, 'utf8');
  let document: unknown;
  try {
    document = YAML.parse(content);
  } catch (parseErr) {
    return { errors: [`Invalid YAML: ${(parseErr as Error).message}`] };
  }

  if (!isRecord(document)) {
    return { errors: ['File does not contain a valid YAML object'] };
  }

  return { document };
}

/** Reads a claim file; a document without `kind` is an error as well. */
export async function readClaimFile(filePath: string): Promise<ClaimFileRead> {
  const read = await readYamlObject(filePath);
  if ('errors' in read) return read;

  const { document } = read;
  if (!document.kind) {
    return { errors: ['Claim is missing the required "kind" field'] };
  }
  return { claim: document, kind: document.kind as string };
}

/**
 * The schema and Feature checks every command that accepts a claim file runs.
 * Returns the error list; empty means the document may be published.
 */
export async function validateClaimDocument(
  claim: Record<string, unknown>,
  kind: string,
  options: ClaimValidationOptions,
): Promise<string[]> {
  const result = await options.validator.validate(claim, kind);
  const errors = [...result.errors];
  if (kind !== 'ComponentClaim') return errors;

  let features: ReturnType<typeof getFeatureReferences> = [];
  try {
    features = getFeatureReferences(claim);
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  for (const feature of features) {
    try {
      const schema = await resolveFeatureSchema(options.source, feature.name, {
        version: feature.version,
        ref: feature.ref,
        refresh: options.refresh,
      });
      const featureResult = validateFeatureArgs(schema, feature.args ?? {});
      errors.push(
        ...featureResult.errors.map(
          (error) => `Feature ${feature.name}: ${error}`,
        ),
      );
    } catch (error) {
      errors.push(
        `Feature ${feature.name}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
  return errors;
}
