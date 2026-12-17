import Ajv2020 from 'ajv/dist/2020.js';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { homedir } from 'os';
import { dirname, join } from 'path';

import { createFeatureSource } from './featureSource.js';
import { isRecord } from './isRecord.js';

import type { ValidationResult } from './ajvValidation.js';
import type { FeatureSource } from './featureSource.js';

function validateFeatureName(name: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
    throw new Error(`Invalid Feature name: ${name}`);
  }
}

function cachePath(name: string, version: string): string {
  validateFeatureName(name);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(version)) {
    throw new Error(`Invalid Feature version: ${version}`);
  }
  const cacheDir =
    process.env.FS_FORGE_FEATURE_CACHE_DIR ??
    join(homedir(), '.cache', 'fs-forge', 'features');
  return join(cacheDir, `${name}@${version}.json`);
}

async function readCachedSchema(
  path: string,
  name: string,
  version: string,
): Promise<Record<string, unknown> | undefined> {
  let content: string;
  try {
    content = await readFile(path, 'utf8');
  } catch (error) {
    if (isRecord(error) && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }
    throw new Error(
      `Unable to read cached schema for Feature ${name}@${version}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  try {
    const cached: unknown = JSON.parse(content);
    if (isRecord(cached)) return cached;
  } catch {
    // Invalid cache entries are replaced from the Feature source below.
  }
  return undefined;
}

async function currentVersion(
  featureSource: FeatureSource,
  name: string,
): Promise<string> {
  const feature = (await featureSource.readFeatureIndex()).features.find(
    (candidate) => candidate.name === name,
  );
  if (!feature) throw new Error(`Unknown Feature: ${name}`);
  return feature.version;
}

/** A published version, with the `[major, minor, patch]` its name encodes. */
interface PublishedVersion {
  version: string;
  tuple: number[];
}

const EXACT_RELEASE_TAG = /^v(\d+\.\d+\.\d+)$/;
const MAJOR_RELEASE_TAG = /^v(\d+)$/;

function versionTuple(version: string): number[] | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return match ? match.slice(1).map(Number) : undefined;
}

async function publishedVersions(
  featureSource: FeatureSource,
  name: string,
): Promise<PublishedVersion[]> {
  const versions = await featureSource.readFeatureVersions(name);
  return versions.flatMap(({ version }) => {
    const tuple = versionTuple(version);
    return tuple ? [{ version, tuple }] : [];
  });
}

function compareVersions(left: number[], right: number[]): number {
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

function unpublishableRef(name: string, ref: string): Error {
  return new Error(
    `Feature ${name}: ref ${ref} has no published schema. Only a release tag names a published version (${name}-v<version> or ${name}-v<major>); pin --version <version> or version: <version> instead.`,
  );
}

/**
 * The version a git ref pins. Published schemas exist per released version
 * only, so a ref must be a tag of this Feature: `<name>-v1.2.3` names that
 * version and `<name>-v1` the highest published version of major 1. A branch,
 * a sha or any other tag names no published schema and is refused instead of
 * falling back to the index's current version.
 */
async function refVersion(
  featureSource: FeatureSource,
  name: string,
  ref: string,
): Promise<string> {
  const prefix = `${name}-`;
  const suffix = ref.startsWith(prefix) ? ref.slice(prefix.length) : undefined;
  const exact =
    suffix === undefined ? undefined : EXACT_RELEASE_TAG.exec(suffix)?.[1];
  const major =
    suffix === undefined ? undefined : MAJOR_RELEASE_TAG.exec(suffix)?.[1];
  const versions = await publishedVersions(featureSource, name);
  if (
    exact !== undefined &&
    versions.some(({ version }) => version === exact)
  ) {
    return exact;
  }
  if (major !== undefined) {
    const highest = versions
      .filter(({ tuple }) => tuple[0] === Number(major))
      .sort((left, right) => compareVersions(left.tuple, right.tuple))
      .at(-1);
    if (highest) return highest.version;
  }
  throw unpublishableRef(name, ref);
}

export interface FeaturePin {
  /** The pinned Feature version. */
  version?: string;
  /** A git ref pinned instead: a release tag of this Feature. */
  ref?: string;
}

export interface FeatureSchemaOptions extends FeaturePin {
  refresh?: boolean;
}

/**
 * Resolves a Feature's args schema for the pinned version or release-tag ref,
 * or for the version the Feature index marks current when none is pinned. The
 * `<name>@<version>` cache entry is used until `refresh` asks the Feature
 * source again.
 */
export async function resolveFeatureSchema(
  source: string,
  name: string,
  options: FeatureSchemaOptions = {},
): Promise<Record<string, unknown>> {
  const featureSource = createFeatureSource(source);
  validateFeatureName(name);
  const version =
    options.version ??
    (options.ref === undefined
      ? await currentVersion(featureSource, name)
      : await refVersion(featureSource, name, options.ref));
  const path = cachePath(name, version);
  if (!options.refresh) {
    const cached = await readCachedSchema(path, name, version);
    if (cached) return cached;
  }

  const schema = await featureSource.readFeatureSchema(name, version);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(schema, null, 2)}\n`, 'utf8');
  return schema;
}

export function validateFeatureArgs(
  schema: Record<string, unknown>,
  args: Record<string, unknown>,
): ValidationResult {
  // Feature schemas come from an external, uncontrolled source and may
  // declare a "$schema" draft (e.g. draft-07) that Ajv2020 has no
  // meta-schema registered for, which makes ajv.compile() throw instead of
  // returning validation errors. These schemas only use basic keywords
  // (type/properties/const/...) that are meta-schema-agnostic, so drop the
  // declared draft and let Ajv2020 validate structurally.
  const { $schema: _ignoredSchemaDraft, ...schemaWithoutDraft } = schema;
  const validate = new Ajv2020({ allErrors: true, strict: false }).compile(
    schemaWithoutDraft,
  );
  if (validate(args)) return { valid: true, errors: [] };
  return {
    valid: false,
    errors: (validate.errors ?? []).map((error) =>
      `${error.instancePath} ${error.message}`.trim(),
    ),
  };
}
