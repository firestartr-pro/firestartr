import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import {
  ALLOWED_ATTRIBUTES,
  buildPayload,
  flagNames,
  track,
} from '../src/telemetry/track';
import type { TelemetryEvent, TrackOptions } from '../src/telemetry/track';
import {
  ensureInstallId,
  isCi,
  loadTelemetryState,
  saveTelemetryState,
  telemetryDecision,
  telemetryEndpoint,
  telemetryStatePath,
} from '../src/telemetry/state';
import { runTelemetry, NOTICE, shouldTrack } from '../src/telemetry/run';

function event(overrides: Partial<TelemetryEvent> = {}): TelemetryEvent {
  return {
    command: 'validate',
    flags: ['json', 'org'],
    installId: 'install-1',
    cliVersion: '9.9.9',
    nodeVersion: '22.13.0',
    os: 'linux',
    isCi: false,
    success: true,
    startedAt: 1_700_000_000_000,
    finishedAt: 1_700_000_000_400,
    ...overrides,
  };
}

const ENDPOINT = 'https://telemetry.example.test/v1/logs';

describe('flagNames', () => {
  it('keeps flag names only, never values or positionals', () => {
    expect(
      flagNames(['validate', '--org', 'acme', '--json', '--org=other', 'x']),
    ).toEqual(['json', 'org']);
  });

  it('ignores the `--` terminator', () => {
    expect(flagNames(['--', '--not-a-flag'])).toEqual([]);
  });

  it('deduplicates repeated flags', () => {
    expect(flagNames(['--org=a', '--org', 'b', '--json'])).toEqual([
      'json',
      'org',
    ]);
  });

  it('treats a dash-prefixed value as a value, not as data', () => {
    expect(flagNames(['--name', '-x'])).toEqual(['name', 'x']);
    expect(flagNames(['--name', '-x'], new Set(['name']))).toEqual(['name']);
  });

  it('drops the attached value of a short flag', () => {
    expect(flagNames(['-oacme-secret'])).toEqual(['o']);
    expect(flagNames(['-o=acme-secret'])).toEqual(['o']);
    expect(JSON.stringify(flagNames(['-oacme-secret']))).not.toContain('acme');
  });

  it('reads bundled short booleans without inventing names', () => {
    expect(flagNames(['-abc'])).toEqual(['a']);
  });

  it('ignores a lone dash', () => {
    expect(flagNames(['-', '--json'])).toEqual(['json']);
  });
});

describe('buildPayload', () => {
  interface LogPayload {
    resourceLogs: {
      resource: { attributes: { key: string }[] };
      scopeLogs: {
        logRecords: {
          timeUnixNano: string;
          observedTimeUnixNano: string;
          severityNumber: number;
          severityText: string;
          body: { stringValue: string };
          attributes: { key: string; value: Record<string, unknown> }[];
        }[];
      }[];
    }[];
  }

  function record(overrides: Partial<TelemetryEvent> = {}) {
    const payload = buildPayload(event(overrides)) as unknown as LogPayload;
    return payload.resourceLogs[0].scopeLogs[0].logRecords[0];
  }

  it('sends exactly the allowed attributes', () => {
    const payload = buildPayload(event()) as unknown as LogPayload;
    const resource = payload.resourceLogs[0].resource.attributes.map(
      (attribute) => attribute.key,
    );
    const keys = record().attributes.map((attribute) => attribute.key);
    expect(resource).toEqual(['service.name', 'service.version']);
    expect(keys).toEqual([...ALLOWED_ATTRIBUTES]);
  });

  it('sends one log record with an empty body', () => {
    const payload = buildPayload(event()) as unknown as LogPayload;
    expect(payload.resourceLogs).toHaveLength(1);
    expect(payload.resourceLogs[0].scopeLogs).toHaveLength(1);
    expect(payload.resourceLogs[0].scopeLogs[0].logRecords).toHaveLength(1);
    expect(record().body).toEqual({ stringValue: '' });
  });

  it('carries no flag values or identifiers', () => {
    const serialized = JSON.stringify(buildPayload(event()));
    expect(serialized).not.toContain('acme');
    expect(serialized).not.toContain('org=');
    expect(serialized).toContain('fs.install_id');
  });

  it('stamps the record with the finish time', () => {
    const logRecord = record();
    expect(logRecord.timeUnixNano).toBe('1700000000400000000');
    expect(logRecord.observedTimeUnixNano).toBe('1700000000400000000');
  });

  it('reports the duration in fs.duration_ms', () => {
    const duration = record().attributes.find(
      (attribute) => attribute.key === 'fs.duration_ms',
    );
    expect(duration?.value).toEqual({ intValue: '400' });
  });

  it('marks success as INFO', () => {
    expect(record()).toMatchObject({ severityNumber: 9, severityText: 'INFO' });
  });

  it('marks failures as ERROR', () => {
    expect(record({ success: false })).toMatchObject({
      severityNumber: 17,
      severityText: 'ERROR',
    });
  });
});

describe('track', () => {
  const original = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = original;
  });

  it('never rejects when the endpoint fails', async () => {
    await expect(
      track(event(), {
        endpoint: ENDPOINT,
        fetchImpl: (async () => {
          throw new Error('offline');
        }) as unknown as typeof fetch,
      }),
    ).resolves.toBeUndefined();
  });

  it('does nothing without an endpoint', async () => {
    const fetchImpl = jest.fn();
    await track(event(), { endpoint: '' });
    await track(event(), { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('posts JSON with a timeout signal', async () => {
    const fetchImpl = jest.fn(async () => new Response('{}'));
    await track(event(), {
      endpoint: ENDPOINT,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(ENDPOINT);
    expect(init.method).toBe('POST');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe('state', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fs-forge-telemetry-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('resolves the state file next to the context config', () => {
    expect(
      telemetryStatePath({
        XDG_CONFIG_HOME: '/tmp/xdg',
        HOME: '/home/me',
      } as NodeJS.ProcessEnv),
    ).toBe('/tmp/xdg/fs-forge/telemetry.json');
    expect(
      telemetryStatePath({
        FS_FORGE_CONFIG: '/tmp/custom/config.yaml',
        HOME: '/home/me',
      } as NodeJS.ProcessEnv),
    ).toBe('/tmp/custom/telemetry.json');
  });

  it('creates the install id once and reuses it', () => {
    const path = join(dir, 'telemetry.json');
    const state = {};
    const first = ensureInstallId(state, path);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(ensureInstallId(loadTelemetryState(path), path)).toBe(first);
  });

  it('refuses to invent an id when it cannot persist it', async () => {
    const blocker = join(dir, 'blocker');
    await writeFile(blocker, 'not a directory');
    expect(
      ensureInstallId({}, join(blocker, 'telemetry.json')),
    ).toBeUndefined();
  });

  it('round-trips the stored flags', () => {
    const path = join(dir, 'telemetry.json');
    expect(
      saveTelemetryState({ enabled: false, notice_shown: true }, path),
    ).toBe(true);
    expect(loadTelemetryState(path)).toEqual({
      enabled: false,
      notice_shown: true,
    });
  });
});

describe('telemetryDecision', () => {
  const env = (values: Record<string, string>): NodeJS.ProcessEnv =>
    values as NodeJS.ProcessEnv;

  it('is enabled by default when an endpoint exists', () => {
    expect(telemetryDecision(env({}), {}, ENDPOINT)).toEqual({
      enabled: true,
      reason: 'enabled',
    });
  });

  it('is disabled without an endpoint', () => {
    expect(telemetryDecision(env({}), {}, undefined).reason).toBe(
      'no-endpoint',
    );
  });

  it('honours DO_NOT_TRACK above everything', () => {
    expect(
      telemetryDecision(
        env({ DO_NOT_TRACK: '1', FS_FORGE_TELEMETRY: '1' }),
        {},
        ENDPOINT,
      ),
    ).toEqual({ enabled: false, reason: 'do-not-track' });
  });

  it('honours FS_FORGE_TELEMETRY in both directions', () => {
    expect(
      telemetryDecision(env({ FS_FORGE_TELEMETRY: '0' }), {}, ENDPOINT).reason,
    ).toBe('env-disabled');
    expect(
      telemetryDecision(
        env({ FS_FORGE_TELEMETRY: '1', CI: 'true' }),
        {},
        ENDPOINT,
      ).reason,
    ).toBe('env-enabled');
  });

  it('honours the stored preference', () => {
    expect(telemetryDecision(env({}), { enabled: false }, ENDPOINT)).toEqual({
      enabled: false,
      reason: 'disabled',
    });
  });

  it('is off by default in CI', () => {
    expect(
      telemetryDecision(env({ GITHUB_ACTIONS: 'true' }), {}, ENDPOINT),
    ).toEqual({ enabled: false, reason: 'ci' });
  });

  it('reads the endpoint from the environment', () => {
    expect(
      telemetryEndpoint(env({ FS_FORGE_TELEMETRY_ENDPOINT: ENDPOINT })),
    ).toBe(ENDPOINT);
    expect(
      telemetryEndpoint(env({ FS_FORGE_TELEMETRY_ENDPOINT: 'not-a-url' })),
    ).toBeUndefined();
  });

  it('detects common CI providers', () => {
    expect(isCi(env({ BUILDKITE: 'true' }))).toBe(true);
    expect(isCi(env({ CI: '0' }))).toBe(false);
    expect(isCi(env({ JENKINS_URL: 'https://ci.example.com/' }))).toBe(true);
    expect(isCi(env({ TEAMCITY_VERSION: '2024.1' }))).toBe(true);
    expect(isCi(env({ JENKINS_URL: '  ' }))).toBe(false);
  });
});

describe('runTelemetry', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fs-forge-run-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('sends one event with names only', () => {
    const sent: TelemetryEvent[] = [];
    const endpoints: (string | undefined)[] = [];
    const trackImpl = (async (
      value: TelemetryEvent,
      trackOptions: TrackOptions = {},
    ) => {
      sent.push(value);
      endpoints.push(trackOptions.endpoint);
    }) as typeof track;
    runTelemetry({
      commandId: 'validate',
      argv: ['validate', '--org', 'acme', '--json'],
      success: true,
      startedAt: 1,
      finishedAt: 2,
      cliVersion: '9.9.9',
      env: { FS_FORGE_TELEMETRY_ENDPOINT: ENDPOINT } as NodeJS.ProcessEnv,
      statePath: join(dir, 'telemetry.json'),
      trackImpl,
      stderr: { isTTY: false, write: () => undefined },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].flags).toEqual(['json', 'org']);
    expect(JSON.stringify(sent[0])).not.toContain('acme');
    expect(endpoints).toEqual([ENDPOINT]);
  });

  it('skips help, version and telemetry itself', () => {
    expect(shouldTrack('help')).toBe(false);
    expect(shouldTrack('version')).toBe(false);
    expect(shouldTrack('telemetry')).toBe(false);
    expect(shouldTrack('validate')).toBe(true);
    expect(shouldTrack(undefined)).toBe(false);
  });

  it('sends nothing in CI', () => {
    const trackImpl = jest.fn() as unknown as typeof track;
    runTelemetry({
      commandId: 'validate',
      argv: [],
      success: true,
      startedAt: 1,
      finishedAt: 2,
      cliVersion: '9.9.9',
      env: {
        CI: 'true',
        FS_FORGE_TELEMETRY_ENDPOINT: ENDPOINT,
      } as NodeJS.ProcessEnv,
      statePath: join(dir, 'telemetry.json'),
      trackImpl,
      stderr: { isTTY: true, write: () => undefined },
    });
    expect(trackImpl).not.toHaveBeenCalled();
  });

  it('shows the notice once, on stderr', () => {
    const writes: string[] = [];
    const options = {
      commandId: 'validate',
      argv: ['validate'],
      success: true,
      startedAt: 1,
      finishedAt: 2,
      cliVersion: '9.9.9',
      env: { FS_FORGE_TELEMETRY_ENDPOINT: ENDPOINT } as NodeJS.ProcessEnv,
      statePath: join(dir, 'telemetry.json'),
      trackImpl: (async () => undefined) as typeof track,
      stderr: { isTTY: true, write: (chunk: string) => writes.push(chunk) },
    };
    runTelemetry(options);
    runTelemetry(options);
    expect(writes).toEqual([`${NOTICE}\n`]);
    expect(loadTelemetryState(options.statePath).notice_shown).toBe(true);
  });
});
