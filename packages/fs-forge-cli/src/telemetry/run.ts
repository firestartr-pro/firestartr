import {
  detectChannel,
  ensureInstallationId,
  isCi,
  loadTelemetryState,
  saveTelemetryState,
  telemetryDecision,
  telemetryEndpoint,
  telemetryStatePath,
} from './state.js';
import { track, flagNames, hostArch, osType } from './track.js';

/** Commands that are never reported: help, version and telemetry itself. */
export const EXCLUDED_COMMANDS = new Set(['help', 'version', 'telemetry']);

export function shouldTrack(commandId: string | undefined): boolean {
  return Boolean(commandId) && !EXCLUDED_COMMANDS.has(commandId as string);
}

export const NOTICE = [
  'fs-forge sends anonymous usage data: command name, flag names, CLI/Node version,',
  'OS, architecture, whether it ran in CI, the result and the duration, tied to a random',
  'installation id. Never flag values, organizations, repositories, claims, paths or tokens.',
  'Details: TELEMETRY.md in the package.',
  'Disable: fs-forge telemetry disable | FS_FORGE_TELEMETRY=0 | DO_NOT_TRACK=1',
].join('\n');

export interface RunTelemetryOptions {
  commandId?: string;
  argv: readonly string[];
  success: boolean;
  startedAt: number;
  finishedAt: number;
  cliVersion: string;
  /** The CLI package root; decides the `release` or `dev` channel. */
  root?: string;
  knownFlags?: ReadonlySet<string>;
  env?: NodeJS.ProcessEnv;
  statePath?: string;
  trackImpl?: typeof track;
  stderr?: { isTTY?: boolean; write: (chunk: string) => unknown };
}

/**
 * Decision + send for one finished command. Returns the pending send so the
 * caller can flush it when the process is about to exit abruptly (a failed
 * command). On success the send is left unawaited: the event loop keeps it
 * alive and the command pays no extra latency.
 */
export function runTelemetry(
  options: RunTelemetryOptions,
): Promise<void> | undefined {
  if (!shouldTrack(options.commandId)) return undefined;

  const env = options.env ?? process.env;
  const statePath = options.statePath ?? telemetryStatePath(env);
  const state = loadTelemetryState(statePath);
  const endpoint = telemetryEndpoint(env);
  const channel = detectChannel(options.root);
  const decision = telemetryDecision(env, state, endpoint, channel);
  if (!decision.enabled) return undefined;

  const installationId = ensureInstallationId(state, statePath, env);
  if (!installationId) return undefined;

  const stderr = options.stderr ?? process.stderr;
  if (!state.notice_shown && !isCi(env) && stderr.isTTY) {
    stderr.write(`${NOTICE}\n`);
    const saved = saveTelemetryState(
      { ...state, notice_shown: true },
      statePath,
    );
    if (saved) state.notice_shown = true;
  }

  const commandId = options.commandId as string;
  return (options.trackImpl ?? track)(
    {
      command: commandId,
      flags: flagNames(options.argv, options.knownFlags),
      installationId,
      cliVersion: options.cliVersion,
      nodeVersion: process.versions.node,
      os: osType(),
      arch: hostArch(),
      kind: isCi(env) ? 'ci' : 'interactive',
      channel,
      success: options.success,
      startedAt: options.startedAt,
      finishedAt: options.finishedAt,
    },
    { endpoint },
  );
}
