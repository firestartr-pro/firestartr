import { telemetryEndpoint } from './state.js';

/** Attributes the collector keeps. Anything else is dropped in transit too. */
export const ALLOWED_ATTRIBUTES = [
  'fs.installation_id',
  'fs.command',
  'fs.flags',
  'fs.cli_version',
  'fs.node_version',
  'os.type',
  'host.arch',
  'fs.kind',
  'fs.channel',
  'fs.result',
  'fs.duration_ms',
] as const;

export interface TelemetryEvent {
  command: string;
  flags: string[];
  installationId: string;
  cliVersion: string;
  nodeVersion: string;
  /** OpenTelemetry `os.type`: linux, darwin, windows. */
  os: string;
  /** OpenTelemetry `host.arch`: amd64, arm64... */
  arch: string;
  kind: 'interactive' | 'ci';
  channel: 'release' | 'dev';
  success: boolean;
  /** Milliseconds since the Unix epoch, from the prerun hook. */
  startedAt: number;
  finishedAt: number;
}

export interface TrackOptions {
  endpoint?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export const DEFAULT_TIMEOUT_MS = 1000;

/**
 * Flag *names* from argv. Values never leave the machine: anything that does
 * not start with `-` is a value or a positional argument and is ignored.
 *
 * oclif accepts `-ovalue` and `-o=value` for short flags, and `-abc` as
 * bundled booleans, so only the first character after a single dash can be a
 * name. The remainder may be a value and is dropped.
 *
 * With `known` (the flags the command declares: names, chars, aliases) any
 * other token is discarded, so a value that merely looks like a flag
 * (`--name -x`) never leaves the machine.
 */
export function flagNames(
  argv: readonly string[],
  known?: ReadonlySet<string>,
): string[] {
  const names = new Set<string>();
  for (const argument of argv) {
    if (argument === '--') break;
    if (argument.startsWith('--')) {
      const name = argument.slice(2).split('=')[0];
      if (name) names.add(name);
      continue;
    }
    if (!argument.startsWith('-')) continue;
    const name = argument.slice(1, 2);
    if (name && name !== '=') names.add(name);
  }
  return [...names].filter((name) => !known || known.has(name)).sort();
}

/** Node's `process.platform` as OpenTelemetry `os.type`. */
export function osType(platform: string = process.platform): string {
  return platform === 'win32' ? 'windows' : platform;
}

/** Node's `process.arch` as OpenTelemetry `host.arch`. */
export function hostArch(arch: string = process.arch): string {
  const names: Record<string, string> = { x64: 'amd64', ia32: 'x86' };
  return names[arch] ?? arch;
}

function stringAttribute(key: string, value: string) {
  return { key, value: { stringValue: value } };
}

function nanos(milliseconds: number): string {
  return `${BigInt(milliseconds) * 1_000_000n}`;
}

/** OTLP/HTTP JSON payload for one CLI run: a single log record. */
export function buildPayload(event: TelemetryEvent): Record<string, unknown> {
  const finished = nanos(event.finishedAt);
  return {
    resourceLogs: [
      {
        resource: {
          attributes: [
            stringAttribute('service.name', 'fs-forge-cli'),
            stringAttribute('service.version', event.cliVersion),
          ],
        },
        scopeLogs: [
          {
            scope: { name: 'fs-forge-telemetry', version: '1' },
            logRecords: [
              {
                timeUnixNano: finished,
                observedTimeUnixNano: finished,
                severityNumber: event.success ? 9 : 17,
                severityText: event.success ? 'INFO' : 'ERROR',
                // Empty on purpose: the body is free text and carries no data.
                body: { stringValue: '' },
                attributes: [
                  stringAttribute('fs.installation_id', event.installationId),
                  stringAttribute('fs.command', event.command),
                  {
                    key: 'fs.flags',
                    value: {
                      arrayValue: {
                        values: event.flags.map((flag) => ({
                          stringValue: flag,
                        })),
                      },
                    },
                  },
                  stringAttribute('fs.cli_version', event.cliVersion),
                  stringAttribute('fs.node_version', event.nodeVersion),
                  stringAttribute('os.type', event.os),
                  stringAttribute('host.arch', event.arch),
                  stringAttribute('fs.kind', event.kind),
                  stringAttribute('fs.channel', event.channel),
                  stringAttribute(
                    'fs.result',
                    event.success ? 'success' : 'failure',
                  ),
                  {
                    key: 'fs.duration_ms',
                    value: {
                      intValue: `${Math.max(
                        0,
                        Math.round(event.finishedAt - event.startedAt),
                      )}`,
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

/**
 * Fire-and-forget. Never throws and never rejects: telemetry must not change
 * the outcome or the output of the command.
 */
export async function track(
  event: TelemetryEvent,
  options: TrackOptions = {},
): Promise<void> {
  const endpoint = options.endpoint ?? telemetryEndpoint();
  if (!endpoint) return;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  try {
    await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        // The WAF cannot read the OTLP body: it limits by this header, and the
        // collector stamps `fs.installation_id` from it.
        'x-fs-installation-id': event.installationId,
      },
      body: JSON.stringify(buildPayload(event)),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch {
    // Offline, slow, rejected, DNS failure: all the same. Stay silent.
  }
}
