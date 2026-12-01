import { Args, Command, Flags } from '@oclif/core';

import { claimExists } from '../claims/claimsMap.js';
import {
  claimsRepo,
  dispatchHydration,
  hydrationInputs,
  loadClaimsMap,
} from '../claims/claimsRepo.js';
import { createGitHubApi } from '../github/index.js';
import { resolveClaimsRepository } from '../context/resolve.js';
import {
  CLAIM_KIND_OPTIONS,
  KIND_CAPABILITIES,
  normalizeKind,
} from '../claims/kindRegistry.js';
import { ORG_FLAG, requireOrg } from '../mutations/support.js';
import { waitForDispatch } from '../utils/waitForDispatch.js';

export default class Hydrate extends Command {
  static args = {
    kind: Args.string({
      description: 'Claim kind (short ID; full *Claim names remain supported)',
      options: CLAIM_KIND_OPTIONS,
      required: true,
    }),
    name: Args.string({
      description: 'Claim name',
      required: true,
    }),
  };

  static description =
    "Dispatch an existing claim's hydration workflow. Network access requires GITHUB_TOKEN authentication.";

  static examples = [
    '<%= config.bin %> <%= command.id %> component my-svc --org my-org',
    '<%= config.bin %> <%= command.id %> component my-svc --org my-org --commit',
    '<%= config.bin %> <%= command.id %> tfworkspace my-tf --org my-org --commit --no-wait',
  ];

  static flags = {
    org: ORG_FLAG,
    commit: Flags.boolean({
      description: 'Dispatch the hydrate workflow',
    }),
    'no-wait': Flags.boolean({
      description: 'Skip waiting for the hydrate workflow to complete',
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Hydrate);

    const kind = normalizeKind(args.kind);
    if (!kind) this.error(`Unsupported claim kind: ${args.kind}`);

    const hydration =
      KIND_CAPABILITIES.find((capability) => capability.kind === kind)
        ?.hydration ?? null;
    if (!hydration) {
      this.error(`${kind} claims have no hydrate workflow`, {
        code: 'NO_HYDRATE_WORKFLOW',
      });
    }

    const org = requireOrg(
      flags.org,
      flags.commit
        ? undefined
        : '--org or FSCRT_ORG is required even in dry-run mode to validate the claim exists',
    );
    const target = resolveClaimsRepository(org);
    const repo = claimsRepo(createGitHubApi(), target.owner, target.repo);
    const map = await loadClaimsMap(repo);
    if (!claimExists(map, kind, args.name)) {
      this.error(`Claim not found: ${kind}-${args.name}`);
    }

    if (!flags.commit) {
      const inputs = hydrationInputs(hydration, {
        kind,
        name: args.name,
        correlationId: '<generated>',
      });
      process.stderr.write(
        `Dry run — would dispatch ${hydration.workflow} with:\n` +
          Object.entries(inputs)
            .map(([input, value]) => `  ${input}: ${value}\n`)
            .join(''),
      );
      return;
    }

    const name = args.name;
    try {
      const dispatched = await dispatchHydration(repo, {
        hydration,
        kind,
        name,
      });
      await waitForDispatch(repo.api, repo.ref, dispatched, {
        noWait: flags['no-wait'],
        claimType: kind,
        claimName: name,
        label: 'Hydrating',
        action: 'Hydrate',
      });
    } catch (error) {
      this.error(error instanceof Error ? error.message : String(error));
    }
  }
}
