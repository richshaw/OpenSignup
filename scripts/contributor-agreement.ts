/**
 * Checks that everyone whose work is in a pull request has agreed to
 * CONTRIBUTOR-AGREEMENT.md, asks those who haven't, and keeps the list of who
 * has. Run by .github/workflows/contributor-agreement.yml.
 *
 * The person who opened the pull request agrees by ticking the box in its
 * description. Only they and people who can write to the repository can edit
 * that, so a tick counts only when it's theirs: the event says who made the
 * edit, and nothing later does. Anyone else with a commit in the pull request
 * agrees in a comment.
 *
 * Each agreement is saved in agreements.json on a branch of its own, with the
 * version agreed to and a link to its exact text, so editing the description
 * or deleting the comment later changes nothing. The result is a commit status
 * rather than the workflow's own, since a run started by a comment doesn't
 * show on the pull request.
 *
 * It runs with a token that can write to the repository, on events a stranger
 * can cause, so it never runs or checks out anything from the pull request,
 * and it has no dependencies: Node runs this file as it is, so it has to stay
 * TypeScript that Node can strip the types from.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SENTENCE = 'I agree to the Contributor Agreement';
const STATUS = 'Contributor Agreement';
const COMMENT_MARK = '<!-- contributor-agreement -->';
const LIST_BRANCH = 'contributor-agreements';
const LIST_FILE = 'agreements.json';

/** GitHub accounts and addresses that AI tools commit as. They have nothing to agree to. */
const TOOL_ACCOUNT_IDS: ReadonlySet<number> = new Set([81847]); // claude
const TOOL_EMAILS: ReadonlySet<string> = new Set([
  'noreply@anthropic.com',
  'cursoragent@cursor.com',
]);

export type Account = { id: number; login: string; type?: string };

export type PullRequest = {
  number: number;
  html_url: string;
  body: string | null;
  commits: number;
  updated_at: string;
  user: Account;
  head: { sha: string };
  base: { repo: { full_name: string; owner: Account } };
};

export type Commit = {
  author: Account | null;
  commit: { message: string; author: { name: string; email: string } | null };
};

export type Agreement = {
  id: number;
  login: string;
  version: string;
  agreedAt: string;
  /** The pull request with the ticked box, or the comment. */
  where: string;
  /** The agreement's text as it was then. */
  text: string;
};

/** Someone agreeing in the event that started this run. */
type JustAgreed = Pick<Agreement, 'id' | 'login' | 'agreedAt' | 'where'>;

export type GitHubEvent = {
  action?: string;
  sender: Account;
  pull_request?: PullRequest;
  changes?: { body?: { from: string | null } };
  issue?: { number: number };
  comment?: { html_url: string; body: string; created_at: string; user: Account };
};

/** Sends a request to the GitHub API. A 404 on a read is null; any other failure throws. */
export type GitHub = <T>(method: string, path: string, body?: unknown) => Promise<T | null>;

export class GitHubError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Whether a line says the sentence and nothing else, however it's typed. */
function saysIt(line: string): boolean {
  const words = line
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/\.(?!\d)/g, '')
    .trim();
  return /^i agree to the (opensignup )?contributor agreement( version [\d.]+)?$/.test(words);
}

/** Whether a comment agrees: one of its lines is the sentence, not a quote of someone else's. */
export function commentAgrees(body: string): boolean {
  return body.split(/\r?\n/).some((line) => !line.trimStart().startsWith('>') && saysIt(line));
}

/** The text GitHub shows: comments left out, and one never closed runs to the end. */
function shownPart(markdown: string): string {
  const [start = '', ...afterOpenings] = markdown.split('<!--');
  return start + afterOpenings.map((text) => text.split('-->').slice(1).join('-->')).join('');
}

/** Whether a pull request's description has the box, ticked, where people can see it. */
export function boxTicked(body: string | null | undefined): boolean {
  return shownPart(body ?? '')
    .split(/\r?\n/)
    .some((line) => {
      const ticked = /^\s*[-*+]\s+\[[xX]\]\s+(.*)$/.exec(line);
      return ticked?.[1] !== undefined && saysIt(ticked[1]);
    });
}

/** The version the agreement's own text gives. */
export function versionOf(agreement: string): string {
  const version = /^Version (\d+(?:\.\d+)*)\b/m.exec(agreement)?.[1];
  if (!version) throw new Error('CONTRIBUTOR-AGREEMENT.md has no "Version <number>" line');
  return version;
}

/** Who this event shows agreeing, if anyone. */
export function justAgreed(event: GitHubEvent): JustAgreed | null {
  const { pull_request: pr, comment, sender } = event;
  if (comment) {
    if (event.action !== 'created' || !commentAgrees(comment.body)) return null;
    const { id, login } = comment.user;
    return { id, login, agreedAt: comment.created_at, where: comment.html_url };
  }
  if (!pr || sender.id !== pr.user.id || !boxTicked(pr.body)) return null;
  // An edit has to be the one that ticked it: the box may have been ticked by
  // a maintainer before.
  const ticks =
    event.action === 'opened' ||
    (event.action === 'edited' && event.changes?.body && !boxTicked(event.changes.body.from));
  if (!ticks) return null;
  const { id, login } = pr.user;
  return { id, login, agreedAt: pr.updated_at, where: pr.html_url };
}

/**
 * Whose work a pull request has: whoever opened it, each commit's author, and
 * each co-author named in a commit's message. The repository's owner, bots and
 * AI tools are left out. `unknown` holds the names of people whose commit
 * email leads to no GitHub account, who can't be asked until it does.
 */
export function whoseWork(
  pr: PullRequest,
  commits: Commit[],
): { people: Account[]; unknown: string[] } {
  const people = new Map<string, Account>();
  const unknown = new Set<string>();
  const accountByEmail = new Map<string, Account>();
  const owner = pr.base.repo.owner;

  const add = (account: Account) => {
    const isOwner = account.id === owner.id || sameLogin(account, owner);
    if (isOwner || account.type === 'Bot' || account.login.endsWith('[bot]')) return;
    if (TOOL_ACCOUNT_IDS.has(account.id)) return;
    const login = account.login.toLowerCase();
    // An account known by its number beats one known only by its login.
    if (!people.get(login)?.id) people.set(login, account);
  };

  add(pr.user);
  for (const { author, commit } of commits) {
    const email = commit.author?.email.toLowerCase();
    if (author) {
      if (email) accountByEmail.set(email, author);
      add(author);
    } else if (!email || !TOOL_EMAILS.has(email)) {
      unknown.add(commit.author?.name ?? 'Someone');
    }
  }
  for (const { commit } of commits) {
    for (const [, name, address] of commit.message.matchAll(
      /^co-authored-by:\s*(.*?)\s*<([^>\n]*)>/gim,
    )) {
      const email = (address ?? '').trim().toLowerCase();
      if (TOOL_EMAILS.has(email)) continue;
      const account = accountByEmail.get(email) ?? accountOfNoreply(email);
      if (account) add(account);
      else unknown.add(name || 'Someone');
    }
  }
  return { people: [...people.values()], unknown: [...unknown] };
}

/** The account in one of GitHub's own private commit addresses. Older ones have no number (0 here). */
function accountOfNoreply(email: string): Account | null {
  const match = /^(?:(\d+)\+)?([^@+]+)@users\.noreply\.github\.com$/.exec(email);
  return match?.[2] ? { id: Number(match[1] ?? 0), login: match[2] } : null;
}

function sameLogin(a: Account, b: Account): boolean {
  return a.login.toLowerCase() === b.login.toLowerCase();
}

/** Whether `account` has agreed to `version`. Goes by number, since a login can change hands. */
function hasAgreed(list: Agreement[], account: Account, version: string): boolean {
  return list.some(
    (agreement) =>
      agreement.version === version &&
      (account.id ? agreement.id === account.id : sameLogin(agreement, account)),
  );
}

/** A name from a commit, made safe to print: it can hold any text, a mention included. */
function printed(name: string): string {
  return `\`${
    name
      .replace(/[`\s]+/g, ' ')
      .trim()
      .slice(0, 60) || 'Someone'
  }\``;
}

/** What the comment on the pull request says while someone has still to agree. */
export function requestText(
  pr: PullRequest,
  missing: Account[],
  unknown: string[],
  agreementUrl: string,
): string {
  const lines = missing.map((account) => {
    // Only whoever opened the pull request is mentioned. Anyone can put
    // someone else's address on a commit, which shouldn't notify them.
    if (account.id !== pr.user.id) {
      return `- ${printed(account.login)}: comment here with the words "${SENTENCE}".`;
    }
    if (boxTicked(pr.body)) {
      return `- @${account.login}: the box is ticked, but I didn't see you tick it. Untick it, save, then tick it again.`;
    }
    return [
      `- @${account.login}: edit this pull request's description and tick **${SENTENCE}**. If the box isn't there, add this line:`,
      '',
      '  ```markdown',
      `  - [x] ${SENTENCE.replace('Contributor Agreement', `[Contributor Agreement](${agreementUrl})`)}`,
      '  ```',
    ].join('\n');
  });
  for (const name of unknown) {
    lines.push(
      `- ${printed(name)} is on a commit, but their email there isn't linked to a GitHub account, so I can't tell who to ask. ` +
        '[Add the email to the account](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/adding-an-email-address-to-your-github-account) or correct the commit. ' +
        `Then push, or comment "Check the ${STATUS}".`,
    );
  }
  return [
    COMMENT_MARK,
    `Thanks for your work on this! Before it can be merged, everyone who wrote part of it agrees to the [Contributor Agreement](${agreementUrl}). You do this once, and you keep your copyright.`,
    '',
    ...lines,
    '',
    'Your username, the date and a link to where you agreed go in a public list in this repository.',
  ].join('\n');
}

const THANKS = `${COMMENT_MARK}\nEveryone who wrote part of this has agreed to the Contributor Agreement. Thank you!`;

type StoredList = { list: Agreement[]; sha: string | null };

async function readList(github: GitHub, repo: string): Promise<StoredList> {
  const file = await github<{ content: string; sha: string }>(
    'GET',
    `/repos/${repo}/contents/${LIST_FILE}?ref=${LIST_BRANCH}`,
  );
  if (!file) return { list: [], sha: null };
  const list = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')) as Agreement[];
  return { list, sha: file.sha };
}

/** Adds one agreement to the list, reading it again when another run got there first. */
async function record(github: GitHub, repo: string, agreement: Agreement): Promise<void> {
  const message = `Record that ${agreement.login} agreed to version ${agreement.version}`;
  for (let attempt = 1; ; attempt += 1) {
    const { list, sha } = await readList(github, repo);
    if (hasAgreed(list, agreement, agreement.version)) return;
    const text = `${JSON.stringify([...list, agreement], null, 2)}\n`;
    try {
      if (sha) {
        await github('PUT', `/repos/${repo}/contents/${LIST_FILE}`, {
          message,
          branch: LIST_BRANCH,
          sha,
          content: Buffer.from(text).toString('base64'),
        });
      } else {
        await startList(github, repo, message, text);
      }
      return;
    } catch (error) {
      // 409: the file has changed since it was read. 422: the branch has been
      // made since.
      const lost = error instanceof GitHubError && [409, 422].includes(error.status);
      if (!lost || attempt === 5) throw error;
    }
  }
}

/** Makes the list's branch, with no history in common with the code's. */
async function startList(
  github: GitHub,
  repo: string,
  message: string,
  content: string,
): Promise<void> {
  const tree = await github<{ sha: string }>('POST', `/repos/${repo}/git/trees`, {
    tree: [{ path: LIST_FILE, mode: '100644', type: 'blob', content }],
  });
  const commit = await github<{ sha: string }>('POST', `/repos/${repo}/git/commits`, {
    message,
    tree: tree?.sha,
    parents: [],
  });
  await github('POST', `/repos/${repo}/git/refs`, {
    ref: `refs/heads/${LIST_BRANCH}`,
    sha: commit?.sha,
  });
}

async function readAll<T>(github: GitHub, path: string): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; ; page += 1) {
    const separator = path.includes('?') ? '&' : '?';
    const items = await github<T[]>('GET', `${path}${separator}per_page=100&page=${page}`);
    all.push(...(items ?? []));
    if (!items || items.length < 100) return all;
  }
}

/** Sets one pull request's status, and asks for or acknowledges the agreements. */
async function checkPullRequest(
  github: GitHub,
  repo: string,
  number: number,
  version: string,
  agreementUrl: string,
): Promise<void> {
  const pr = await github<PullRequest>('GET', `/repos/${repo}/pulls/${number}`);
  if (!pr) throw new Error(`No pull request ${number}`);
  const commits = await readAll<Commit>(github, `/repos/${repo}/pulls/${number}/commits`);
  // GitHub lists at most 250. The rest could be anyone's.
  if (commits.length < pr.commits) {
    throw new Error(`Read ${commits.length} of the ${pr.commits} commits in ${number}`);
  }

  const { list } = await readList(github, repo);
  const { people, unknown } = whoseWork(pr, commits);
  const missing = people.filter((account) => !hasAgreed(list, account, version));
  const waiting = missing.length + unknown.length;

  const comments = await readAll<{ id: number; body: string; user: Account }>(
    github,
    `/repos/${repo}/issues/${number}/comments`,
  );
  const ours = comments.find(
    ({ body, user }) => user.login === 'github-actions[bot]' && body.startsWith(COMMENT_MARK),
  );
  const text = waiting ? requestText(pr, missing, unknown, agreementUrl) : THANKS;
  if (ours) {
    if (ours.body !== text) {
      await github('PATCH', `/repos/${repo}/issues/comments/${ours.id}`, { body: text });
    }
  } else if (waiting) {
    await github('POST', `/repos/${repo}/issues/${number}/comments`, { body: text });
  }

  await github('POST', `/repos/${repo}/statuses/${pr.head.sha}`, {
    context: STATUS,
    // Pending holds a merge back as well as a failure would, and says what's true.
    state: waiting ? 'pending' : 'success',
    description: waiting
      ? `Waiting for ${waiting} ${waiting === 1 ? 'person' : 'people'} to agree`
      : 'Everyone has agreed',
    target_url: agreementUrl,
  });
}

/** Handles one event. With no pull request in it (a run by hand), checks every open one. */
export async function run(
  github: GitHub,
  event: GitHubEvent,
  repo: string,
  agreement: { text: string; commit: string },
): Promise<void> {
  const version = versionOf(agreement.text);
  const urlAt = (ref: string) => `https://github.com/${repo}/blob/${ref}/CONTRIBUTOR-AGREEMENT.md`;
  const number = event.pull_request?.number ?? event.issue?.number;

  const agreed = justAgreed(event);
  if (agreed) {
    await record(github, repo, { ...agreed, version, text: urlAt(agreement.commit) });
  }

  // Someone who has just agreed has done so for all their pull requests.
  const numbers = new Set(number ? [number] : []);
  if (agreed || !number) {
    const open = await readAll<PullRequest>(github, `/repos/${repo}/pulls?state=open`);
    for (const pr of open) if (!agreed || pr.user.id === agreed.id) numbers.add(pr.number);
  }
  for (const each of numbers) await checkPullRequest(github, repo, each, version, urlAt('main'));
}

function githubWith(token: string): GitHub {
  return async <T>(method: string, path: string, body?: unknown) => {
    const response = await fetch(`https://api.github.com${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (response.status === 404 && method === 'GET') return null;
    if (!response.ok) {
      throw new GitHubError(response.status, `${method} ${path} answered ${response.status}`);
    }
    return (await response.json()) as T;
  };
}

function fromEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await run(
    githubWith(fromEnv('GITHUB_TOKEN')),
    JSON.parse(readFileSync(fromEnv('GITHUB_EVENT_PATH'), 'utf8')) as GitHubEvent,
    fromEnv('GITHUB_REPOSITORY'),
    { text: readFileSync('CONTRIBUTOR-AGREEMENT.md', 'utf8'), commit: fromEnv('GITHUB_SHA') },
  );
}
