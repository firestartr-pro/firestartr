import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import Telemetry from '../src/commands/telemetry';
import {
  CI_VARIABLES,
  ensureInstallationId,
  loadTelemetryState,
} from '../src/telemetry/state';

import { runCommand } from './fixtures/waitForChecks';

const ENDPOINT = 'https://telemetry.example.test/v1/logs';

let dir: string;
let previousConfigHome: string | undefined;
let previousCi: Record<string, string | undefined>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fs-forge-telemetry-cmd-'));
  previousConfigHome = process.env.XDG_CONFIG_HOME;
  previousCi = Object.fromEntries(
    CI_VARIABLES.map((name) => [name, process.env[name]]),
  );
  process.env.XDG_CONFIG_HOME = dir;
  delete process.env.FS_FORGE_INSTALLATION_ID;
  delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  delete process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT;
  delete process.env.FS_FORGE_TELEMETRY;
  delete process.env.DO_NOT_TRACK;
  // GitHub Actions sets CI and GITHUB_ACTIONS; telemetry is off by default there.
  for (const name of CI_VARIABLES) delete process.env[name];
  process.env.FS_FORGE_TELEMETRY_ENDPOINT = ENDPOINT;
});

afterEach(async () => {
  if (previousConfigHome === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = previousConfigHome;
  delete process.env.FS_FORGE_TELEMETRY_ENDPOINT;
  for (const name of CI_VARIABLES) {
    const value = previousCi[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(dir, { recursive: true, force: true });
});

describe('fs-forge telemetry', () => {
  // The command runs from the source tree, which is a `dev` channel.
  it('sends nothing from a dev build and reports the endpoint', async () => {
    const { stdout } = await runCommand(Telemetry, ['status', '--json']);
    expect(JSON.parse(stdout)).toEqual(
      expect.objectContaining({
        enabled: false,
        reason: 'dev-build',
        channel: 'dev',
        mode: 'firestartr',
        endpoint: ENDPOINT,
        installation_id: null,
      }),
    );
  });

  it('reports custom mode for a user-provided OTLP endpoint', async () => {
    delete process.env.FS_FORGE_TELEMETRY_ENDPOINT;
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'https://otel.example.test';
    process.env.FS_FORGE_TELEMETRY = '1';
    const { stdout } = await runCommand(Telemetry, ['status', '--json']);
    expect(JSON.parse(stdout)).toEqual(
      expect.objectContaining({
        enabled: true,
        mode: 'custom',
        endpoint: 'https://otel.example.test/v1/logs',
      }),
    );
  });

  it('forgets the installation id but keeps telemetry disabled', async () => {
    const path = join(dir, 'firestartr', 'telemetry.json');
    ensureInstallationId({}, path, {});
    expect(loadTelemetryState(path).installation_id).toBeDefined();

    await runCommand(Telemetry, ['disable', '--forget', '--json']);
    expect(loadTelemetryState(path)).toEqual({ enabled: false });
  });

  it('reports the pinned installation id without persisting it', async () => {
    const pinned = '123e4567-e89b-42d3-a456-426614174000';
    process.env.FS_FORGE_INSTALLATION_ID = pinned;
    const { stdout } = await runCommand(Telemetry, ['status', '--json']);
    expect(JSON.parse(stdout).installation_id).toBe(pinned);
    expect(
      loadTelemetryState(join(dir, 'firestartr', 'telemetry.json'))
        .installation_id,
    ).toBeUndefined();
  });

  it('rejects --forget outside disable', async () => {
    const { error } = await runCommand(Telemetry, ['enable', '--forget']);
    expect(String(error)).toMatch(/--forget/);
  });

  it('disables and persists the preference', async () => {
    await runCommand(Telemetry, ['disable', '--json']);
    expect(
      loadTelemetryState(join(dir, 'firestartr', 'telemetry.json')).enabled,
    ).toBe(false);

    const { stdout } = await runCommand(Telemetry, ['status', '--json']);
    expect(JSON.parse(stdout)).toEqual(
      expect.objectContaining({ enabled: false, reason: 'disabled' }),
    );
  });

  it('re-enables after a disable', async () => {
    await runCommand(Telemetry, ['disable']);
    await runCommand(Telemetry, ['enable', '--json']);
    const state = loadTelemetryState(join(dir, 'firestartr', 'telemetry.json'));
    expect(state.enabled).toBe(true);
    const raw = await readFile(
      join(dir, 'firestartr', 'telemetry.json'),
      'utf8',
    );
    expect(JSON.parse(raw).enabled).toBe(true);
  });

  it('keeps DO_NOT_TRACK above the stored preference', async () => {
    await runCommand(Telemetry, ['enable']);
    process.env.DO_NOT_TRACK = '1';
    const { stdout } = await runCommand(Telemetry, ['status', '--json']);
    expect(JSON.parse(stdout)).toEqual(
      expect.objectContaining({ enabled: false, reason: 'do-not-track' }),
    );
  });
});
