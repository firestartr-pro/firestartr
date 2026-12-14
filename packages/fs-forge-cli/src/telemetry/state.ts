import { randomUUID } from 'crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { dirname, join, sep } from 'path';

/** Persisted telemetry state. */
export interface TelemetryState {
  installation_id?: string;
  enabled?: boolean;
  notice_shown?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The edge (WAF) only accepts UUID-shaped installation ids. */
export function isUuid(value: string | undefined): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** `${XDG_CONFIG_HOME:-$HOME/.config}/firestartr/telemetry.json`. */
export function telemetryStatePath(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const configHome =
    env.XDG_CONFIG_HOME || join(env.HOME || homedir(), '.config');
  return join(configHome, 'firestartr', 'telemetry.json');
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
      installation_id: isUuid(record.installation_id as string | undefined)
        ? (record.installation_id as string)
        : undefined,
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
    writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    renameSync(temporary, path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The installation UUID. `FS_FORGE_INSTALLATION_ID` (a pipeline secret) pins a
 * stable id so CI does not create one profile per runner; it is never stored.
 * Otherwise it is created on first use. Undefined when it cannot be
 * persisted: an ID that changes on every run would corrupt the counts.
 */
export function ensureInstallationId(
  state: TelemetryState,
  path: string = telemetryStatePath(),
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const pinned = env.FS_FORGE_INSTALLATION_ID?.trim();
  if (isUuid(pinned)) return pinned;
  if (state.installation_id) return state.installation_id;
  const installationId = randomUUID();
  if (
    !saveTelemetryState({ ...state, installation_id: installationId }, path)
  ) {
    return undefined;
  }
  state.installation_id = installationId;
  return installationId;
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
  | 'dev-build'
  | 'no-endpoint';

/** `dev` for anything not installed from npm: sources, `npm link`, branches. */
export type Channel = 'release' | 'dev';

export function detectChannel(root: string | undefined): Channel {
  return root && root.split(sep).includes('node_modules') ? 'release' : 'dev';
}

/**
 * Precedence: `DO_NOT_TRACK` > `FS_FORGE_TELEMETRY` > stored preference >
 * CI default (off) > dev builds (off) > enabled. `FS_FORGE_TELEMETRY=1`
 * forces sending from CI and dev builds. A missing endpoint disables
 * telemetry.
 */
export function telemetryDecision(
  env: NodeJS.ProcessEnv = process.env,
  state: TelemetryState = {},
  endpoint: string | undefined = telemetryEndpoint(env),
  channel: Channel = 'release',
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
  if (channel === 'dev') return { enabled: false, reason: 'dev-build' };
  if (!endpoint) return { enabled: false, reason: 'no-endpoint' };
  return { enabled: true, reason: 'enabled' };
}

/**
 * Endpoint compiled into the release; `FS_FORGE_TELEMETRY_ENDPOINT` overrides
 * it (tests, pre). The path must be exactly `/v1/logs`: the ingress exposes
 * nothing else.
 */
export const DEFAULT_TELEMETRY_ENDPOINT =
  'https://telemetry.firestartr.dev/v1/logs';

/**
 * Where events go. `FS_FORGE_TELEMETRY_ENDPOINT` overrides everything (tests,
 * pre). A user-provided OTLP endpoint (`custom` mode) replaces the compiled
 * one: nothing is sent to Firestartr then.
 */
export function telemetryEndpoint(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const override = env.FS_FORGE_TELEMETRY_ENDPOINT?.trim();
  if (override) return override.startsWith('http') ? override : undefined;
  const custom = customEndpoint(env);
  if (custom) return custom;
  // A configured but unusable custom endpoint must never fall back to the
  // public collector: custom mode sends nothing to Firestartr.
  if (hasCustomEndpointConfigured(env)) return undefined;
  return DEFAULT_TELEMETRY_ENDPOINT || undefined;
}

/** Any nonempty value counts, whatever its scheme (`collector:4318`, `grpc://`). */
function hasCustomEndpointConfigured(env: NodeJS.ProcessEnv): boolean {
  return [
    env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT,
    env.OTEL_EXPORTER_OTLP_ENDPOINT,
  ].some((v) => Boolean(v?.trim()));
}

/**
 * `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` is used as is; the generic
 * `OTEL_EXPORTER_OTLP_ENDPOINT` is a base URL and gets `/v1/logs`.
 */
export function customEndpoint(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const logs = env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT?.trim();
  if (logs?.startsWith('http')) return logs;
  const base = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (base?.startsWith('http')) return appendLogsPath(base);
  return undefined;
}

/** Appends `/v1/logs` to the URL path, preserving any query string. */
function appendLogsPath(base: string): string | undefined {
  try {
    const url = new URL(base);
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/v1/logs`;
    url.hash = '';
    return url.toString();
  } catch {
    return undefined;
  }
}
