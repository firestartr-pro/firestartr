import { basename, dirname, resolve } from 'path';

import { isYamlPath } from '../app/dotFirestartr.js';
import { loadDotFirestartrValidator } from '../schema/dotFirestartrSchemas.js';
import { formatAjvErrors } from './ajvValidation.js';

const PLATFORMS_DIR = 'platforms';

/**
 * A platform file has no `kind`: being a YAML file directly under `platforms/`,
 * as in an organization's `.firestartr` repository, is what identifies it.
 */
export function isPlatformFilePath(filePath: string): boolean {
  return (
    isYamlPath(filePath) &&
    basename(dirname(resolve(filePath))) === PLATFORMS_DIR
  );
}

/** Returns the schema error list; empty means the platform file is valid. */
export function validatePlatformDocument(
  document: Record<string, unknown>,
  schemasDir: string,
): string[] {
  const validate = loadDotFirestartrValidator('platforms', schemasDir);
  return validate(document) ? [] : formatAjvErrors(validate.errors);
}
