import { Header } from 'tar';
import { gzipSync } from 'zlib';

import type {
  CheckRunSummary,
  CreatedItem,
  GitHubApi,
  OrgPlan,
  PullRequestFile,
  PullRequestSummary,
  RepoFile,
  RepoRef,
  RepoState,
  WorkflowRunSummary,
} from '../../src/github/api.js';

interface CommitInput {
  path: string;
  branch: string;
  message: string;
  content: string;
  sha?: string;
}

interface DispatchInput {
  workflowId: string;
  gitRef: string;
  inputs: Record<string, string | boolean>;
}

interface MemoryIssue {
  number: number;
  title: string;
  body: string;
  state: 'open' | 'closed';
  htmlUrl: string;
}

interface MemoryIssueComment {
  ref: RepoRef;
  issue: number;
  body: string;
}

/**
 * In-memory `GitHubApi` for tests: imports nothing from Octokit, so tests
 * exercise the CLI in its own data shapes.
 */
/** A PR as GitHub filters it; both identities default to matching the query. */
type MemoryPullRequest = PullRequestSummary & {
  headOwner?: string;
  baseRef?: string;
};

export class MemoryGitHubApi implements GitHubApi {
  readonly calls: string[] = [];
  readonly committed: Array<{ ref: RepoRef } & CommitInput> = [];
  readonly dispatched: Array<{ ref: RepoRef } & DispatchInput> = [];
  readonly issues: MemoryIssue[] = [];
  readonly issueComments: MemoryIssueComment[] = [];
  readonly createdPulls: Array<{
    ref: RepoRef;
    head: string;
    base: string;
    title: string;
    body: string;
    number: number;
  }> = [];
  readonly pullBodyUpdates: Array<{ ref: RepoRef; pr: number; body: string }> =
    [];
  readonly defaultBranches = new Map<string, string>();
  readonly primaryLanguages = new Map<string, string | null>();
  readonly existingRepos = new Set<string>();
  readonly archivedRepos = new Set<string>();
  readonly existingTeams = new Set<string>();
  readonly members = new Set<string>();
  readonly orgPlans = new Map<string, OrgPlan>();
  tarball: Buffer = Buffer.alloc(0);
  /** When true, dispatched workflows report a completed run. */
  autoCompleteDispatches = false;
  /** Conclusion reported by `autoCompleteDispatches`. */
  autoCompleteConclusion = 'success';

  private readonly files = new Map<string, { content: string; sha: string }>();
  private readonly blobPaths = new Map<string, string[]>();
  private readonly branchShas = new Map<string, string>();
  private readonly workflowRuns = new Map<
    string,
    Array<WorkflowRunSummary & { event: string }>
  >();
  private readonly pulls = new Map<string, MemoryPullRequest[]>();
  private readonly pullFiles = new Map<string, PullRequestFile[]>();
  private readonly checkRuns = new Map<string, CheckRunSummary[]>();
  private issueNumber = 0;
  private pullNumber = 0;

  key(ref: RepoRef): string {
    return `${ref.owner}/${ref.repo}`;
  }

  setFile(ref: RepoRef, path: string, content: string, sha = 'file-sha'): void {
    this.files.set(`${this.key(ref)}#${path}`, { content, sha });
  }

  deleteFile(ref: RepoRef, path: string): void {
    this.files.delete(`${this.key(ref)}#${path}`);
  }

  setBlobPaths(ref: RepoRef, paths: string[]): void {
    this.blobPaths.set(this.key(ref), paths);
  }

  setBranchHeadSha(ref: RepoRef, branch: string, sha = 'base-sha'): void {
    this.branchShas.set(`${this.key(ref)}#${branch}`, sha);
  }

  setDefaultBranch(ref: RepoRef, branch = 'main'): void {
    this.defaultBranches.set(this.key(ref), branch);
  }

  setPrimaryLanguage(ref: RepoRef, language: string | null): void {
    this.primaryLanguages.set(this.key(ref), language);
  }

  setWorkflowRuns(
    ref: RepoRef,
    workflowId: string,
    branch: string,
    runs: Array<WorkflowRunSummary & { event?: string }>,
  ): void {
    this.workflowRuns.set(
      `${this.key(ref)}#${workflowId}#${branch}`,
      runs.map((run) => ({ ...run, event: run.event ?? 'workflow_dispatch' })),
    );
  }

  setPullRequests(ref: RepoRef, pulls: MemoryPullRequest[]): void {
    this.pulls.set(this.key(ref), pulls);
  }

  setPullRequestFiles(
    ref: RepoRef,
    pr: number,
    files: PullRequestFile[],
  ): void {
    this.pullFiles.set(`${this.key(ref)}#${pr}`, files);
  }

  setCheckRuns(ref: RepoRef, pr: number, runs: CheckRunSummary[]): void {
    this.checkRuns.set(`${this.key(ref)}#${pr}`, runs);
  }

  addRepo(ref: RepoRef): void {
    this.existingRepos.add(this.key(ref));
  }

  setArchived(ref: RepoRef, archived = true): void {
    if (archived) this.archivedRepos.add(this.key(ref));
    else this.archivedRepos.delete(this.key(ref));
  }

  addTeam(org: string, teamSlug: string): void {
    this.existingTeams.add(`${org}/${teamSlug}`);
  }

  addMember(org: string, username: string): void {
    this.members.add(`${org}/${username}`);
  }

  async readFile(
    ref: RepoRef,
    path: string,
    gitRef?: string,
  ): Promise<RepoFile | null> {
    this.calls.push(`readFile ${this.key(ref)}:${path}@${gitRef ?? 'HEAD'}`);
    const file = this.files.get(`${this.key(ref)}#${path}`);
    return file ? { path, content: file.content, sha: file.sha } : null;
  }

  async listBlobPaths(ref: RepoRef, gitRef: string): Promise<string[]> {
    this.calls.push(`listBlobPaths ${this.key(ref)}@${gitRef}`);
    return this.blobPaths.get(this.key(ref)) ?? [];
  }

  async downloadTarball(ref: RepoRef, gitRef?: string): Promise<Buffer> {
    this.calls.push(`downloadTarball ${this.key(ref)}@${gitRef ?? 'HEAD'}`);
    if (this.tarball.length > 0) return this.tarball;
    const prefix = `${this.key(ref)}#`;
    const directory = Buffer.alloc(512);
    new Header({ path: 'repo/', type: 'Directory', mode: 0o755 }).encode(
      directory,
    );
    const blocks: Buffer[] = [directory];
    for (const [key, file] of this.files) {
      if (!key.startsWith(prefix)) continue;
      const content = Buffer.from(file.content);
      const header = new Header({
        path: `repo/${key.slice(prefix.length)}`,
        type: 'File',
        size: content.length,
        mode: 0o644,
      });
      const block = Buffer.alloc(512);
      header.encode(block);
      blocks.push(
        block,
        content,
        Buffer.alloc((512 - (content.length % 512)) % 512),
      );
    }
    blocks.push(Buffer.alloc(1024));
    return gzipSync(Buffer.concat(blocks));
  }

  async getDefaultBranch(ref: RepoRef): Promise<string> {
    this.calls.push(`getDefaultBranch ${this.key(ref)}`);
    return this.defaultBranches.get(this.key(ref)) ?? 'main';
  }

  async getRepo(ref: RepoRef): Promise<RepoState | undefined> {
    this.calls.push(`getRepo ${this.key(ref)}`);
    if (!this.existingRepos.has(this.key(ref))) return undefined;
    return {
      defaultBranch: this.defaultBranches.get(this.key(ref)) ?? 'main',
      archived: this.archivedRepos.has(this.key(ref)),
    };
  }

  async getPrimaryLanguage(ref: RepoRef): Promise<string | null> {
    this.calls.push(`getPrimaryLanguage ${this.key(ref)}`);
    return this.primaryLanguages.get(this.key(ref)) ?? null;
  }

  async branchHeadSha(ref: RepoRef, branch: string): Promise<string> {
    this.calls.push(`branchHeadSha ${this.key(ref)}@${branch}`);
    return this.branchShas.get(`${this.key(ref)}#${branch}`) ?? 'base-sha';
  }

  async createBranch(ref: RepoRef, branch: string, sha: string): Promise<void> {
    this.calls.push(`createBranch ${this.key(ref)}@${branch}:${sha}`);
    this.branchShas.set(`${this.key(ref)}#${branch}`, sha);
  }

  async commitFile(ref: RepoRef, input: CommitInput): Promise<void> {
    this.calls.push(
      `commitFile ${this.key(ref)}:${input.path}@${input.branch}`,
    );
    this.committed.push({ ref, ...input });
    this.setFile(ref, input.path, input.content, input.sha ?? 'file-sha');
  }

  async dispatchWorkflow(ref: RepoRef, input: DispatchInput): Promise<void> {
    this.calls.push(`dispatchWorkflow ${this.key(ref)}:${input.workflowId}`);
    this.dispatched.push({ ref, ...input });
  }

  async listWorkflowRuns(
    ref: RepoRef,
    input: {
      workflowId: string;
      branch: string;
      event?: string;
      perPage?: number;
    },
  ): Promise<WorkflowRunSummary[]> {
    this.calls.push(
      `listWorkflowRuns ${this.key(ref)}:${input.workflowId}@${input.branch}`,
    );
    const configured = this.workflowRuns.get(
      `${this.key(ref)}#${input.workflowId}#${input.branch}`,
    );
    const runs = configured
      ? configured
      : this.autoCompletedRuns(ref, input.workflowId, input.branch);
    return runs
      .filter((run) => input.event === undefined || run.event === input.event)
      .map((run) => ({
        id: run.id,
        htmlUrl: run.htmlUrl,
        status: run.status,
        conclusion: run.conclusion,
        displayTitle: run.displayTitle,
      }));
  }

  private autoCompletedRuns(
    ref: RepoRef,
    workflowId: string,
    branch: string,
  ): Array<WorkflowRunSummary & { event: string }> {
    if (!this.autoCompleteDispatches) return [];

    const dispatch = this.dispatched.find(
      (candidate) =>
        this.key(candidate.ref) === this.key(ref) &&
        candidate.workflowId === workflowId &&
        candidate.gitRef === branch,
    );
    if (!dispatch) return [];
    return [
      {
        id: 1,
        htmlUrl: `https://github.com/${this.key(ref)}/actions/runs/1`,
        status: 'completed',
        conclusion: this.autoCompleteConclusion,
        displayTitle: String(dispatch.inputs.correlationId),
        event: 'workflow_dispatch',
      },
    ];
  }

  async listOpenPullRequests(
    ref: RepoRef,
    headPrefix?: string,
  ): Promise<PullRequestSummary[]> {
    this.calls.push(
      `listOpenPullRequests ${this.key(ref)}:${headPrefix ?? ''}`,
    );
    const pulls = this.pulls.get(this.key(ref)) ?? [];
    return headPrefix
      ? pulls.filter((pull) => pull.headRef.startsWith(headPrefix))
      : pulls;
  }

  async findOpenPullRequest(
    ref: RepoRef,
    { head, base }: { head: string; base: string },
  ): Promise<PullRequestSummary | undefined> {
    this.calls.push(`findOpenPullRequest ${this.key(ref)}@${head}->${base}`);
    return (this.pulls.get(this.key(ref)) ?? []).find(
      (pull) =>
        pull.headRef === head &&
        (pull.headOwner ?? ref.owner) === ref.owner &&
        (pull.baseRef ?? base) === base,
    );
  }

  async listPullRequestFiles(
    ref: RepoRef,
    pr: number,
  ): Promise<PullRequestFile[]> {
    this.calls.push(`listPullRequestFiles ${this.key(ref)}#${pr}`);
    return this.pullFiles.get(`${this.key(ref)}#${pr}`) ?? [];
  }

  async getPullRequest(
    ref: RepoRef,
    pr: number,
  ): Promise<{
    number: number;
    htmlUrl: string;
    state: string;
    merged: boolean;
  }> {
    this.calls.push(`getPullRequest ${this.key(ref)}#${pr}`);
    const pull = (this.pulls.get(this.key(ref)) ?? []).find(
      (candidate) => candidate.number === pr,
    );
    return {
      number: pr,
      htmlUrl: pull?.htmlUrl ?? '',
      state: pull?.state ?? 'open',
      merged: false,
    };
  }

  async listCheckRunsForPullRequest(
    ref: RepoRef,
    pr: number,
  ): Promise<CheckRunSummary[]> {
    this.calls.push(`listCheckRunsForPullRequest ${this.key(ref)}#${pr}`);
    return this.checkRuns.get(`${this.key(ref)}#${pr}`) ?? [];
  }

  async createPullRequest(
    ref: RepoRef,
    input: { head: string; base: string; title: string; body: string },
  ): Promise<CreatedItem> {
    this.calls.push(`createPullRequest ${this.key(ref)}@${input.head}`);
    const number = ++this.pullNumber;
    const htmlUrl = `https://github.com/${this.key(ref)}/pull/${number}`;
    const pulls = this.pulls.get(this.key(ref)) ?? [];
    pulls.push({
      number,
      htmlUrl,
      state: 'open',
      headRef: input.head,
      baseRef: input.base,
      baseSha: input.base,
      updatedAt: '',
      body: input.body,
    });
    this.pulls.set(this.key(ref), pulls);
    this.createdPulls.push({ ref, ...input, number });
    return { number, htmlUrl };
  }

  async updatePullRequest(
    ref: RepoRef,
    pr: number,
    input: { body: string },
  ): Promise<void> {
    this.calls.push(`updatePullRequest ${this.key(ref)}#${pr}`);
    const pull = (this.pulls.get(this.key(ref)) ?? []).find(
      (candidate) => candidate.number === pr,
    );
    if (!pull) throw new Error(`Pull request not found: ${pr}`);
    pull.body = input.body;
    this.pullBodyUpdates.push({ ref, pr, body: input.body });
  }

  async createIssue(
    ref: RepoRef,
    input: { title: string; body: string },
  ): Promise<CreatedItem> {
    this.calls.push(`createIssue ${this.key(ref)}:${input.title}`);
    const number = ++this.issueNumber;
    const htmlUrl = `https://github.com/${this.key(ref)}/issues/${number}`;
    this.issues.push({
      number,
      title: input.title,
      body: input.body,
      state: 'open',
      htmlUrl,
    });
    return { number, htmlUrl };
  }

  /** Seeds an existing issue under a fixed number. */
  addIssue(ref: RepoRef, number: number): void {
    this.issueNumber = Math.max(this.issueNumber, number);
    this.issues.push({
      number,
      title: 'Existing issue',
      body: '',
      state: 'open',
      htmlUrl: `https://github.com/${this.key(ref)}/issues/${number}`,
    });
  }

  async getIssue(
    ref: RepoRef,
    issue: number,
  ): Promise<
    { number: number; htmlUrl: string; isPullRequest: boolean } | undefined
  > {
    this.calls.push(`getIssue ${this.key(ref)}#${issue}`);
    const found = this.issues.find((candidate) => candidate.number === issue);
    if (found) {
      return { number: issue, htmlUrl: found.htmlUrl, isPullRequest: false };
    }
    const pull = (this.pulls.get(this.key(ref)) ?? []).find(
      (candidate) => candidate.number === issue,
    );
    return pull && { number: issue, htmlUrl: pull.htmlUrl, isPullRequest: true };
  }

  async commentOnIssue(
    ref: RepoRef,
    issue: number,
    body: string,
  ): Promise<void> {
    this.calls.push(`commentOnIssue ${this.key(ref)}#${issue}`);
    this.issueComments.push({ ref, issue, body });
  }

  async closeIssue(ref: RepoRef, issue: number): Promise<void> {
    this.calls.push(`closeIssue ${this.key(ref)}#${issue}`);
    const found = this.issues.find((candidate) => candidate.number === issue);
    if (!found) throw new Error(`Issue not found: ${issue}`);
    found.state = 'closed';
  }

  async reopenIssue(ref: RepoRef, issue: number): Promise<void> {
    this.calls.push(`reopenIssue ${this.key(ref)}#${issue}`);
    const found = this.issues.find((candidate) => candidate.number === issue);
    if (!found) throw new Error(`Issue not found: ${issue}`);
    found.state = 'open';
  }

  async repoExists(ref: RepoRef): Promise<boolean> {
    this.calls.push(`repoExists ${this.key(ref)}`);
    return this.existingRepos.has(this.key(ref));
  }

  async teamExists(org: string, teamSlug: string): Promise<boolean> {
    this.calls.push(`teamExists ${org}/${teamSlug}`);
    return this.existingTeams.has(`${org}/${teamSlug}`);
  }

  async userIsOrgMember(org: string, username: string): Promise<boolean> {
    this.calls.push(`userIsOrgMember ${org}/${username}`);
    return this.members.has(`${org}/${username}`);
  }

  setOrgPlan(org: string, plan: OrgPlan): void {
    this.orgPlans.set(org, plan);
  }

  async getOrgPlan(org: string): Promise<OrgPlan> {
    this.calls.push(`getOrgPlan ${org}`);
    return this.orgPlans.get(org) ?? 'paid';
  }
}
