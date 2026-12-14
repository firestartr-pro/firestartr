import { Args, Command, Flags } from '@oclif/core';

import {
  customEndpoint,
  detectChannel,
  isUuid,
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
    'Show or change anonymous usage telemetry (command name, flag names, versions, OS, architecture, CI, result, duration)';

  static examples = [
    '<%= config.bin %> <%= command.id %> status',
    '<%= config.bin %> <%= command.id %> disable',
    '<%= config.bin %> <%= command.id %> disable --forget',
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
    forget: Flags.boolean({
      description: 'With disable: also delete the local installation id',
      default: false,
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Telemetry);
    const statePath = telemetryStatePath();
    const state = loadTelemetryState(statePath);
    const action = (args.action ?? 'status') as (typeof ACTIONS)[number];

    if (flags.forget && action !== 'disable') {
      this.error('--forget only applies to `telemetry disable`');
    }

    if (action !== 'status') {
      const enabled = action === 'enable';
      const next = { ...state, enabled };
      // The preference stays: deleting the id must not turn telemetry back on.
      if (flags.forget) delete next.installation_id;
      if (!saveTelemetryState(next, statePath)) {
        this.error(`Cannot write ${statePath}`);
      }
      state.enabled = enabled;
      if (flags.forget) delete state.installation_id;
    }

    const endpoint = telemetryEndpoint();
    const channel = detectChannel(this.config.root);
    const decision = telemetryDecision(process.env, state, endpoint, channel);
    // A valid pinned id wins over the stored one, as in ensureInstallationId().
    const pinnedId = process.env.FS_FORGE_INSTALLATION_ID?.trim();
    const details = {
      enabled: decision.enabled,
      reason: decision.reason,
      channel,
      mode:
        customEndpoint() && endpoint === customEndpoint()
          ? 'custom'
          : 'firestartr',
      installation_id:
        (isUuid(pinnedId) ? pinnedId : state.installation_id) ?? null,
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
    process.stdout.write(`mode:      ${details.mode} (${details.channel})\n`);
    process.stdout.write(
      `install:   ${details.installation_id ?? 'not created yet'}\n`,
    );
    if (!details.enabled) {
      process.stdout.write(
        'hint: fs-forge telemetry enable, or unset FS_FORGE_TELEMETRY / DO_NOT_TRACK;\n' +
          '      dev builds and CI send nothing unless FS_FORGE_TELEMETRY=1\n',
      );
    }
  }
}
