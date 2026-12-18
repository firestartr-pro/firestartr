import log from './logger';

const MODULES = {
  FirestartrGithubGroup: {
    module: 'git::https://github.com/prefapp/tfm.git//modules/github-team',
    // github-team-v0.2.1
    ref: '78acc5abce20529d30c9eba4d4a1fae7764a6aea',
  },
  FirestartrGithubRepositorySecretsSection: {
    module:
      'git::https://github.com/prefapp/tfm.git//modules/github-repo-secrets-section',
    // github-repo-secrets-section-v0.1.2
    ref: 'c2e983dc57d8f879fd8ec4df048fbb604e4f04b2',
  },
  FirestartrGithubRepository: {
    module: 'git::https://github.com/prefapp/tfm.git//modules/github-repo',
    // github-repo-v1.0.0
    ref: 'b078a1a9f89a629d4cdbaf207f4cec90a0c5632f',
  },
  FirestartrGithubRepositoryFeature: {
    module: 'git::https://github.com/prefapp/tfm.git//modules/github-files-set',
    // github-files-set-v0.1.2
    ref: 'c6522aeeaeb807b6142c83f850ba4af4de7fe50f',
  },
  FirestartrGithubMembership: {
    module:
      'git::https://github.com/prefapp/tfm.git//modules/github-membership',
    // github-membership-v0.2.1
    ref: '7d1e77c56065e515e44fe0105e5e1a22da04ebf9',
  },
  FirestartrGithubOrgWebhook: {
    module:
      'git::https://github.com/prefapp/tfm.git//modules/github-org-webhook',
    // github-org-webhook-v0.2.0
    ref: '12d72ba15780647b2f9c2905938913344bfeaa4d',
  },
  FirestartrGithubOrgRuleset: {
    module:
      'git::https://github.com/prefapp/tfm.git//modules/github-org-ruleset',
    // github-org-ruleset-v0.2.0
    ref: '777fcbeefb46f865c88f183f53d884824fe1acfd',
  },
  FirestartrGithubOrganizationSettings: {
    module:
      'git::https://github.com/prefapp/tfm.git//modules/github-org-settings',
    // github-org-settings-v0.1.0
    ref: 'c30c5dfdaddf2bca9e966a726d45970c98576e9e',
  },
  FirestartrGithubOrganizationVariableSection: {
    module:
      'git::https://github.com/prefapp/tfm.git//modules/github-org-variables-section',
    // github-org-variables-section-v0.1.0
    ref: 'fb9c01d0a1e03e5134479da13d0faf55891dfedf',
  },
  FirestartrGithubOrganizationSecretSection: {
    module:
      'git::https://github.com/prefapp/tfm.git//modules/github-org-secrets-section',
    // github-org-secrets-section-v0.2.0
    ref: '33ce28a4797bb6bfa863982cc440247901b0d41e',
  },
};

export function getFirestartrDefaultTFM(kind: string) {
  if (kind in MODULES) {
    return MODULES[kind];
  } else {
    log.error(`No default terraform module for kind ${kind}`);

    throw new Error(`No default terraform module for kind ${kind}`);
  }
}
