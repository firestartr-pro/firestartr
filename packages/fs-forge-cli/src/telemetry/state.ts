import { randomUUID } from 'crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

import { contextConfigPath } from '../context/config.js';

/** Persisted telemetry state, next to the context config file. */
export interface TelemetryState {
  install_id?: string;
  enabled?: boolean;
  notice_shown?: boolean;
}

/** `$XDG_CONFIG_HOME/fs-forge/telemetry.json` (or next to `$FS_FORGE_CONFIG`). */
export function telemetryStatePath(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return join(dirname(contextConfigPath(env)), 'telemetry.json');
}

/** Undefined when the file is missing or malformed: defaults apply. */
export function loadTelemetryState(
  path: string = telemetryStatePath(),
): TelemetryState {
  let content: string;
  try {
    content = readFileSync(path, 'utf8');
  } catch {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(content);
    if (typeof parsed !== 'object' || parsed === null) return {};
    const record = parsed as Record<string, unknown>;
    return {
      install_id:
        typeof record.install_id === 'string' ? record.install_id : undefined,
      enabled: typeof record.enabled === 'boolean' ? record.enabled : undefined,
      notice_shown:
        typeof record.notice_shown === 'boolean'
          ? record.notice_shown
          : undefined,
    };
  } catch {
    return {};
  }
}

/** Atomic write. False when the directory is not writable (containers, CI). */
export function saveTelemetryState(
  state: TelemetryState,
  path: string = telemetryStatePath(),
): boolean {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    renameSync(temporary, path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The install UUID, created on first use. Undefined when it cannot be
 * persisted: an ID that changes on every run would corrupt the counts.
 */
export function ensureInstallId(
  state: TelemetryState,
  path: string = telemetryStatePath(),
): string | undefined {
  if (state.install_id) return state.install_id;
  const installId = randomUUID();
  if (!saveTelemetryState({ ...state, install_id: installId }, path)) {
    return undefined;
  }
  state.install_id = installId;
  return installId;
}

export const CI_VARIABLES = [
  'CI',
  'GITHUB_ACTIONS',
  'GITLAB_CI',
  'JENKINS_URL',
  'BUILDKITE',
  'CIRCLECI',
  'TF_BUILD',
  'TEAMCITY_VERSION',
] as const;

function truthy(value: string | undefined): boolean {
  if (!value) return false;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

/** Explicit enable/disable from the environment, when present. */
function explicitToggle(value: string | undefined): boolean | undefined {
  if (!value) return undefined;
  const normalized = value.trim().toLowerCase();
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  return undefined;
}

/** Set to a URL or a version, never to a boolean. */
const PRESENCE_CI_VARIABLES: readonly string[] = [
  'JENKINS_URL',
  'TEAMCITY_VERSION',
];

export function isCi(env: NodeJS.ProcessEnv = process.env): boolean {
  return CI_VARIABLES.some((name) =>
    PRESENCE_CI_VARIABLES.includes(name)
      ? !!env[name]?.trim()
      : truthy(env[name]),
  );
}

export type TelemetryReason =
  | 'enabled'
  | 'do-not-track'
  | 'env-disabled'
  | 'env-enabled'
  | 'disabled'
  | 'ci'
  | 'no-endpoint';

/**
 * Precedence: `DO_NOT_TRACK` > `FS_FORGE_TELEMETRY` > stored preference >
 * CI default (off) > enabled. A missing endpoint disables telemetry: the
 * compiled default is empty until the endpoint exists.
 */
export function telemetryDecision(
  env: NodeJS.ProcessEnv = process.env,
  state: TelemetryState = {},
  endpoint: string | undefined = telemetryEndpoint(env),
): { enabled: boolean; reason: TelemetryReason } {
  if (truthy(env.DO_NOT_TRACK))
    return { enabled: false, reason: 'do-not-track' };
  const explicit = explicitToggle(env.FS_FORGE_TELEMETRY);
  if (explicit === false) return { enabled: false, reason: 'env-disabled' };
  if (explicit === true) {
    return endpoint
      ? { enabled: true, reason: 'env-enabled' }
      : { enabled: false, reason: 'no-endpoint' };
  }
  if (state.enabled === false) return { enabled: false, reason: 'disabled' };
  if (isCi(env)) return { enabled: false, reason: 'ci' };
  if (!endpoint) return { enabled: false, reason: 'no-endpoint' };
  return { enabled: true, reason: 'enabled' };
}

/**
 * Endpoint compiled into the release. Empty until the telemetry endpoint is
 * deployed; `FS_FORGE_TELEMETRY_ENDPOINT` overrides it (tests, pre).
 */
export const DEFAULT_TELEMETRY_ENDPOINT = '';

export function telemetryEndpoint(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const value = env.FS_FORGE_TELEMETRY_ENDPOINT?.trim();
  if (value) return value.startsWith('http') ? value : undefined;
  return DEFAULT_TELEMETRY_ENDPOINT || undefined;
}
