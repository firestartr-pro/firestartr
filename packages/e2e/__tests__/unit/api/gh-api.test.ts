import common from 'catalog_common';
import github from 'github';
import { createGhApi } from '../../../src/api/gh-api';
import { E2EState } from '../../../src/api/state';

function createState(org = 'demo-org'): E2EState {
  return new E2EState({
    org,
    namespace: 'default',
    prefix: '',
    kubeConfigProvider: () => ({}) as never,
  });
}

function mockOctokit(
  options: {
    paginateData?: unknown[];
    request?: jest.Mock;
    rest?: {
      repos?: {
        listForOrg?: unknown;
        listTags?: unknown;
      };
      teams?: {
        list?: unknown;
      };
      rateLimit?: {
        get?: unknown;
      };
      actions?: {
        listOrgVariables?: unknown;
        getOrgVariable?: unknown;
        createOrgVariable?: unknown;
        deleteOrgVariable?: unknown;
      };
    };
  } = {},
): {
  getOctokitForOrg: jest.SpyInstance;
  paginate: jest.Mock;
  request: jest.Mock;
  rest: {
    repos: {
      listForOrg: unknown;
      listTags: unknown;
    };
    teams: {
      list: unknown;
    };
    rateLimit: {
      get: unknown;
    };
    actions: {
      listOrgVariables: unknown;
      getOrgVariable: unknown;
      createOrgVariable: unknown;
      deleteOrgVariable: unknown;
    };
  };
} {
  const paginate = jest.fn().mockResolvedValue(options.paginateData ?? []);
  const request = options.request ?? jest.fn();
  const rest = {
    repos: {
      listForOrg: options.rest?.repos?.listForOrg ?? Symbol('listForOrg'),
      listTags: options.rest?.repos?.listTags ?? Symbol('repos.listTags'),
    },
    teams: {
      list: options.rest?.teams?.list ?? Symbol('teams.list'),
    },
    rateLimit: {
      get: options.rest?.rateLimit?.get ?? Symbol('rateLimit.get'),
    },
    actions: {
      listOrgVariables:
        options.rest?.actions?.listOrgVariables ??
        Symbol('actions.listOrgVariables'),
      getOrgVariable:
        options.rest?.actions?.getOrgVariable ??
        Symbol('actions.getOrgVariable'),
      createOrgVariable:
        options.rest?.actions?.createOrgVariable ??
        Symbol('actions.createOrgVariable'),
      deleteOrgVariable:
        options.rest?.actions?.deleteOrgVariable ??
        Symbol('actions.deleteOrgVariable'),
    },
  };

  const getOctokitForOrg = jest
    .spyOn(github, 'getOctokitForOrg')
    .mockResolvedValue({
      paginate,
      request,
      rest,
    } as never);

  return { getOctokitForOrg, paginate, request, rest };
}

describe('createGhApi org webhook helpers', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('lists org webhooks and filters invalid entries', async () => {
    const { getOctokitForOrg, paginate } = mockOctokit({
      paginateData: [
        {
          id: 101,
          name: 'web',
          active: true,
          events: ['push', 'issues'],
          config: { url: 'https://example.com/hooks/a' },
        },
        {
          id: 102,
          active: false,
          events: ['push'],
          config: {},
        },
      ],
    });

    const api = createGhApi(createState());

    await expect(api.listOrgWebhooks()).resolves.toEqual([
      {
        id: 101,
        deliveryUrl: 'https://example.com/hooks/a',
        active: true,
        events: ['push', 'issues'],
        name: 'web',
      },
    ]);

    expect(getOctokitForOrg).toHaveBeenCalledWith('demo-org', true);

    expect(paginate).toHaveBeenCalledTimes(1);
    expect(paginate).toHaveBeenCalledWith('GET /orgs/{org}/hooks', {
      org: 'demo-org',
      per_page: 100,
    });
  });

  it('lists repositories with a paginated octokit client', async () => {
    const { getOctokitForOrg, paginate, rest } = mockOctokit({
      paginateData: [{ name: 'repo-a' }, { name: 'repo-b' }],
    });

    const api = createGhApi(createState());

    await expect(api.listRepos()).resolves.toEqual(['repo-a', 'repo-b']);

    expect(getOctokitForOrg).toHaveBeenCalledWith('demo-org', true);
    expect(paginate).toHaveBeenCalledWith(rest.repos.listForOrg, {
      org: 'demo-org',
      type: 'all',
      per_page: 100,
    });
  });

  it('reads repository metadata used by e2e assertions', async () => {
    const getRepoInfo = jest
      .spyOn(github.repo, 'getRepoInfo')
      .mockResolvedValue({
        description: 'repo description',
        topics: ['topic-a', 42, 'topic-b'],
      } as never);

    const api = createGhApi(createState());

    await expect(api.getRepoInfo('repo-a')).resolves.toEqual({
      description: 'repo description',
      topics: ['topic-a', 'topic-b'],
    });
    expect(getRepoInfo).toHaveBeenCalledWith('demo-org', 'repo-a');
  });

  it('reads repository secret metadata used by e2e assertions', async () => {
    const getRepoSecret = jest
      .spyOn(github.repo, 'getRepoSecret')
      .mockResolvedValue({
        name: 'ACTIONS_TOKEN',
        updated_at: '2026-07-17T09:00:00Z',
      } as never);

    const api = createGhApi(createState());

    await expect(api.getRepoSecret('repo-a', 'ACTIONS_TOKEN')).resolves.toEqual(
      {
        name: 'ACTIONS_TOKEN',
        updatedAt: '2026-07-17T09:00:00Z',
      },
    );
    expect(getRepoSecret).toHaveBeenCalledWith(
      'demo-org',
      'repo-a',
      'ACTIONS_TOKEN',
    );
  });

  it('reads organization settings used by e2e assertions', async () => {
    const getOrgInfo = jest.spyOn(github.org, 'getOrgInfo').mockResolvedValue({
      billing_email: 'billing@org.test',
      description: 'org description',
      company: 'Prefapp',
      has_organization_projects: true,
      web_commit_signoff_required: false,
    } as never);

    const api = createGhApi(createState());

    await expect(api.getOrgSettings()).resolves.toEqual({
      billingEmail: 'billing@org.test',
      description: 'org description',
      company: 'Prefapp',
      hasOrganizationProjects: true,
      webCommitSignoffRequired: false,
    });
    expect(getOrgInfo).toHaveBeenCalledWith('demo-org');
  });

  it('returns the raw organization payload for snapshots', async () => {
    const payload = {
      billing_email: 'billing@org.test',
      default_repository_permission: 'write',
      twitter_username: null,
    };
    const getOrgInfo = jest
      .spyOn(github.org, 'getOrgInfo')
      .mockResolvedValue(payload as never);

    const api = createGhApi(createState());
    const raw = await api.getRawOrgSettings();

    expect(raw).toEqual(payload);
    expect(raw).not.toBe(payload);
    expect(getOrgInfo).toHaveBeenCalledWith('demo-org');
  });

  it('coerces invalid organization settings fields to null', async () => {
    jest.spyOn(github.org, 'getOrgInfo').mockResolvedValue({
      billing_email: 42,
      description: 123,
      company: false,
      has_organization_projects: 'true',
      web_commit_signoff_required: 'false',
    } as never);

    const api = createGhApi(createState());

    await expect(api.getOrgSettings()).resolves.toEqual({
      billingEmail: null,
      description: null,
      company: null,
      hasOrganizationProjects: null,
      webCommitSignoffRequired: null,
    });
  });

  it('lists groups with a paginated octokit client', async () => {
    const { getOctokitForOrg, paginate, rest } = mockOctokit({
      paginateData: [{ slug: 'team-a' }, { name: 'Team B' }],
    });

    const api = createGhApi(createState());

    await expect(api.listGroups()).resolves.toEqual(['team-a', 'Team B']);

    expect(getOctokitForOrg).toHaveBeenCalledWith('demo-org', true);
    expect(paginate).toHaveBeenCalledWith(rest.teams.list, {
      org: 'demo-org',
      per_page: 100,
    });
  });

  it('reads the core GitHub API rate limit', async () => {
    const getRateLimit = jest.fn().mockResolvedValue({
      data: {
        resources: {
          core: {
            limit: 5000,
            remaining: 1234,
            reset: 1710000000,
          },
        },
      },
    });
    const { getOctokitForOrg } = mockOctokit({
      rest: {
        rateLimit: {
          get: getRateLimit,
        },
      },
    });

    const api = createGhApi(createState());

    await expect(api.getRateLimit()).resolves.toEqual({
      core: {
        limit: 5000,
        remaining: 1234,
        reset: 1710000000,
      },
    });

    expect(getOctokitForOrg).toHaveBeenCalledWith('demo-org', true);
    expect(getRateLimit).toHaveBeenCalledTimes(1);
  });

  it('probes the PAT-routed feature repo path, not the rate-limit endpoint', async () => {
    const listTags = jest.fn().mockResolvedValue({
      status: 200,
      headers: {
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': '1234',
        'x-ratelimit-reset': '1710000000',
      },
    });
    const getRateLimit = jest.fn();
    mockOctokit({
      rest: { repos: { listTags }, rateLimit: { get: getRateLimit } },
    });

    const api = createGhApi(createState());

    await expect(api.probeFeatureRepoRateLimit()).resolves.toEqual({
      limit: 5000,
      remaining: 1234,
      reset: 1710000000,
      subject: null,
      exhausted: false,
    });

    expect(listTags).toHaveBeenCalledWith({
      owner: 'prefapp',
      repo: 'features',
      per_page: 1,
    });
    expect(getRateLimit).not.toHaveBeenCalled();
  });

  it('reports the exhausted quota and the named user from a 403', async () => {
    const listTags = jest.fn().mockRejectedValue(
      Object.assign(
        new Error('API rate limit exceeded for user ID 00000000.'),
        {
          status: 403,
          response: {
            status: 403,
            headers: {
              'x-ratelimit-limit': '5000',
              'x-ratelimit-remaining': '0',
              'x-ratelimit-reset': '1710000000',
            },
          },
        },
      ),
    );
    mockOctokit({ rest: { repos: { listTags } } });

    const api = createGhApi(createState());

    await expect(api.probeFeatureRepoRateLimit()).resolves.toEqual({
      limit: 5000,
      remaining: 0,
      reset: 1710000000,
      subject: 'user ID 00000000',
      exhausted: true,
    });
    expect(listTags).toHaveBeenCalledTimes(1);
  });

  it('does not mark exhaustion when the probe succeeds spending the last unit', async () => {
    const listTags = jest.fn().mockResolvedValue({
      status: 200,
      headers: {
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': '1710000000',
      },
    });
    mockOctokit({ rest: { repos: { listTags } } });

    const api = createGhApi(createState());

    await expect(api.probeFeatureRepoRateLimit()).resolves.toEqual({
      limit: 5000,
      remaining: 0,
      reset: 1710000000,
      subject: null,
      exhausted: false,
    });
  });

  it('does not mark exhaustion when a 403 is not GitHub rate-limiting', async () => {
    const listTags = jest.fn().mockRejectedValue(
      Object.assign(new Error('Resource not accessible by integration'), {
        status: 403,
        response: {
          status: 403,
          headers: {
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': '1710000000',
          },
        },
      }),
    );
    mockOctokit({ rest: { repos: { listTags } } });

    const api = createGhApi(createState());

    await expect(api.probeFeatureRepoRateLimit()).resolves.toEqual({
      limit: 5000,
      remaining: 0,
      reset: 1710000000,
      subject: null,
      exhausted: false,
    });
  });

  it('returns null when the probe answers without rate-limit headers', async () => {
    const listTags = jest.fn().mockRejectedValue(new Error('socket hang up'));
    mockOctokit({ rest: { repos: { listTags } } });

    const api = createGhApi(createState());

    await expect(api.probeFeatureRepoRateLimit()).resolves.toBeNull();
  });

  it('never throws when the octokit client cannot be built', async () => {
    const { getOctokitForOrg } = mockOctokit();
    getOctokitForOrg.mockRejectedValue(new Error('no app token'));

    const api = createGhApi(createState());

    await expect(api.probeFeatureRepoRateLimit()).resolves.toBeNull();
  });

  it('finds org webhooks by URL', async () => {
    mockOctokit({
      paginateData: [
        {
          id: 101,
          active: true,
          events: ['push'],
          config: { url: 'https://example.com/hooks/a' },
        },
        {
          id: 102,
          active: false,
          events: ['pull_request'],
          config: { url: 'https://example.com/hooks/b' },
        },
      ],
    });

    const api = createGhApi(createState());

    await expect(
      api.findOrgWebhookByUrl('https://example.com/hooks/b'),
    ).resolves.toEqual({
      id: 102,
      deliveryUrl: 'https://example.com/hooks/b',
      active: false,
      events: ['pull_request'],
      name: undefined,
    });
  });

  it('reports org webhook existence by URL', async () => {
    mockOctokit({
      paginateData: [
        {
          id: 201,
          active: true,
          events: ['push'],
          config: { url: 'https://example.com/hooks/a' },
        },
      ],
    });

    const api = createGhApi(createState());

    await expect(
      api.orgWebhookExists('https://example.com/hooks/missing'),
    ).resolves.toBe(false);
  });

  it('deletes all matched org webhooks by hook id', async () => {
    const request = jest.fn().mockResolvedValue({ data: {} });
    const { paginate } = mockOctokit({
      paginateData: [
        {
          id: 301,
          active: true,
          events: ['push'],
          config: { url: 'https://example.com/hooks/a' },
        },
        {
          id: 302,
          active: true,
          events: ['issues'],
          config: { url: 'https://example.com/hooks/a' },
        },
      ],
      request,
    });

    const api = createGhApi(createState());

    await expect(
      api.destroyOrgWebhookByUrl('https://example.com/hooks/a'),
    ).resolves.toBeUndefined();

    expect(paginate).toHaveBeenCalledWith('GET /orgs/{org}/hooks', {
      org: 'demo-org',
      per_page: 100,
    });
    expect(request).toHaveBeenNthCalledWith(
      1,
      'DELETE /orgs/{org}/hooks/{hook_id}',
      {
        org: 'demo-org',
        hook_id: 301,
      },
    );
    expect(request).toHaveBeenNthCalledWith(
      2,
      'DELETE /orgs/{org}/hooks/{hook_id}',
      {
        org: 'demo-org',
        hook_id: 302,
      },
    );
  });

  it('ignores missing org webhook delete targets', async () => {
    const request = jest.fn();
    const { paginate } = mockOctokit({ request });

    const api = createGhApi(createState());

    await expect(
      api.destroyOrgWebhookByUrl('https://example.com/hooks/missing'),
    ).resolves.toBeUndefined();

    expect(paginate).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  });

  it('suppresses not-found errors when deleting a matched org webhook', async () => {
    const request = jest
      .fn()
      .mockRejectedValueOnce({ status: 404, message: 'not found' })
      .mockResolvedValueOnce({ data: {} });

    mockOctokit({
      paginateData: [
        {
          id: 401,
          active: true,
          events: ['push'],
          config: { url: 'https://example.com/hooks/a' },
        },
        {
          id: 402,
          active: true,
          events: ['issues'],
          config: { url: 'https://example.com/hooks/a' },
        },
      ],
      request,
    });

    const api = createGhApi(createState());

    await expect(
      api.destroyOrgWebhookByUrl('https://example.com/hooks/a'),
    ).resolves.toBeUndefined();
  });
});

describe('createGhApi org ruleset helpers', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const summaries = [
    { id: 11, name: 'other', target: 'branch', enforcement: 'active' },
    { id: 12, name: 'ruleset-a', target: 'branch', enforcement: 'active' },
  ];

  it('reads a ruleset by name with its rules and repository conditions', async () => {
    const request = jest.fn().mockResolvedValue({
      data: {
        id: 12,
        name: 'ruleset-a',
        target: 'branch',
        enforcement: 'active',
        rules: [{ type: 'deletion' }, { type: 'pull_request', parameters: {} }],
        conditions: { repository_name: { include: ['ruleset-a-*'] } },
      },
    });
    const { paginate } = mockOctokit({ paginateData: summaries, request });

    const api = createGhApi(createState());

    await expect(api.findOrgRulesetByName('ruleset-a')).resolves.toEqual({
      id: 12,
      name: 'ruleset-a',
      target: 'branch',
      enforcement: 'active',
      ruleTypes: ['deletion', 'pull_request'],
      repositoryNameInclude: ['ruleset-a-*'],
    });
    expect(paginate).toHaveBeenCalledWith('GET /orgs/{org}/rulesets', {
      org: 'demo-org',
      per_page: 100,
    });
    expect(request).toHaveBeenCalledWith(
      'GET /orgs/{org}/rulesets/{ruleset_id}',
      { org: 'demo-org', ruleset_id: 12 },
    );
  });

  it('returns null without fetching details when no ruleset matches', async () => {
    const request = jest.fn();
    mockOctokit({ paginateData: summaries, request });

    const api = createGhApi(createState());

    await expect(api.findOrgRulesetByName('missing')).resolves.toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('returns null when the ruleset disappears before its details are read', async () => {
    const request = jest
      .fn()
      .mockRejectedValue({ status: 404, message: 'not found' });
    mockOctokit({ paginateData: summaries, request });

    const api = createGhApi(createState());

    await expect(api.findOrgRulesetByName('ruleset-a')).resolves.toBeNull();
  });

  it('reports org ruleset existence by name', async () => {
    mockOctokit({ paginateData: summaries });

    const api = createGhApi(createState());

    await expect(api.orgRulesetExists('ruleset-a')).resolves.toBe(true);
    await expect(api.orgRulesetExists('missing')).resolves.toBe(false);
  });

  it('deletes every ruleset with the name and ignores not-found deletes', async () => {
    const request = jest
      .fn()
      .mockRejectedValueOnce({ status: 404, message: 'not found' })
      .mockResolvedValueOnce({ data: {} });
    mockOctokit({
      paginateData: [
        ...summaries,
        { id: 13, name: 'ruleset-a', target: 'branch', enforcement: 'active' },
      ],
      request,
    });

    const api = createGhApi(createState());

    await expect(
      api.destroyOrgRulesetByName('ruleset-a'),
    ).resolves.toBeUndefined();

    expect(request).toHaveBeenNthCalledWith(
      1,
      'DELETE /orgs/{org}/rulesets/{ruleset_id}',
      { org: 'demo-org', ruleset_id: 12 },
    );
    expect(request).toHaveBeenNthCalledWith(
      2,
      'DELETE /orgs/{org}/rulesets/{ruleset_id}',
      { org: 'demo-org', ruleset_id: 13 },
    );
  });

  it('does not delete anything when the ruleset is absent', async () => {
    const request = jest.fn();
    mockOctokit({ paginateData: summaries, request });

    const api = createGhApi(createState());

    await expect(
      api.destroyOrgRulesetByName('missing'),
    ).resolves.toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });
});

describe('createGhApi org variable helpers', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('lists org variables and filters invalid entries', async () => {
    const listOrgVariables = jest.fn().mockResolvedValue({
      data: {
        variables: [
          { name: 'VAR_A', visibility: 'all' },
          { name: 'VAR_B', visibility: 'selected' },
          { visibility: 'all' },
          { name: 'VAR_C', visibility: 'unknown' },
        ],
      },
    });
    const { getOctokitForOrg } = mockOctokit({
      rest: {
        actions: {
          listOrgVariables,
        },
      },
    });

    const api = createGhApi(createState());

    await expect(api.listOrgVariables()).resolves.toEqual([
      { name: 'VAR_A', visibility: 'all' },
      { name: 'VAR_B', visibility: 'selected' },
    ]);

    expect(getOctokitForOrg).toHaveBeenCalledWith('demo-org', true);
    expect(listOrgVariables).toHaveBeenCalledWith({
      org: 'demo-org',
      per_page: 100,
      page: 1,
    });
  });

  it('finds an org variable by name', async () => {
    const getOrgVariable = jest.fn().mockResolvedValue({
      data: { name: 'VAR_A', visibility: 'all' },
    });
    mockOctokit({
      rest: {
        actions: {
          getOrgVariable,
        },
      },
    });

    const api = createGhApi(createState());

    await expect(api.findOrgVariableByName('VAR_A')).resolves.toEqual({
      name: 'VAR_A',
      visibility: 'all',
    });
  });

  it('keeps string org variable values, including empty ones, when finding by name', async () => {
    mockOctokit({
      rest: {
        actions: {
          getOrgVariable: jest.fn().mockResolvedValue({
            data: { name: 'VAR_A', visibility: 'all', value: '' },
          }),
        },
      },
    });

    const api = createGhApi(createState());

    await expect(api.findOrgVariableByName('VAR_A')).resolves.toEqual({
      name: 'VAR_A',
      visibility: 'all',
      value: '',
    });
  });

  it('omits non-string org variable values when finding by name', async () => {
    mockOctokit({
      rest: {
        actions: {
          getOrgVariable: jest.fn().mockResolvedValue({
            data: { name: 'VAR_A', visibility: 'all', value: 42 },
          }),
        },
      },
    });

    const api = createGhApi(createState());

    const variable = await api.findOrgVariableByName('VAR_A');
    expect(variable).toEqual({ name: 'VAR_A', visibility: 'all' });
    expect(variable).not.toHaveProperty('value');
  });

  it('keeps string org variable values when listing', async () => {
    mockOctokit({
      rest: {
        actions: {
          listOrgVariables: jest.fn().mockResolvedValue({
            data: {
              variables: [
                { name: 'VAR_A', visibility: 'all', value: 'plain' },
                { name: 'VAR_B', visibility: 'all', value: null },
              ],
            },
          }),
        },
      },
    });

    const api = createGhApi(createState());

    await expect(api.listOrgVariables()).resolves.toEqual([
      { name: 'VAR_A', visibility: 'all', value: 'plain' },
      { name: 'VAR_B', visibility: 'all' },
    ]);
  });

  it('returns null when an org variable is not found', async () => {
    const getOrgVariable = jest
      .fn()
      .mockRejectedValue({ status: 404, message: 'not found' });
    mockOctokit({
      rest: {
        actions: {
          getOrgVariable,
        },
      },
    });

    const api = createGhApi(createState());

    await expect(api.findOrgVariableByName('MISSING')).resolves.toBeNull();
  });

  it('reports org variable existence by name', async () => {
    const getOrgVariable = jest
      .fn()
      .mockRejectedValueOnce({ status: 404, message: 'not found' })
      .mockResolvedValueOnce({
        data: { name: 'VAR_A', visibility: 'all' },
      });
    mockOctokit({
      rest: {
        actions: {
          getOrgVariable,
        },
      },
    });

    const api = createGhApi(createState());

    await expect(api.orgVariableExists('MISSING')).resolves.toBe(false);
    await expect(api.orgVariableExists('VAR_A')).resolves.toBe(true);
  });

  it('creates an org variable with all visibility', async () => {
    const createOrgVariable = jest.fn().mockResolvedValue({ data: {} });
    mockOctokit({
      rest: {
        actions: {
          createOrgVariable,
        },
      },
    });

    const api = createGhApi(createState());

    await expect(
      api.createOrgVariable('VAR_A', 'value-a', 'all'),
    ).resolves.toBeUndefined();

    expect(createOrgVariable).toHaveBeenCalledWith({
      org: 'demo-org',
      name: 'VAR_A',
      value: 'value-a',
      visibility: 'all',
    });
  });

  it('creates an org variable with selected visibility and repository ids', async () => {
    const createOrgVariable = jest.fn().mockResolvedValue({ data: {} });
    mockOctokit({
      rest: {
        actions: {
          createOrgVariable,
        },
      },
    });

    const api = createGhApi(createState());

    await expect(
      api.createOrgVariable('VAR_A', 'value-a', 'selected', [123, 456]),
    ).resolves.toBeUndefined();

    expect(createOrgVariable).toHaveBeenCalledWith({
      org: 'demo-org',
      name: 'VAR_A',
      value: 'value-a',
      visibility: 'selected',
      selected_repository_ids: [123, 456],
    });
  });

  it('deletes an org variable by name', async () => {
    const deleteOrgVariable = jest.fn().mockResolvedValue({ data: {} });
    mockOctokit({
      rest: {
        actions: {
          deleteOrgVariable,
        },
      },
    });

    const api = createGhApi(createState());

    await expect(api.deleteOrgVariable('VAR_A')).resolves.toBeUndefined();

    expect(deleteOrgVariable).toHaveBeenCalledWith({
      org: 'demo-org',
      name: 'VAR_A',
    });
  });

  it('ignores not-found when deleting an org variable', async () => {
    const deleteOrgVariable = jest
      .fn()
      .mockRejectedValue({ status: 404, message: 'not found' });
    mockOctokit({
      rest: {
        actions: {
          deleteOrgVariable,
        },
      },
    });

    const api = createGhApi(createState());

    await expect(api.deleteOrgVariable('MISSING')).resolves.toBeUndefined();
  });

  it('lists selected repositories for an org variable', async () => {
    const { paginate } = mockOctokit({
      paginateData: [
        { full_name: 'demo-org/repo-a' },
        { full_name: 'demo-org/repo-b' },
        { full_name: 123 },
      ],
    });

    const api = createGhApi(createState());

    await expect(
      api.getOrgVariableSelectedRepositories('VAR_A'),
    ).resolves.toEqual(['demo-org/repo-a', 'demo-org/repo-b']);

    expect(paginate).toHaveBeenCalledWith(
      'GET /orgs/{org}/actions/variables/{name}/repositories',
      {
        org: 'demo-org',
        name: 'VAR_A',
        per_page: 100,
      },
    );
  });
});

describe('createGhApi org secret helpers', () => {
  type Section = 'actions' | 'codespaces' | 'dependabot';

  function mockSectionRest(
    section: Section,
    methods: Record<string, unknown>,
    options: { paginateData?: unknown[] } = {},
  ) {
    const paginate = jest.fn().mockResolvedValue(options.paginateData ?? []);
    const getOctokitForOrg = jest
      .spyOn(github, 'getOctokitForOrg')
      .mockResolvedValue({
        rest: { [section]: methods },
        paginate,
        request: jest.fn(),
      } as never);

    return { getOctokitForOrg, paginate };
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reads org secret metadata for a domain', async () => {
    const getOrgSecret = jest.fn().mockResolvedValue({
      data: {
        name: 'ORG_SECRET',
        visibility: 'selected',
        updated_at: '2026-11-18T10:00:00Z',
      },
    });
    mockSectionRest('actions', { getOrgSecret });

    const api = createGhApi(createState());

    await expect(api.getOrgSecret('actions', 'ORG_SECRET')).resolves.toEqual({
      name: 'ORG_SECRET',
      visibility: 'selected',
      updatedAt: '2026-11-18T10:00:00Z',
    });
    expect(getOrgSecret).toHaveBeenCalledWith({
      org: 'demo-org',
      secret_name: 'ORG_SECRET',
    });
  });

  it('returns null when an org secret does not exist', async () => {
    const getOrgSecret = jest
      .fn()
      .mockRejectedValue({ status: 404, message: 'not found' });
    mockSectionRest('dependabot', { getOrgSecret });

    const api = createGhApi(createState());

    await expect(api.getOrgSecret('dependabot', 'MISSING')).resolves.toBeNull();
  });

  it('encrypts with the domain public key when creating a secret', async () => {
    const encryptOrgSecret = jest
      .spyOn(github.encryption, 'encryptOrgSecret')
      .mockResolvedValue({
        key_id: 'key-1',
        encrypted_value: 'encrypted-1',
      } as never);
    const createOrUpdateOrgSecret = jest.fn().mockResolvedValue({ data: {} });
    mockSectionRest('codespaces', { createOrUpdateOrgSecret });

    const api = createGhApi(createState());

    await expect(
      api.createOrgSecret(
        'codespaces',
        'ORG_SECRET',
        'value-a',
        'selected',
        [7, 8],
      ),
    ).resolves.toBeUndefined();

    expect(encryptOrgSecret).toHaveBeenCalledWith(
      'demo-org',
      'codespaces',
      'value-a',
    );
    expect(createOrUpdateOrgSecret).toHaveBeenCalledWith({
      org: 'demo-org',
      secret_name: 'ORG_SECRET',
      encrypted_value: 'encrypted-1',
      key_id: 'key-1',
      visibility: 'selected',
      selected_repository_ids: [7, 8],
    });
  });

  it('rejects selected visibility without repository ids', async () => {
    const createOrUpdateOrgSecret = jest.fn();
    mockSectionRest('actions', { createOrUpdateOrgSecret });

    const api = createGhApi(createState());

    await expect(
      api.createOrgSecret('actions', 'ORG_SECRET', 'value-a', 'selected'),
    ).rejects.toThrow('selectedRepositoryIds is required');
    expect(createOrUpdateOrgSecret).not.toHaveBeenCalled();
  });

  it('ignores not-found when deleting an org secret', async () => {
    const deleteOrgSecret = jest
      .fn()
      .mockRejectedValue({ status: 404, message: 'not found' });
    mockSectionRest('actions', { deleteOrgSecret });

    const api = createGhApi(createState());

    await expect(
      api.deleteOrgSecret('actions', 'MISSING'),
    ).resolves.toBeUndefined();
  });

  it('lists selected repositories from the domain route', async () => {
    const { paginate } = mockSectionRest(
      'dependabot',
      {},
      {
        paginateData: [
          { full_name: 'demo-org/repo-a' },
          { full_name: 'demo-org/repo-b' },
          { full_name: 42 },
        ],
      },
    );

    const api = createGhApi(createState());

    await expect(
      api.getOrgSecretSelectedRepositories('dependabot', 'ORG_SECRET'),
    ).resolves.toEqual(['demo-org/repo-a', 'demo-org/repo-b']);

    expect(paginate).toHaveBeenCalledWith(
      'GET /orgs/{org}/dependabot/secrets/{secret_name}/repositories',
      {
        org: 'demo-org',
        secret_name: 'ORG_SECRET',
        per_page: 100,
      },
    );
  });

  it('reports a domain as unavailable when the org does not expose it', async () => {
    const listOrgSecrets = jest
      .fn()
      .mockRejectedValue({ status: 403, message: 'Forbidden' });
    const getOrgPublicKey = jest.fn();
    mockSectionRest('codespaces', { listOrgSecrets, getOrgPublicKey });

    const api = createGhApi(createState());

    await expect(api.orgSecretSectionAvailable('codespaces')).resolves.toBe(
      false,
    );
    expect(listOrgSecrets).toHaveBeenCalledWith({
      org: 'demo-org',
      per_page: 1,
    });
    expect(getOrgPublicKey).not.toHaveBeenCalled();
  });

  it('reports a domain as unavailable when its public key is missing', async () => {
    const listOrgSecrets = jest.fn().mockResolvedValue({ data: {} });
    const getOrgPublicKey = jest
      .fn()
      .mockRejectedValue({ status: 404, message: 'not found' });
    mockSectionRest('dependabot', { listOrgSecrets, getOrgPublicKey });

    const api = createGhApi(createState());

    await expect(api.orgSecretSectionAvailable('dependabot')).resolves.toBe(
      false,
    );
    expect(getOrgPublicKey).toHaveBeenCalledWith({ org: 'demo-org' });
  });

  it('reports a domain as available when the read and write probes pass', async () => {
    const listOrgSecrets = jest.fn().mockResolvedValue({ data: {} });
    const getOrgPublicKey = jest.fn().mockResolvedValue({ data: {} });
    const deleteOrgSecret = jest
      .fn()
      .mockRejectedValue({ status: 404, message: 'not found' });
    mockSectionRest('actions', {
      listOrgSecrets,
      getOrgPublicKey,
      deleteOrgSecret,
    });

    const api = createGhApi(createState());

    await expect(api.orgSecretSectionAvailable('actions')).resolves.toBe(true);
    expect(deleteOrgSecret).toHaveBeenCalledWith({
      org: 'demo-org',
      secret_name: expect.stringMatching(/^E2E_CAPABILITY_PROBE_[0-9A-F]{16}$/),
    });
  });

  it('reports a domain as unavailable when the app cannot write secrets', async () => {
    const listOrgSecrets = jest.fn().mockResolvedValue({ data: {} });
    const getOrgPublicKey = jest.fn().mockResolvedValue({ data: {} });
    const deleteOrgSecret = jest.fn().mockRejectedValue({
      status: 403,
      message: 'Resource not accessible by integration',
    });
    mockSectionRest('dependabot', {
      listOrgSecrets,
      getOrgPublicKey,
      deleteOrgSecret,
    });

    const api = createGhApi(createState());

    await expect(api.orgSecretSectionAvailable('dependabot')).resolves.toBe(
      false,
    );
  });

  it('propagates transient errors from the capability probe', async () => {
    const listOrgSecrets = jest
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('server error'), { status: 500 }),
      );
    mockSectionRest('dependabot', { listOrgSecrets });

    const api = createGhApi(createState());

    await expect(api.orgSecretSectionAvailable('dependabot')).rejects.toThrow(
      'server error',
    );
  });

  it('propagates primary rate-limit responses instead of skipping the domain', async () => {
    const listOrgSecrets = jest.fn().mockRejectedValue(
      Object.assign(new Error('API rate limit exceeded for 203.0.113.10.'), {
        status: 403,
      }),
    );
    mockSectionRest('codespaces', { listOrgSecrets });

    const api = createGhApi(createState());

    await expect(api.orgSecretSectionAvailable('codespaces')).rejects.toThrow(
      'API rate limit exceeded',
    );
  });
});

describe('createGhApi repo file helpers', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reads file content from a repository', async () => {
    const getContent = jest
      .spyOn(github.repo, 'getContent')
      .mockResolvedValue('# CODEOWNERS content' as never);

    const api = createGhApi(createState());

    await expect(
      api.getRepoFile('repo-a', '.github/CODEOWNERS'),
    ).resolves.toEqual('# CODEOWNERS content');
    expect(getContent).toHaveBeenCalledWith(
      '.github/CODEOWNERS',
      'repo-a',
      'demo-org',
    );
  });

  it('retries getRepoFile on not-found until available', async () => {
    const getContent = jest
      .spyOn(github.repo, 'getContent')
      .mockRejectedValueOnce({ status: 404, message: 'not found' })
      .mockResolvedValueOnce('file content' as never);

    jest
      .spyOn(common.generic, 'sleep')
      .mockImplementation(async () => undefined);

    const api = createGhApi(createState());

    await expect(
      api.getRepoFile('repo-a', '.github/CODEOWNERS', {
        attempts: 3,
        delayMs: 100,
      }),
    ).resolves.toEqual('file content');
    expect(getContent).toHaveBeenCalledTimes(2);
  });

  it('returns null from tryGetRepoFile when the file is absent', async () => {
    jest
      .spyOn(github.repo, 'getContent')
      .mockRejectedValueOnce({ status: 404, message: 'not found' });

    const api = createGhApi(createState());

    await expect(
      api.tryGetRepoFile('repo-a', '.github/CODEOWNERS'),
    ).resolves.toBeNull();
  });
});
