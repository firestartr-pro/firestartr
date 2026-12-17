import * as fs from 'fs';
import * as path from 'path';
import common from 'catalog_common';
import { getPath } from '../config';
import { MAX_LABEL_VALUE_LENGTH } from '../utils/kubernetesId';

export const RENDERER_CONFIG_FILE = 'renderer-config.yaml';

export interface IRendererConfig {
  kubernetes?: {
    namespace: string;
  };
}

const DNS_1123_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const KNOWN_TOP_LEVEL_KEYS = ['kubernetes'];
const KNOWN_KUBERNETES_KEYS = ['namespace'];

const CACHE = new Map<string, IRendererConfig>();

export function resetRendererConfig() {
  CACHE.clear();
}

/**
 * Reads `renderer-config.yaml` from the `claimsDefaults` path. The read is
 * lazy and memoized per path: importers, tools and tests set the path
 * themselves and call `render()` directly, so nothing is wired at startup.
 *
 * An unset `claimsDefaults` path or a missing file means "no configuration"
 * (the feature is off): direct callers such as `renderFromImports()` may
 * render without defaults. An invalid file throws an error naming the file
 * and the reason.
 */
export function getRendererConfig(): IRendererConfig {
  let dir: string;
  try {
    dir = getPath('claimsDefaults');
  } catch {
    return {};
  }

  const file = path.join(dir, RENDERER_CONFIG_FILE);

  const cached = CACHE.get(file);
  if (cached) return cached;

  const config = fs.existsSync(file) ? parseRendererConfig(file) : {};

  CACHE.set(file, config);

  return config;
}

export function getKubernetesNamespace(): string | undefined {
  return getRendererConfig().kubernetes?.namespace;
}

function fail(file: string, reason: string): never {
  throw new Error(`Invalid renderer config ${file}: ${reason}`);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
  file: string,
  object: Record<string, unknown>,
  allowed: string[],
  prefix: string,
) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      fail(
        file,
        `unknown key '${prefix}${key}' (allowed: ${allowed.join(', ')})`,
      );
    }
  }
}

function parseRendererConfig(file: string): IRendererConfig {
  let data: unknown;

  try {
    data = common.io.fromYaml(fs.readFileSync(file, 'utf-8'));
  } catch (error) {
    return fail(file, `cannot be parsed as YAML (${error})`);
  }

  // An empty file is a valid, empty config
  if (data === null || data === undefined) return {};

  if (!isPlainObject(data)) return fail(file, 'the root must be a mapping');

  rejectUnknownKeys(file, data, KNOWN_TOP_LEVEL_KEYS, '');

  if (data.kubernetes === undefined) return {};

  const kubernetes = data.kubernetes;

  if (!isPlainObject(kubernetes))
    return fail(file, "'kubernetes' must be a mapping");

  rejectUnknownKeys(file, kubernetes, KNOWN_KUBERNETES_KEYS, 'kubernetes.');

  const namespace = kubernetes.namespace;

  if (typeof namespace !== 'string')
    return fail(
      file,
      "'kubernetes.namespace' is required and must be a string",
    );

  if (
    namespace.length > MAX_LABEL_VALUE_LENGTH ||
    !DNS_1123_LABEL.test(namespace)
  ) {
    return fail(
      file,
      `'kubernetes.namespace' value '${namespace}' is not a valid namespace: it must be a DNS-1123 label (${DNS_1123_LABEL}, at most ${MAX_LABEL_VALUE_LENGTH} characters)`,
    );
  }

  return { kubernetes: { namespace } };
}
