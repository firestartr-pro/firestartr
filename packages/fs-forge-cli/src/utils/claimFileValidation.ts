import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import YAML from 'yaml';

import { getFeatureReferences } from './features.js';
import { resolveFeatureSchema, validateFeatureArgs } from './featureSchema.js';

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

/**
 * Reads and parses a claim file. A missing file, a YAML that is not an object
 * or a document without `kind` comes back as the errors `validate` reports.
 */
export async function readClaimFile(filePath: string): Promise<ClaimFileRead> {
  if (!existsSync(filePath)) {
    return { errors: [`File not found: ${filePath}`] };
  }

  const content = await readFile(filePath, 'utf8');
  let claim: unknown;
  try {
    claim = YAML.parse(content);
  } catch (parseErr) {
    return { errors: [`Invalid YAML: ${(parseErr as Error).message}`] };
  }

  if (typeof claim !== 'object' || claim === null || Array.isArray(claim)) {
    return { errors: ['File does not contain a valid YAML object'] };
  }

  const record = claim as Record<string, unknown>;
  if (!record.kind) {
    return { errors: ['Claim is missing the required "kind" field'] };
  }
  return { claim: record, kind: record.kind as string };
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
