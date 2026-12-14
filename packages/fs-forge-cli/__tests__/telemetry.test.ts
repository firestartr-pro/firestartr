import { mkdtemp, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import {
  ALLOWED_ATTRIBUTES,
  DEFAULT_TIMEOUT_MS,
  buildPayload,
  flagNames,
  hostArch,
  osType,
  track,
} from '../src/telemetry/track';
import type { TelemetryEvent, TrackOptions } from '../src/telemetry/track';
import {
  customEndpoint,
  detectChannel,
  ensureInstallationId,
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
    installationId: '0b1f7a52-6c3e-4a54-9d3a-2f4d9f0c1a11',
    cliVersion: '9.9.9',
    nodeVersion: '22.13.0',
    os: 'linux',
    arch: 'amd64',
    kind: 'interactive',
    channel: 'release',
    success: true,
    startedAt: 1_700_000_000_000,
    finishedAt: 1_700_000_000_400,
    ...overrides,
  };
}

const ENDPOINT = 'https://telemetry.example.test/v1/logs';
const RELEASE_ROOT = '/usr/lib/node_modules/@firestartr/fs-forge-cli';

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
    expect(serialized).toContain('fs.installation_id');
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

  it('reports kind, channel, result and platform', () => {
    const values = Object.fromEntries(
      record({ kind: 'ci', channel: 'dev', success: false }).attributes.map(
        (attribute) => [attribute.key, attribute.value],
      ),
    );
    expect(values['fs.kind']).toEqual({ stringValue: 'ci' });
    expect(values['fs.channel']).toEqual({ stringValue: 'dev' });
    expect(values['fs.result']).toEqual({ stringValue: 'failure' });
    expect(values['os.type']).toEqual({ stringValue: 'linux' });
    expect(values['host.arch']).toEqual({ stringValue: 'amd64' });
  });

  it('maps node platform and arch to OpenTelemetry names', () => {
    expect(osType('win32')).toBe('windows');
    expect(osType('darwin')).toBe('darwin');
    expect(hostArch('x64')).toBe('amd64');
    expect(hostArch('arm64')).toBe('arm64');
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
    await track(event(), {
      endpoint: '',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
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
    expect(init.headers).toEqual({
      'content-type': 'application/json',
      'x-fs-installation-id': event().installationId,
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('allows a fresh connection from a slow network before timing out', async () => {
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    try {
      await track(event(), {
        endpoint: ENDPOINT,
        fetchImpl: jest.fn(async () => new Response('{}')) as unknown as typeof fetch,
      });
      expect(timeout).toHaveBeenCalledWith(DEFAULT_TIMEOUT_MS);
      expect(DEFAULT_TIMEOUT_MS).toBeGreaterThanOrEqual(1000);
    } finally {
      timeout.mockRestore();
    }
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

  it('resolves the state file under the firestartr config dir', () => {
    expect(
      telemetryStatePath({
        XDG_CONFIG_HOME: '/tmp/xdg',
        HOME: '/home/me',
      } as NodeJS.ProcessEnv),
    ).toBe('/tmp/xdg/firestartr/telemetry.json');
    expect(telemetryStatePath({ HOME: '/home/me' } as NodeJS.ProcessEnv)).toBe(
      '/home/me/.config/firestartr/telemetry.json',
    );
  });

  it('creates the installation id once and reuses it', () => {
    const path = join(dir, 'telemetry.json');
    const state = {};
    const first = ensureInstallationId(state, path, {});
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(ensureInstallationId(loadTelemetryState(path), path, {})).toBe(
      first,
    );
  });

  it('writes the state file readable only by its owner', async () => {
    const path = join(dir, 'telemetry.json');
    ensureInstallationId({}, path, {});
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  it('pins the id from FS_FORGE_INSTALLATION_ID without storing it', () => {
    const path = join(dir, 'telemetry.json');
    const pinned = '11111111-2222-4333-8444-555555555555';
    const env = { FS_FORGE_INSTALLATION_ID: pinned } as NodeJS.ProcessEnv;
    expect(ensureInstallationId({}, path, env)).toBe(pinned);
    expect(loadTelemetryState(path)).toEqual({});
  });

  it('ignores a pinned id that is not a UUID', () => {
    const path = join(dir, 'telemetry.json');
    const env = { FS_FORGE_INSTALLATION_ID: 'nope' } as NodeJS.ProcessEnv;
    expect(ensureInstallationId({}, path, env)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('discards a stored id that is not a UUID', async () => {
    const path = join(dir, 'telemetry.json');
    await writeFile(path, JSON.stringify({ installation_id: 'abc' }));
    expect(loadTelemetryState(path).installation_id).toBeUndefined();
  });

  it('refuses to invent an id when it cannot persist it', async () => {
    const blocker = join(dir, 'blocker');
    await writeFile(blocker, 'not a directory');
    expect(
      ensureInstallationId({}, join(blocker, 'telemetry.json'), {}),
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
    expect(telemetryDecision(env({}), {}, '').reason).toBe('no-endpoint');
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

  it('is off by default in dev builds and forced by FS_FORGE_TELEMETRY=1', () => {
    expect(telemetryDecision(env({}), {}, ENDPOINT, 'dev')).toEqual({
      enabled: false,
      reason: 'dev-build',
    });
    expect(
      telemetryDecision(env({ FS_FORGE_TELEMETRY: '1' }), {}, ENDPOINT, 'dev')
        .enabled,
    ).toBe(true);
  });

  it('tells release installs from dev trees', () => {
    expect(
      detectChannel('/usr/lib/node_modules/@firestartr/fs-forge-cli'),
    ).toBe('release');
    expect(
      detectChannel('/home/me/repos/firestartr/packages/fs-forge-cli'),
    ).toBe('dev');
    expect(detectChannel(undefined)).toBe('dev');
  });

  it('never falls back to the public endpoint on an invalid custom one', () => {
    expect(
      telemetryEndpoint(env({ OTEL_EXPORTER_OTLP_ENDPOINT: 'https://' })),
    ).toBeUndefined();
    for (const value of ['collector:4318', 'grpc://collector:4317']) {
      expect(
        telemetryEndpoint(env({ OTEL_EXPORTER_OTLP_ENDPOINT: value })),
      ).toBeUndefined();
      expect(
        telemetryEndpoint(env({ OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: value })),
      ).toBeUndefined();
    }
    expect(
      telemetryEndpoint(env({ OTEL_EXPORTER_OTLP_ENDPOINT: '  ' })),
    ).toBe('https://telemetry.firestartr.dev/v1/logs');
  });

  it('supports a custom OTLP endpoint', () => {
    expect(
      customEndpoint(
        env({ OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.me/base/?token=abc' }),
      ),
    ).toBe('https://otel.me/base/v1/logs?token=abc');
    expect(
      customEndpoint(
        env({ OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.me:4318/' }),
      ),
    ).toBe('https://otel.me:4318/v1/logs');
    expect(
      customEndpoint(
        env({
          OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.me',
          OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'https://logs.me/x',
        }),
      ),
    ).toBe('https://logs.me/x');
    expect(
      telemetryEndpoint(
        env({ OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.me' }),
      ),
    ).toBe('https://otel.me/v1/logs');
    expect(
      customEndpoint(env({ OTEL_EXPORTER_OTLP_ENDPOINT: 'otel' })),
    ).toBeUndefined();
  });

  it('compiles in the logs endpoint of the collector', () => {
    expect(telemetryEndpoint(env({}))).toBe(
      'https://telemetry.firestartr.dev/v1/logs',
    );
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
      root: RELEASE_ROOT,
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

  it('sends nothing from a dev build unless forced', () => {
    const trackImpl = jest.fn() as unknown as typeof track;
    const base = {
      commandId: 'validate',
      argv: [],
      success: true,
      startedAt: 1,
      finishedAt: 2,
      cliVersion: '9.9.9',
      root: '/home/me/repos/firestartr/packages/fs-forge-cli',
      statePath: join(dir, 'telemetry.json'),
      trackImpl,
      stderr: { isTTY: false, write: () => undefined },
    };
    runTelemetry({
      ...base,
      env: { FS_FORGE_TELEMETRY_ENDPOINT: ENDPOINT } as NodeJS.ProcessEnv,
    });
    expect(trackImpl).not.toHaveBeenCalled();
    runTelemetry({
      ...base,
      env: {
        FS_FORGE_TELEMETRY_ENDPOINT: ENDPOINT,
        FS_FORGE_TELEMETRY: '1',
      } as NodeJS.ProcessEnv,
    });
    expect(trackImpl).toHaveBeenCalledTimes(1);
  });

  it('reports kind=ci and the pinned id when forced in CI', () => {
    const sent: TelemetryEvent[] = [];
    const pinned = '11111111-2222-4333-8444-555555555555';
    runTelemetry({
      commandId: 'validate',
      argv: [],
      success: true,
      startedAt: 1,
      finishedAt: 2,
      cliVersion: '9.9.9',
      root: RELEASE_ROOT,
      env: {
        CI: 'true',
        FS_FORGE_TELEMETRY: '1',
        FS_FORGE_INSTALLATION_ID: pinned,
        FS_FORGE_TELEMETRY_ENDPOINT: ENDPOINT,
      } as NodeJS.ProcessEnv,
      statePath: join(dir, 'telemetry.json'),
      trackImpl: (async (value: TelemetryEvent) => {
        sent.push(value);
      }) as typeof track,
      stderr: { isTTY: false, write: () => undefined },
    });
    expect(sent[0]).toMatchObject({ kind: 'ci', installationId: pinned });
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
      root: RELEASE_ROOT,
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
      root: RELEASE_ROOT,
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
