import { Args, Command, Flags } from '@oclif/core';

import {
  loadTelemetryState,
  saveTelemetryState,
  telemetryDecision,
  telemetryEndpoint,
  telemetryStatePath,
} from '../telemetry/state.js';

const ACTIONS = ['enable', 'disable', 'status'] as const;

export default class Telemetry extends Command {
  static summary = 'Show or change anonymous usage telemetry.';

  static description =
    'Show or change anonymous usage telemetry (command name, flag names, versions, OS, CI, success)';

  static examples = [
    '<%= config.bin %> <%= command.id %> status',
    '<%= config.bin %> <%= command.id %> disable',
    '<%= config.bin %> <%= command.id %> status --json',
  ];

  static args = {
    action: Args.string({
      description: 'What to do with telemetry',
      options: [...ACTIONS],
      default: 'status',
      required: false,
    }),
  };

  static flags = {
    json: Flags.boolean({ description: 'Output as JSON', default: false }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Telemetry);
    const statePath = telemetryStatePath();
    const state = loadTelemetryState(statePath);
    const action = (args.action ?? 'status') as (typeof ACTIONS)[number];

    if (action !== 'status') {
      const enabled = action === 'enable';
      if (!saveTelemetryState({ ...state, enabled }, statePath)) {
        this.error(`Cannot write ${statePath}`);
      }
      state.enabled = enabled;
    }

    const endpoint = telemetryEndpoint();
    const decision = telemetryDecision(process.env, state, endpoint);
    const details = {
      enabled: decision.enabled,
      reason: decision.reason,
      install_id: state.install_id ?? null,
      state_path: statePath,
      endpoint: endpoint ?? null,
    };

    if (flags.json) {
      process.stdout.write(`${JSON.stringify(details)}\n`);
      return;
    }

    process.stdout.write(
      `telemetry: ${details.enabled ? 'enabled' : 'disabled'} (${details.reason})\n`,
    );
    process.stdout.write(`state:     ${details.state_path}\n`);
    process.stdout.write(
      `endpoint:  ${details.endpoint ?? 'not configured'}\n`,
    );
    process.stdout.write(
      `install:   ${details.install_id ?? 'not created yet'}\n`,
    );
    if (!details.enabled) {
      process.stdout.write(
        'hint: fs-forge telemetry enable, or unset FS_FORGE_TELEMETRY / DO_NOT_TRACK\n',
      );
    }
  }
}
