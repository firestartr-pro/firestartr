import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import Telemetry from '../src/commands/telemetry';
import { CI_VARIABLES, loadTelemetryState } from '../src/telemetry/state';

import { runCommand } from './fixtures/waitForChecks';

const ENDPOINT = 'https://telemetry.example.test/v1/traces';

let dir: string;
let previousConfig: string | undefined;
let previousCi: Record<string, string | undefined>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fs-forge-telemetry-cmd-'));
  previousConfig = process.env.FS_FORGE_CONFIG;
  previousCi = Object.fromEntries(
    CI_VARIABLES.map((name) => [name, process.env[name]]),
  );
  process.env.FS_FORGE_CONFIG = join(dir, 'config.yaml');
  delete process.env.FS_FORGE_TELEMETRY;
  delete process.env.DO_NOT_TRACK;
  // GitHub Actions sets CI and GITHUB_ACTIONS; telemetry is off by default there.
  for (const name of CI_VARIABLES) delete process.env[name];
  process.env.FS_FORGE_TELEMETRY_ENDPOINT = ENDPOINT;
});

afterEach(async () => {
  if (previousConfig === undefined) delete process.env.FS_FORGE_CONFIG;
  else process.env.FS_FORGE_CONFIG = previousConfig;
  delete process.env.FS_FORGE_TELEMETRY_ENDPOINT;
  for (const name of CI_VARIABLES) {
    const value = previousCi[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(dir, { recursive: true, force: true });
});

describe('fs-forge telemetry', () => {
  it('is enabled by default and reports the endpoint', async () => {
    const { stdout } = await runCommand(Telemetry, ['status', '--json']);
    expect(JSON.parse(stdout)).toEqual(
      expect.objectContaining({
        enabled: true,
        reason: 'enabled',
        endpoint: ENDPOINT,
        install_id: null,
      }),
    );
  });

  it('disables and persists the preference', async () => {
    await runCommand(Telemetry, ['disable', '--json']);
    expect(loadTelemetryState(join(dir, 'telemetry.json')).enabled).toBe(false);

    const { stdout } = await runCommand(Telemetry, ['status', '--json']);
    expect(JSON.parse(stdout)).toEqual(
      expect.objectContaining({ enabled: false, reason: 'disabled' }),
    );
  });

  it('re-enables after a disable', async () => {
    await runCommand(Telemetry, ['disable']);
    await runCommand(Telemetry, ['enable', '--json']);
    const state = loadTelemetryState(join(dir, 'telemetry.json'));
    expect(state.enabled).toBe(true);
    const raw = await readFile(join(dir, 'telemetry.json'), 'utf8');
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
