import YAML from 'yaml';

import { claimExists } from '../../claims/claimsMap.js';
import { loadActionsValidator } from '../../schema/actionsSchemas.js';
import { formatAjvErrors } from '../../utils/ajvValidation.js';
import { isRecord } from '../../utils/isRecord.js';
import {
  CORE_STATE_APP_SECRET_NAMES,
  CORE_STATE_APP_VAR_NAMES,
  extractClaimVarsAndSecrets,
  requiredServiceVarsAndSecrets,
  requiredStateAppRegistryVarsAndSecrets,
} from './requiredVars.js';

import type {
  PlanCheck,
  PlanSchemaDirs,
  PlanTargetRepo,
  ResolvedPlanContext,
} from './types.js';
import type { AppTrack } from '../../schema/appInputs.js';
import type { DiscoveredRegistry } from '../dotFirestartr.js';

function trackImageType(track: AppTrack): 'snapshots' | 'releases' {
  return track === 'releases' ? 'releases' : 'snapshots';
}

const BUILD_IMAGES_FORMAT_URL =
  'https://github.com/firestartr-pro/firestartr/blob/main/.github/BUILD_AND_DISPATCH_DOCKER_IMAGES_README.md#configuration';

function registryHasOciCharts(registry: DiscoveredRegistry): boolean {
  return (
    !Array.isArray(registry.base_paths) &&
    typeof registry.base_paths.charts === 'string' &&
    registry.base_paths.charts.trim().length > 0
  );
}

function checkClaimName(context: ResolvedPlanContext): PlanCheck {
  const claimName = `app-${context.inputs.app}`;
  if (!claimExists(context.claimsMap, 'ComponentClaim', claimName)) {
    return {
      id: 'claim-name',
      status: 'pass',
      message: `ComponentClaim "${claimName}" is available in ${context.claimsRef.owner}/${context.claimsRef.repo}.`,
    };
  }
  if (context.existingStateAppClaim?.isStateRepoClaim) {
    return {
      id: 'claim-name',
      status: 'pass',
      message: `ComponentClaim "${claimName}" already exists as a state-repo claim for this App.`,
    };
  }
  return {
    id: 'claim-name',
    status: 'fail',
    message: `ComponentClaim "${claimName}" already exists in ${context.claimsRef.owner}/${context.claimsRef.repo} but is not a state_repo_apps claim.`,
    checklist: [
      `Choose a different app name or convert "${claimName}" into a state_repo_apps ComponentClaim.`,
    ],
  };
}

function checkRegistryAndPlatforms(context: ResolvedPlanContext): PlanCheck {
  const { inputs, dotFirestartr } = context;
  const issues: string[] = [];

  const registry = dotFirestartr.registries.find(
    (r) => r.name === inputs.chart.registry,
  );
  if (!registry) {
    issues.push(
      `Registry alias "${inputs.chart.registry}" not found in .firestartr/docker_registries/.`,
    );
  }

  for (const target of inputs.targets) {
    const platform = dotFirestartr.platforms.find(
      (p) => p.name === target.platform,
    );
    if (!platform) {
      issues.push(
        `Platform "${target.platform}" not found in .firestartr/platforms/.`,
      );
      continue;
    }
    if (!platform.tenants.includes(target.tenant)) {
      issues.push(
        `Tenant "${target.tenant}" is not listed in .firestartr/platforms/${target.platform}.yaml.`,
      );
    }
    if (!platform.envs.includes(target.env)) {
      issues.push(
        `Env "${target.env}" is not listed in .firestartr/platforms/${target.platform}.yaml.`,
      );
    }
  }

  if (issues.length === 0) {
    return {
      id: 'registry-and-platforms',
      status: 'pass',
      message: `Registry "${inputs.chart.registry}" and all target platforms/tenants/envs exist in .firestartr.`,
    };
  }
  return {
    id: 'registry-and-platforms',
    status: 'fail',
    message: issues.join(' '),
    checklist: issues,
  };
}

function checkImageTypes(context: ResolvedPlanContext): PlanCheck {
  const { inputs, dotFirestartr } = context;
  const registry = dotFirestartr.registries.find(
    (r) => r.name === inputs.chart.registry,
  );
  if (!registry) {
    return {
      id: 'image-types',
      status: 'fail',
      message: `Cannot verify image_types: registry "${inputs.chart.registry}" not found in .firestartr.`,
      checklist: [
        `Add registry "${inputs.chart.registry}" to .firestartr/docker_registries/.`,
      ],
    };
  }

  const neededTypes = new Set(
    inputs.targets.map((t) => trackImageType(t.track)),
  );
  const missing = [...neededTypes].filter(
    (type) => !registry.image_types.includes(type),
  );
  if (missing.length === 0) {
    return {
      id: 'image-types',
      status: 'pass',
      message: `Registry "${registry.name}" supports required image_types (${[...neededTypes].join(', ')}).`,
    };
  }
  return {
    id: 'image-types',
    status: 'fail',
    message: `Registry "${registry.name}" does not support image_types: ${missing.join(', ')}.`,
    checklist: [
      `Add ${missing.join(', ')} to image_types in .firestartr/docker_registries/${registry.name}.yaml or choose another registry.`,
    ],
  };
}

function checkArgocdApp(context: ResolvedPlanContext): PlanCheck {
  const repoSlug = `${context.org}/state-argocd`;
  const appName = `app-${context.inputs.app}`;
  const appDir = `apps/${context.inputs.app}/`;
  const createChecklist = `Ask the platform team to create the \`ApplicationSet\` and \`AppProject\` \`${appName}\` in \`${repoSlug}\`.`;
  const fixChecklist = `Ask the platform team to fix or remove the listed files under \`${appDir}\` in \`${repoSlug}\`.`;
  const repo = context.repoState.stateArgocd;
  if (!repo.exists) {
    return {
      id: 'argocd-app',
      status: 'fail',
      message: `Repository ${repoSlug} does not exist and must exist before applying this plan.`,
      checklist: [createChecklist],
    };
  }
  if (repo.archived) {
    return {
      id: 'argocd-app',
      status: 'fail',
      message: `Repository ${repoSlug} is archived and must be unarchived before applying this plan.`,
      checklist: [`Unarchive repository ${repoSlug} before running app apply.`],
    };
  }

  const problems: string[] = [];
  const parseErrors = context.argocdParseErrors ?? [];
  if (parseErrors.length > 0) {
    problems.push(
      `Unreadable ArgoCD manifests: ${parseErrors
        .map((e) => `${e.path} (${e.reason})`)
        .join(', ')}.`,
    );
  }
  const duplicateApplicationSets = context.duplicateArgocdApplicationSets ?? [];
  if (duplicateApplicationSets.length > 1) {
    problems.push(
      `Multiple ApplicationSet files define "${appName}": ${duplicateApplicationSets.join(', ')}.`,
    );
  }
  const duplicateAppProjects = context.duplicateArgocdAppProjects ?? [];
  if (duplicateAppProjects.length > 1) {
    problems.push(
      `Multiple AppProject files define "${appName}": ${duplicateAppProjects.join(', ')}.`,
    );
  }

  // An unreadable manifest or a duplicated resource can hold the resource, so
  // a resource only counts as missing when neither is present.
  const hidden = parseErrors.length > 0;
  const missing: string[] = [];
  if (
    !hidden &&
    duplicateApplicationSets.length === 0 &&
    !context.existingArgocdApplicationSet
  ) {
    missing.push('ApplicationSet');
  }
  if (
    !hidden &&
    duplicateAppProjects.length === 0 &&
    !context.existingArgocdAppProject
  ) {
    missing.push('AppProject');
  }
  for (const kind of missing) {
    problems.push(`${kind} "${appName}" not found under ${appDir}.`);
  }

  if (problems.length === 0) {
    return {
      id: 'argocd-app',
      status: 'pass',
      message: `ApplicationSet and AppProject "${appName}" exist in ${repoSlug}.`,
    };
  }
  const checklist: string[] = [];
  if (missing.length > 0) checklist.push(createChecklist);
  if (
    hidden ||
    duplicateApplicationSets.length > 1 ||
    duplicateAppProjects.length > 1
  ) {
    checklist.push(fixChecklist);
  }
  return {
    id: 'argocd-app',
    status: 'fail',
    message: problems.join(' '),
    checklist,
  };
}

function checkArgoNotificationsApp(context: ResolvedPlanContext): PlanCheck {
  const stateRepo = `${context.org}/app-${context.inputs.app}`;
  return {
    id: 'argo-notifications-app',
    status: 'info',
    message: `Cannot verify ArgoCD notifications GitHub App access to ${stateRepo} with the CLI token (requires org-admin installation permissions).`,
    checklist: [
      `Confirm the ArgoCD notifications GitHub App (fs-argocd-notifications) has access to ${stateRepo}.`,
    ],
  };
}

function checkVarsAndSecrets(context: ResolvedPlanContext): PlanCheck[] {
  const registry = context.dotFirestartr.registries.find(
    (r) => r.name === context.inputs.chart.registry,
  );
  const authStrategy = registry?.auth_strategy ?? '';
  const ociCharts = registry ? registryHasOciCharts(registry) : true;

  const serviceRequired = requiredServiceVarsAndSecrets(authStrategy);
  const stateAppRegistryRequired = requiredStateAppRegistryVarsAndSecrets(
    authStrategy,
    ociCharts,
  );

  if (context.orgPlan === 'unknown') {
    return [
      {
        id: 'vars-and-secrets',
        status: 'fail',
        message: `Could not detect GitHub plan for org "${context.org}" (API returned 403 or omitted plan). Rendered files assume a paid plan; ask an org owner to confirm whether the org is on a free or paid plan and re-run with --org-plan.`,
        checklist: [
          `Ask an org owner to confirm whether "${context.org}" is on a free or paid GitHub plan, then re-run with --org-plan.`,
        ],
      },
    ];
  }

  if (context.orgPlan === 'paid') {
    const orgVars = [
      ...new Set([
        ...CORE_STATE_APP_VAR_NAMES,
        ...serviceRequired.vars,
        ...stateAppRegistryRequired.vars,
      ]),
    ];
    const orgSecrets = [
      ...new Set([
        ...CORE_STATE_APP_SECRET_NAMES,
        ...serviceRequired.secrets,
        ...stateAppRegistryRequired.secrets,
      ]),
    ];
    return [
      {
        id: 'vars-and-secrets',
        status: 'info',
        message: `Org "${context.org}" is on a paid plan: confirm required Actions vars and secrets are set at org level.`,
        checklist: [
          `Confirm org-level Actions vars: ${orgVars.join(', ')}.`,
          `Confirm org-level Actions secrets: ${orgSecrets.join(', ')}.`,
        ],
      },
    ];
  }

  // Free plan: fail per missing var/secret on the Service claim and app-<app>.
  const serviceEntries = extractClaimVarsAndSecrets(
    context.serviceClaimContent,
  );
  const checks: PlanCheck[] = [];

  for (const name of serviceRequired.vars) {
    if (!serviceEntries.vars.has(name)) {
      checks.push({
        id: `vars-service-${name}`,
        status: 'fail',
        message: `Missing Actions var "${name}" on Service ComponentClaim "${context.serviceRepoName}".`,
        checklist: [
          `Add Actions var "${name}" to ${context.serviceClaimPath}.`,
        ],
      });
    }
  }
  for (const name of serviceRequired.secrets) {
    if (!serviceEntries.secrets.has(name)) {
      checks.push({
        id: `secrets-service-${name}`,
        status: 'fail',
        message: `Missing Actions secret "${name}" on Service ComponentClaim "${context.serviceRepoName}".`,
        checklist: [
          `Add Actions secret "${name}" to ${context.serviceClaimPath}.`,
        ],
      });
    }
  }

  if (context.existingStateAppClaim) {
    // Existing app-<app> claim is not edited for vars/secrets on a free plan:
    // check every needed state-app var and secret against the existing app claim itself.
    const stateAppEntries = extractClaimVarsAndSecrets(
      context.existingStateAppClaim.content,
    );
    const neededStateAppVars = [
      ...new Set([
        ...CORE_STATE_APP_VAR_NAMES,
        ...stateAppRegistryRequired.vars,
      ]),
    ];
    const neededStateAppSecrets = [
      ...new Set([
        ...CORE_STATE_APP_SECRET_NAMES,
        ...stateAppRegistryRequired.secrets,
      ]),
    ];

    for (const name of neededStateAppVars) {
      if (!stateAppEntries.vars.has(name)) {
        checks.push({
          id: `vars-state-app-${name}`,
          status: 'fail',
          message: `Missing Actions var "${name}" on existing ComponentClaim "app-${context.inputs.app}".`,
          checklist: [
            `Add Actions var "${name}" to ${context.existingStateAppClaim.path}.`,
          ],
        });
      }
    }
    for (const name of neededStateAppSecrets) {
      if (!stateAppEntries.secrets.has(name)) {
        checks.push({
          id: `secrets-state-app-${name}`,
          status: 'fail',
          message: `Missing Actions secret "${name}" on existing ComponentClaim "app-${context.inputs.app}".`,
          checklist: [
            `Add Actions secret "${name}" to ${context.existingStateAppClaim.path}.`,
          ],
        });
      }
    }
  } else {
    // Creating app-<app>: core six are rendered automatically on a free plan;
    // registry/cloud vars are copied from the Service claim.
    for (const name of stateAppRegistryRequired.vars) {
      if (!serviceEntries.vars.has(name)) {
        checks.push({
          id: `vars-state-app-${name}`,
          status: 'fail',
          message: `Missing Actions var "${name}" needed for app-${context.inputs.app} (not found on Service claim "${context.serviceRepoName}").`,
          checklist: [
            `Supply Actions var "${name}" for app-${context.inputs.app}.`,
          ],
        });
      }
    }
    for (const name of stateAppRegistryRequired.secrets) {
      if (!serviceEntries.secrets.has(name)) {
        checks.push({
          id: `secrets-state-app-${name}`,
          status: 'fail',
          message: `Missing Actions secret "${name}" needed for app-${context.inputs.app} (not found on Service claim "${context.serviceRepoName}").`,
          checklist: [
            `Supply Actions secret "${name}" for app-${context.inputs.app}.`,
          ],
        });
      }
    }
  }

  if (checks.length === 0) {
    return [
      {
        id: 'vars-and-secrets',
        status: 'pass',
        message: `All required Actions vars and secrets for "${context.serviceRepoName}" and "app-${context.inputs.app}" are present.`,
      },
    ];
  }
  return checks;
}

function checkBuildImages(
  context: ResolvedPlanContext,
  schemaDirs: PlanSchemaDirs,
): PlanCheck {
  const { existingBuildImages, inputs } = context;
  const requiredFlavors: Array<{ type: string; flavor: string; key: string }> =
    [];
  const seen = new Set<string>();
  for (const target of inputs.targets) {
    const type = trackImageType(target.track);
    const flavor = target.flavor ?? 'default';
    const key = `${type}.${flavor}`;
    if (seen.has(key)) continue;
    seen.add(key);
    requiredFlavors.push({ type, flavor, key });
  }
  const requiredKeys = requiredFlavors.map((required) => required.key);

  if (existingBuildImages === undefined) {
    return {
      id: 'build-images',
      status: 'fail',
      message: `.github/build_images.yaml is missing in ${context.serviceRepoOwner}/${context.serviceRepoName}; required flavor(s): ${requiredKeys.join(', ')}.`,
      checklist: [
        `Create .github/build_images.yaml in ${context.serviceRepoOwner}/${context.serviceRepoName} with flavor(s): ${requiredKeys.join(', ')}.`,
        `See the file format: ${BUILD_IMAGES_FORMAT_URL}`,
      ],
    };
  }

  const doc = YAML.parseDocument(existingBuildImages);
  if (doc.errors.length > 0) {
    return {
      id: 'build-images',
      status: 'fail',
      message: `Malformed YAML in .github/build_images.yaml: ${doc.errors[0].message}`,
      checklist: [
        `Fix YAML syntax in .github/build_images.yaml in ${context.serviceRepoOwner}/${context.serviceRepoName}.`,
      ],
    };
  }

  const parsed: unknown = doc.toJS();
  if (!isRecord(parsed)) {
    return {
      id: 'build-images',
      status: 'fail',
      message: 'Expected YAML mapping in .github/build_images.yaml.',
      checklist: [
        `Fix .github/build_images.yaml in ${context.serviceRepoOwner}/${context.serviceRepoName} so it is a valid YAML mapping.`,
      ],
    };
  }

  const validate = loadActionsValidator(
    'build_images',
    schemaDirs.actionsSchemasDir,
  );
  if (!validate(parsed)) {
    const errors = formatAjvErrors(validate.errors);
    return {
      id: 'build-images',
      status: 'fail',
      message: `.github/build_images.yaml failed schema validation: ${errors.join('; ')}`,
      checklist: [
        `Fix schema validation errors in .github/build_images.yaml: ${errors.join('; ')}`,
      ],
    };
  }

  const missingFlavors = requiredFlavors
    .filter((required) => {
      const section = parsed[required.type];
      return (
        !isRecord(section) ||
        !Object.prototype.hasOwnProperty.call(section, required.flavor)
      );
    })
    .map((required) => required.key);

  if (missingFlavors.length > 0) {
    return {
      id: 'build-images',
      status: 'fail',
      message: `.github/build_images.yaml is missing flavor(s): ${missingFlavors.join(', ')}.`,
      checklist: missingFlavors.map(
        (key) =>
          `Add flavor "${key}" to .github/build_images.yaml in ${context.serviceRepoOwner}/${context.serviceRepoName}.`,
      ),
    };
  }

  return {
    id: 'build-images',
    status: 'pass',
    message:
      '.github/build_images.yaml is valid and defines all required flavors.',
  };
}

function checkTargetRepo(
  id: string,
  repoSlug: string,
  repo: PlanTargetRepo,
  options: { allowMissing?: boolean } = {},
): PlanCheck {
  if (repo.archived) {
    return {
      id,
      status: 'fail',
      message: `Repository ${repoSlug} is archived and must be unarchived before applying this plan.`,
      checklist: [`Unarchive repository ${repoSlug} before running app apply.`],
    };
  }
  if (repo.exists) {
    return {
      id,
      status: 'pass',
      message: `Repository ${repoSlug} exists.`,
    };
  }
  if (options.allowMissing) {
    return {
      id,
      status: 'pass',
      message: `Repository ${repoSlug} does not exist yet; step 1 creates it.`,
    };
  }
  return {
    id,
    status: 'fail',
    message: `Repository ${repoSlug} does not exist and must exist before applying this plan.`,
    checklist: [`Create repository ${repoSlug} before running app apply.`],
  };
}

export function runPlanChecks(
  context: ResolvedPlanContext,
  schemaDirs: PlanSchemaDirs,
): PlanCheck[] {
  return [
    checkTargetRepo(
      'dot-firestartr-repo',
      `${context.org}/.firestartr`,
      context.repoState.dotFirestartr,
    ),
    checkArgocdApp(context),
    checkTargetRepo(
      'state-app-repo',
      `${context.org}/app-${context.inputs.app}`,
      context.repoState.stateApp,
      { allowMissing: true },
    ),
    checkTargetRepo(
      'service-repo',
      `${context.serviceRepoOwner}/${context.serviceRepoName}`,
      context.repoState.service,
    ),
    checkClaimName(context),
    checkRegistryAndPlatforms(context),
    checkImageTypes(context),
    checkBuildImages(context, schemaDirs),
    checkArgoNotificationsApp(context),
    ...checkVarsAndSecrets(context),
  ];
}
