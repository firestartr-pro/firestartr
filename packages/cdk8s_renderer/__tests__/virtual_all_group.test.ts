import type { RendererTestContext } from './auxiliar';
import { createTestContext } from './auxiliar';

// The relationship user → <org>-all is owned only by each
// FirestartrGithubMembership (gh_provisioner:
// provisionAllGroupMembershipRelation). The virtual <org>-all group must never
// declare members, or the same team membership would be managed by two
// Terraform states.
describe('The virtual <org>-all group', () => {
  jest.setTimeout(30000);

  process.env.ORG = 'firestartr-test';

  let context: RendererTestContext;

  beforeAll(async () => {
    context = await createTestContext({});
  });

  beforeEach(async () => {
    context = await context.resetRendererState();
  });

  afterAll(async () => {
    await context.destroy();
  });

  it('renders with no members even when UserClaims are rendered', async () => {
    await context.renderClaims();

    const membership = await context.getRenderedCR(
      'FirestartrGithubMembership',
      'user-a',
    );

    expect(membership).toBeDefined();

    const allGroup = await context.getRenderedCR(
      'FirestartrGithubGroup',
      'firestartr-test-all',
    );

    expect(allGroup).toBeDefined();

    expect(
      await context.testRenderedCR(
        'FirestartrGithubGroup',
        'firestartr-test-all',
        { op: 'test', path: '/spec/members', value: [] },
      ),
    ).toBe(true);
  });
});
