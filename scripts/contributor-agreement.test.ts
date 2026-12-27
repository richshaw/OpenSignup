import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  type Account,
  type Agreement,
  boxTicked,
  commentAgrees,
  type Commit,
  type GitHub,
  GitHubError,
  type GitHubEvent,
  justAgreed,
  type PullRequest,
  requestText,
  run,
  versionOf,
  whoseWork,
} from './contributor-agreement';

const OWNER: Account = { id: 1, login: 'owner', type: 'User' };
const PAT: Account = { id: 20, login: 'pat', type: 'User' };
const SAM: Account = { id: 30, login: 'sam', type: 'User' };
const REPO = 'owner/app';
const AGREEMENT = { text: '# Agreement\n\nVersion 1.0, a day\n', commit: 'abc123' };
const TICKED = '- [x] I agree to the [Contributor Agreement](https://example.com/a.md)';
const UNTICKED = TICKED.replace('[x]', '[ ]');

function pullRequest(over: Partial<PullRequest> = {}): PullRequest {
  return {
    number: 7,
    html_url: 'https://github.com/owner/app/pull/7',
    body: UNTICKED,
    commits: 1,
    updated_at: '2027-01-02T03:04:05Z',
    user: PAT,
    head: { sha: 'head7' },
    base: { repo: { full_name: REPO, owner: OWNER } },
    ...over,
  };
}

function commit(author: Account | null, message = 'Fix it', email = 'pat@example.com'): Commit {
  return { author, commit: { message, author: { name: 'Pat Example', email } } };
}

describe('the words that agree', () => {
  it.each([
    'I agree to the Contributor Agreement',
    'i agree to the contributor agreement.',
    '"I agree to the Contributor Agreement"',
    '**I agree to the [Contributor Agreement](https://example.com)**',
    'I agree to the OpenSignup Contributor Agreement, version 1.0.',
    'Sorry, missed this!\r\n\r\nI agree to the Contributor Agreement\r\n',
  ])('takes %j in a comment', (body) => {
    expect(commentAgrees(body)).toBe(true);
  });

  it.each([
    'Do I agree to the Contributor Agreement by default?',
    "I don't agree to the Contributor Agreement",
    'I agree to the Contributor Agreement if point 3 goes',
    '> I agree to the Contributor Agreement',
    'I agree',
    '',
  ])('does not take %j', (body) => {
    expect(commentAgrees(body)).toBe(false);
  });

  it('reads the box only when it is ticked', () => {
    expect(boxTicked(`What it does\r\n\r\n${TICKED}\r\n`)).toBe(true);
    expect(boxTicked('* [X] I agree to the Contributor Agreement')).toBe(true);
    expect(boxTicked(UNTICKED)).toBe(false);
    expect(boxTicked(`<!-- ${TICKED} -->`)).toBe(false);
    expect(boxTicked(`<!--\n${TICKED}\n-->`)).toBe(false);
    expect(boxTicked(`<!-- never closed\n${TICKED}`)).toBe(false);
    expect(boxTicked(`<!-- one --> <!-- two -->\n${TICKED}\n<!-- three -->`)).toBe(true);
    expect(boxTicked('- [x] I ran the tests')).toBe(false);
    expect(boxTicked(null)).toBe(false);
  });

  it("reads the box in this repo's pull request form, and its agreement's version", () => {
    const root = path.resolve(__dirname, '..');
    const form = readFileSync(path.join(root, '.github/pull_request_template.md'), 'utf8');
    expect(boxTicked(form)).toBe(false);
    expect(boxTicked(form.replace('- [ ]', '- [x]'))).toBe(true);
    const agreement = readFileSync(path.join(root, 'CONTRIBUTOR-AGREEMENT.md'), 'utf8');
    expect(versionOf(agreement)).toMatch(/^\d+\.\d+$/);
  });
});

describe('justAgreed', () => {
  const pr = pullRequest({ body: TICKED });
  const agreed = { id: 20, login: 'pat', agreedAt: pr.updated_at, where: pr.html_url };

  it('takes a box ticked by whoever opened the pull request', () => {
    expect(justAgreed({ action: 'opened', sender: PAT, pull_request: pr })).toEqual(agreed);
    const changes = { body: { from: UNTICKED } };
    expect(justAgreed({ action: 'edited', sender: PAT, pull_request: pr, changes })).toEqual(
      agreed,
    );
  });

  it('leaves a box someone else ticked, or that was ticked before this edit', () => {
    const edit = { action: 'edited', pull_request: pr };
    const changes = { body: { from: UNTICKED } };
    expect(justAgreed({ ...edit, sender: OWNER, changes })).toBeNull();
    expect(justAgreed({ ...edit, sender: PAT, changes: { body: { from: TICKED } } })).toBeNull();
    // A new title changes no body.
    expect(justAgreed({ ...edit, sender: PAT, changes: {} })).toBeNull();
    expect(justAgreed({ action: 'synchronize', sender: PAT, pull_request: pr })).toBeNull();
  });

  it('takes a comment as its writer agreeing', () => {
    const comment = {
      html_url: 'https://github.com/owner/app/pull/7#issuecomment-1',
      body: 'I agree to the Contributor Agreement',
      created_at: '2027-01-03T00:00:00Z',
      user: SAM,
    };
    expect(justAgreed({ action: 'created', sender: SAM, issue: { number: 7 }, comment })).toEqual({
      id: 30,
      login: 'sam',
      agreedAt: comment.created_at,
      where: comment.html_url,
    });
  });
});

describe('whoseWork', () => {
  const logins = (commits: Commit[], pr = pullRequest()) => {
    const { people, unknown } = whoseWork(pr, commits);
    return { people: people.map((p) => p.login), unknown };
  };

  it('lists the opener, commit authors and co-authors, each once', () => {
    const message =
      'Fix\n\nCo-authored-by: Sam <30+sam@users.noreply.github.com>\n' +
      'Co-Authored-By: Lee <lee@users.noreply.github.com>\n' +
      'Co-authored-by: Pat Example <pat@example.com>';
    expect(logins([commit(PAT), commit(SAM, message, 'sam@example.com')])).toEqual({
      people: ['pat', 'sam', 'lee'],
      unknown: [],
    });
  });

  it('leaves out the owner, bots and AI tools', () => {
    const message = 'Fix\n\nCo-authored-by: Claude <noreply@anthropic.com>';
    const bot = { id: 5, login: 'dependabot[bot]', type: 'Bot' };
    const tool = { id: 81847, login: 'claude', type: 'User' };
    expect(
      logins([commit(OWNER, message), commit(bot), commit(tool)], pullRequest({ user: OWNER })),
    ).toEqual({ people: [], unknown: [] });
  });

  it('names people whose email leads to no account', () => {
    const message = 'Fix\n\nCo-authored-by: Kim Example <kim@example.com>';
    expect(logins([commit(null, message)])).toEqual({
      people: ['pat'],
      unknown: ['Pat Example', 'Kim Example'],
    });
  });
});

describe('requestText', () => {
  it('mentions only the opener, and prints any other name as plain text', () => {
    const text = requestText(pullRequest(), [PAT, SAM], ['@everyone `x`\n# Hi'], 'https://x.test');
    expect(text.match(/@[\w-]+/g)).toEqual(['@pat', '@everyone']);
    expect(text).toContain('- `@everyone x # Hi` is on a commit');
    expect(text).toContain('- `sam`: comment here');
  });

  it('says what to do about a tick nobody saw them make', () => {
    const text = requestText(pullRequest({ body: TICKED }), [PAT], [], 'https://x.test');
    expect(text).toContain('Untick it, save, then tick it again');
  });
});

/** A stand-in for GitHub: one repository's pull requests, comments, statuses and list. */
class FakeGitHub {
  pulls = new Map<number, { pr: PullRequest; commits: Commit[] }>();
  comments: { id: number; issue: number; body: string; user: Account }[] = [];
  statuses: { sha: string; state: string; description: string }[] = [];
  list: Agreement[] | null = null;
  version = 0;
  /** Runs once, just before the next write to the list, as another run would. */
  beforeWrite: (() => void) | null = null;

  add(pr: PullRequest, commits: Commit[] = [commit(pr.user)]) {
    this.pulls.set(pr.number, { pr: { ...pr, commits: commits.length }, commits });
  }

  status(sha: string) {
    return this.statuses.filter((status) => status.sha === sha).at(-1);
  }

  api: GitHub = async <T>(method: string, url: string, body?: unknown) =>
    this.answer(method, url.replace(`/repos/${REPO}`, ''), body as never) as T | null;

  private interrupt() {
    const other = this.beforeWrite;
    this.beforeWrite = null;
    other?.();
  }

  private answer(method: string, url: string, body: Record<string, never>): unknown {
    const [route = '', query] = url.split('?');
    const paged = <T>(items: T[]) => (query?.includes('page=1') ? items : []);
    const number = Number(/\/(\d+)/.exec(route)?.[1]);
    switch (`${method} ${route.replace(/\d+/, 'N').replace(/statuses\/.*/, 'statuses')}`) {
      case 'GET /pulls':
        return paged([...this.pulls.values()].map(({ pr }) => pr));
      case 'GET /pulls/N':
        return this.pulls.get(number)?.pr ?? null;
      case 'GET /pulls/N/commits':
        return paged(this.pulls.get(number)?.commits ?? []);
      case 'GET /issues/N/comments':
        return paged(this.comments.filter((comment) => comment.issue === number));
      case 'POST /issues/N/comments': {
        const user = { id: 9, login: 'github-actions[bot]', type: 'Bot' };
        const id = this.comments.length + 1;
        this.comments.push({ id, issue: number, body: body.body ?? '', user });
        return {};
      }
      case 'PATCH /issues/comments/N': {
        const comment = this.comments.find(({ id }) => id === number);
        if (comment) comment.body = body.body ?? '';
        return {};
      }
      case 'POST /statuses': {
        const { state = '', description = '' } = body;
        this.statuses.push({ sha: route.slice('/statuses/'.length), state, description });
        return {};
      }
      case 'GET /contents/agreements.json': {
        if (!this.list) return null;
        const content = Buffer.from(JSON.stringify(this.list)).toString('base64');
        return { content, sha: `v${this.version}` };
      }
      case 'PUT /contents/agreements.json':
        this.interrupt();
        if (body.sha !== `v${this.version}`) throw new GitHubError(409, 'changed');
        this.save(Buffer.from(body.content ?? '', 'base64').toString());
        return {};
      case 'POST /git/trees':
        return { sha: (body.tree as unknown as { content: string }[])[0]?.content };
      case 'POST /git/commits':
        return { sha: body.tree };
      case 'POST /git/refs':
        this.interrupt();
        if (this.list) throw new GitHubError(422, 'exists');
        this.save(body.sha ?? '');
        return {};
      default:
        throw new Error(`The stand-in has no ${method} ${url}`);
    }
  }

  save(text: string) {
    this.list = JSON.parse(text) as Agreement[];
    this.version += 1;
  }
}

describe('run', () => {
  let github: FakeGitHub;
  const handle = (event: GitHubEvent, agreement = AGREEMENT) =>
    run(github.api, event, REPO, agreement);
  const opened = (pr: PullRequest): GitHubEvent => ({
    action: 'opened',
    sender: pr.user,
    pull_request: pr,
  });
  const says = (user: Account, issue = 7): GitHubEvent => ({
    action: 'created',
    sender: user,
    issue: { number: issue },
    comment: {
      html_url: `https://github.com/owner/app/pull/${issue}#issuecomment-1`,
      body: 'I agree to the Contributor Agreement',
      created_at: '2027-01-03T00:00:00Z',
      user,
    },
  });
  const agreement = (user: Account, version = '1.0'): Agreement => ({
    id: user.id,
    login: user.login,
    version,
    agreedAt: '2027-01-01T00:00:00Z',
    where: 'https://github.com/owner/app/pull/1',
    text: 'https://github.com/owner/app/blob/abc/CONTRIBUTOR-AGREEMENT.md',
  });

  beforeEach(() => {
    github = new FakeGitHub();
  });

  it('asks, then saves the tick, thanks them once and lets the merge through', async () => {
    const pr = pullRequest();
    github.add(pr);
    await handle(opened(pr));
    expect(github.status('head7')).toMatchObject({
      state: 'pending',
      description: 'Waiting for 1 person to agree',
    });
    expect(github.comments).toHaveLength(1);
    expect(github.list).toBeNull();

    const ticked = pullRequest({ body: TICKED });
    github.add(ticked);
    await handle({
      action: 'edited',
      sender: PAT,
      pull_request: ticked,
      changes: { body: { from: UNTICKED } },
    });
    expect(github.list).toEqual([
      {
        id: 20,
        login: 'pat',
        version: '1.0',
        agreedAt: ticked.updated_at,
        where: ticked.html_url,
        text: 'https://github.com/owner/app/blob/abc123/CONTRIBUTOR-AGREEMENT.md',
      },
    ]);
    expect(github.status('head7')?.state).toBe('success');
    expect(github.comments).toHaveLength(1);
    expect(github.comments[0]?.body).toContain('Thank you!');
  });

  it('keeps the agreement when the box is unticked later', async () => {
    github.list = [agreement(PAT)];
    const pr = pullRequest();
    github.add(pr);
    await handle({
      action: 'edited',
      sender: PAT,
      pull_request: pr,
      changes: { body: { from: TICKED } },
    });
    expect(github.status('head7')?.state).toBe('success');
    expect(github.comments).toEqual([]);
  });

  it('waits for everyone with a commit, and hears the others in a comment', async () => {
    github.list = [agreement(PAT)];
    const pr = pullRequest();
    github.add(pr, [commit(PAT), commit(SAM, 'Fix', 'sam@example.com')]);
    await handle(opened(pr));
    expect(github.status('head7')?.state).toBe('pending');
    await handle(says(SAM));
    expect(github.list.map(({ login }) => login)).toEqual(['pat', 'sam']);
    expect(github.status('head7')?.state).toBe('success');
  });

  it("someone else's agreement does not count for the opener", async () => {
    github.add(pullRequest());
    await handle(says(SAM));
    expect(github.status('head7')?.state).toBe('pending');
  });

  it('settles every open pull request of the person who agreed', async () => {
    github.add(pullRequest());
    github.add(pullRequest({ number: 8, head: { sha: 'head8' } }));
    github.add(pullRequest({ number: 9, head: { sha: 'head9' }, user: SAM }));
    await handle(says(PAT));
    expect(github.status('head7')?.state).toBe('success');
    expect(github.status('head8')?.state).toBe('success');
    expect(github.status('head9')).toBeUndefined();
  });

  it('asks again for a new version, and goes by account number, not login', async () => {
    github.list = [agreement(PAT)];
    const pr = pullRequest();
    github.add(pr);
    await handle(opened(pr), { ...AGREEMENT, text: 'Version 2.0, later' });
    expect(github.status('head7')?.state).toBe('pending');

    github.list = [agreement({ id: 99, login: 'pat' })];
    await handle(opened(pr));
    expect(github.status('head7')?.state).toBe('pending');
  });

  it.each([
    ['has no list yet', null],
    ['has a list', []],
  ])('loses nobody when two people agree at once and the repository %s', async (_, list) => {
    github.list = list;
    github.add(pullRequest());
    github.beforeWrite = () => github.save(JSON.stringify([agreement(SAM)]));
    await handle(says(PAT));
    expect(github.list?.map(({ login }) => login)).toEqual(['sam', 'pat']);
  });

  it('checks every open pull request when run by hand', async () => {
    github.add(pullRequest());
    github.add(pullRequest({ number: 8, head: { sha: 'head8' }, user: OWNER }));
    await handle({ sender: OWNER });
    expect(github.status('head7')?.state).toBe('pending');
    expect(github.status('head8')?.state).toBe('success');
  });

  it('stops, with no status, when it cannot read every commit', async () => {
    github.add(pullRequest());
    const stored = github.pulls.get(7);
    if (stored) stored.pr.commits = 300;
    await expect(handle(opened(pullRequest()))).rejects.toThrow('1 of the 300 commits');
    expect(github.statuses).toEqual([]);
  });
});
