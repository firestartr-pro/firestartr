import { existsSync, readFileSync } from 'fs';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import finallyHook from '../src/hooks/finally';
import { CI_VARIABLES } from '../src/telemetry/state';
import prerunHook from '../src/hooks/prerun';

import type { Command, Config } from '@oclif/core';

const ROOT = join(__dirname, '..');
const ENDPOINT = 'https://telemetry.example.test/v1/logs';

interface LogRecord {
  severityNumber: number;
  body: { stringValue: string };
  attributes: {
    key: string;
    value: {
      stringValue?: string;
      boolValue?: boolean;
      intValue?: string;
      arrayValue?: { values: { stringValue: string }[] };
    };
  }[];
}

interface Sent {
  url: string;
  headers: Record<string, string>;
  span: LogRecord;
}

type FieldValue = string | boolean | string[] | undefined;

function spanFrom(body: string): LogRecord {
  const payload = JSON.parse(body) as {
    resourceLogs: { scopeLogs: { logRecords: LogRecord[] }[] }[];
  };
  return payload.resourceLogs[0].scopeLogs[0].logRecords[0];
}

function attributes(span: LogRecord): Record<string, FieldValue> {
  return Object.fromEntries(
    span.attributes.map((attribute) => {
      const { stringValue, boolValue, arrayValue, intValue } = attribute.value;
      return [
        attribute.key,
        arrayValue?.values.map((value) => value.stringValue) ??
          stringValue ??
          boolValue ??
          intValue,
      ];
    }),
  );
}

/** The hook takes `{config, context}` typed by oclif; the test needs neither. */
async function runFinally(options: {
  id: string;
  argv: string[];
  Command: Command.Loadable | undefined;
  error: Error | undefined;
}): Promise<void> {
  const hook = finallyHook as unknown as (
    options: Record<string, unknown>,
  ) => Promise<void>;
  await hook({ ...options, config: { version: '9.9.9' } as Config });
}

let dir: string;
let originalFetch: typeof globalThis.fetch;
const TOUCHED_ENV = [
  'XDG_CONFIG_HOME',
  'FS_FORGE_TELEMETRY_ENDPOINT',
  'FS_FORGE_TELEMETRY',
  'DO_NOT_TRACK',
  'FS_FORGE_INSTALLATION_ID',
  ...CI_VARIABLES,
] as const;
let originalEnv: Record<string, string | undefined>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fs-forge-hooks-'));
  originalFetch = globalThis.fetch;
  originalEnv = Object.fromEntries(
    TOUCHED_ENV.map((name) => [name, process.env[name]]),
  );
  process.env.XDG_CONFIG_HOME = dir;
  process.env.FS_FORGE_TELEMETRY_ENDPOINT = ENDPOINT;
  process.env.FS_FORGE_TELEMETRY = '1';
  delete process.env.DO_NOT_TRACK;
  delete process.env.FS_FORGE_INSTALLATION_ID;
  // GitHub Actions sets CI: the kind assertions must not depend on where they run.
  for (const name of CI_VARIABLES) delete process.env[name];
});

afterEach(async () => {
  globalThis.fetch = originalFetch;
  for (const name of TOUCHED_ENV) {
    const value = originalEnv[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(dir, { recursive: true, force: true });
});

function captureFetch(): Sent[] {
  const sent: Sent[] = [];
  globalThis.fetch = (async (
    url: string | URL | Request,
    init?: RequestInit,
  ) => {
    sent.push({
      url: String(url),
      headers: init?.headers as Record<string, string>,
      span: spanFrom(String(init?.body)),
    });
    return new Response('{}');
  }) as typeof fetch;
  return sent;
}

const command = {
  flags: { org: { char: 'o' }, json: {}, wait: { allowNo: true } },
} as unknown as Command.Loadable;

describe('telemetry hooks', () => {
  it('registers both hooks in package.json and they exist as modules', () => {
    const pkg = JSON.parse(
      readFileSync(join(ROOT, 'package.json'), 'utf8'),
    ) as { oclif: { hooks: Record<string, string> } };
    expect(pkg.oclif.hooks).toEqual({
      prerun: './dist/hooks/prerun.js',
      finally: './dist/hooks/finally.js',
    });
    const hooks = { prerun: prerunHook, finally: finallyHook };
    for (const [event, hook] of Object.entries(hooks)) {
      const target = pkg.oclif.hooks[event]
        .replace('./dist/', 'src/')
        .replace(/\.js$/, '.ts');
      expect(existsSync(join(ROOT, target))).toBe(true);
      expect(typeof hook).toBe('function');
    }
  });

  it('records negated spellings of allowNo flags', async () => {
    const sent = captureFetch();
    await runFinally({
      id: 'schema:list',
      argv: ['--no-wait'],
      Command: command,
      error: undefined,
    });
    expect(attributes(sent[0].span)['fs.flags']).toEqual(['no-wait']);
  });

  it('sends one log record from the finally hook', async () => {
    const sent = captureFetch();
    await runFinally({
      id: 'schema:list',
      argv: ['--org', 'acme', '-osecret'],
      Command: command,
      error: undefined,
    });

    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(ENDPOINT);
    const fields = attributes(sent[0].span);
    expect(sent[0].headers['x-fs-installation-id']).toBe(
      fields['fs.installation_id'],
    );
    expect(fields['fs.kind']).toBe('interactive');
    expect(fields['fs.channel']).toBe('dev');
    expect(fields['fs.command']).toBe('schema:list');
    expect(fields['fs.flags']).toEqual(['o', 'org']);
    expect(fields['fs.result']).toBe('success');
    expect(typeof fields['fs.duration_ms']).toBe('string');
    expect(sent[0].span.body.stringValue).toBe('');
    expect(JSON.stringify(sent[0].span)).not.toContain('acme');
    expect(JSON.stringify(sent[0].span)).not.toContain('secret');
  });

  it('drops flag-looking tokens the command does not declare', async () => {
    const sent = captureFetch();
    await runFinally({
      id: 'schema:list',
      argv: ['--org', '-secret', '--unknown=acme', '--json'],
      Command: command,
      error: undefined,
    });
    expect(attributes(sent[0].span)['fs.flags']).toEqual(['json', 'org']);
    expect(JSON.stringify(sent[0].span)).not.toContain('secret');
  });

  it('reports a failed command as an error log record', async () => {
    const sent = captureFetch();
    await runFinally({
      id: 'validate',
      argv: ['--org', 'acme'],
      Command: command,
      error: Object.assign(new Error('boom'), { oclif: { exit: 2 } }),
    });

    expect(sent).toHaveLength(1);
    expect(sent[0].span.severityNumber).toBe(17);
    expect(attributes(sent[0].span)['fs.result']).toBe('failure');
  });

  it('treats `this.exit(0)` as success and still flushes it', async () => {
    const sent = captureFetch();
    await runFinally({
      id: 'preflight',
      argv: ['--json'],
      Command: command,
      error: Object.assign(new Error('EEXIT: 0'), { oclif: { exit: 0 } }),
    });

    expect(sent).toHaveLength(1);
    expect(sent[0].span.severityNumber).toBe(9);
    expect(attributes(sent[0].span)['fs.result']).toBe('success');
  });

  it('sends nothing when oclif resolved no command', async () => {
    const sent = captureFetch();
    await runFinally({
      id: 'nope',
      argv: [],
      Command: undefined,
      error: undefined,
    });

    expect(sent).toHaveLength(0);
  });
});
