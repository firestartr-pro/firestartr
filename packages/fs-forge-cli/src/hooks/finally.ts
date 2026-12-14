import type { Hook } from '@oclif/core';

import { runTiming } from '../telemetry/clock.js';
import { runTelemetry } from '../telemetry/run.js';

/** `this.exit(0)` and `jsonOutput(..., 0)` throw an ExitError with exit 0. */
function oclifExitCode(error: Error | undefined): number | undefined {
  return (error as { oclif?: { exit?: number } } | undefined)?.oclif?.exit;
}

/** Names, chars and aliases of the flags a command declares. */
function declaredFlags(flags: Record<string, unknown> | undefined) {
  const known = new Set<string>();
  for (const [name, definition] of Object.entries(flags ?? {})) {
    known.add(name);
    const { char, aliases, allowNo } = definition as {
      char?: string;
      aliases?: string[];
      allowNo?: boolean;
    };
    if (allowNo) known.add(`no-${name}`);
    if (char) known.add(char);
    for (const alias of aliases ?? []) known.add(alias);
  }
  return known;
}

/**
 * The `finally` hook runs after the command, whether it succeeded or failed,
 * which is what makes `success` meaningful. `postrun` is skipped on failure.
 */
const hook: Hook.Finally = async ({ id, argv, Command, error, config }) => {
  if (!Command) return;
  const timing = runTiming();
  // A command that succeeds through `this.exit(0)` arrives here as an error.
  const success = !error || oclifExitCode(error) === 0;
  const pending = runTelemetry({
    commandId: id,
    argv,
    success,
    startedAt: timing.startedAt,
    finishedAt: timing.finishedAt,
    cliVersion: config.version,
    root: config.root,
    knownFlags: declaredFlags(Command.flags),
  });
  // A failing command (and any `this.exit`) makes oclif call process.exit(),
  // which kills an in-flight fetch. Flush it here; a command that returns
  // normally exits on its own once the event loop drains.
  if (error && pending) await pending;
};

export default hook;
