import { Command } from '@oclif/core';

import { runCommand } from './fixtures/waitForChecks.js';

const ERROR_DOCUMENT = { error: { code: 'FIXTURE_ERROR' } };

/** A command that warns and prints a coded error, like a real --json command. */
class WarningCommand extends Command {
  async run(): Promise<void> {
    await this.parse(WarningCommand);
    process.emitWarning('a Node process warning', {
      code: 'FIXTURE_WARNING',
    });
    // Node renders process warnings on a later tick, like a real command run.
    await new Promise((resolve) => setImmediate(resolve));
    process.stderr.write(JSON.stringify(ERROR_DOCUMENT));
  }
}

/** Run the warning command, keeping what runCommand reprints off the suite log. */
async function runWarningCommand(): Promise<{ stderr: string; shown: string }> {
  const shown: string[] = [];
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    shown.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    const { stderr } = await runCommand(WarningCommand, []);
    return { stderr, shown: shown.join('') };
  } finally {
    process.stderr.write = write;
  }
}

describe('runCommand and Node process warnings', () => {
  it('keeps a process warning out of the captured stderr', async () => {
    const { stderr } = await runWarningCommand();

    expect(JSON.parse(stderr)).toEqual(ERROR_DOCUMENT);
  });

  it('still shows the warning to the developer after the capture', async () => {
    const { shown } = await runWarningCommand();

    expect(shown).toContain('a Node process warning');
  });
});
