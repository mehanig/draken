import { execFile } from 'node:child_process';
import { Router } from 'express';
import { route } from '../routes/http';
import { HttpError } from '../errors';
import { config } from '../config';
import { receive } from '../inbox';
import { logFailure } from '../log';
import { getAuthConfig } from '../auth/middleware';
import { GITHUB_ASK_LABEL, GITHUB_CONNECTOR, GITHUB_LABEL, githubEnabled, githubRepositories, lastCheck, setGithubEnabled } from './github-store';

/** github: an open issue of a repository Factory runs in becomes an Inbox message for that repository, once. It is taken only when it
 * carries the label and was opened by someone who can write to the repository: on a public repository anyone can open
 * an issue, and an issue's text is a request for work on this machine. The issue's title and text are the message;
 * comments are not read. An issue labelled draken-ask starts nothing until the user approves it in the Inbox. Turned on in Settings; checked every two minutes; nothing is written to GitHub. */
const CHECK_MS = 120_000, WRITERS = ['OWNER', 'MEMBER', 'COLLABORATOR'];
let timer: NodeJS.Timeout | undefined, checking = false;

/** The token to read issues with: DRAKEN_GITHUB_TOKEN when set, otherwise the GitHub CLI's sign-in on this machine. */
async function signIn(): Promise<{ token: string; from: string }> {
  if (config.githubToken) return { token: config.githubToken, from: 'The token in DRAKEN_GITHUB_TOKEN' };
  const token = await new Promise<string>(resolve => execFile('gh', ['auth', 'token'], { timeout: 10000 }, (error, stdout) => resolve(error ? '' : stdout.trim())));
  if (!token) throw Error('Not signed in to GitHub. Run “gh auth login” as the server’s user, or set DRAKEN_GITHUB_TOKEN.');
  return { token, from: 'The GitHub CLI’s sign-in on this machine' };
}
interface Issue { number: number; html_url: string; title: string; body: string | null; author_association: string; user: { login: string } | null; pull_request?: unknown }

/** Deliver every matching open issue that has no message yet. A repeated delivery of the same issue creates nothing. */
export async function checkGithub(fetchIssues = issues): Promise<void> {
  if (checking || !githubEnabled()) return;
  checking = true; lastCheck.at = new Date().toISOString(); lastCheck.problem = undefined; lastCheck.delivered = 0;
  try {
    const repositories = githubRepositories();
    if (!repositories.length) throw Error('No repository has a GitHub address. Give one in Settings → Repositories.');
    const sender = getAuthConfig()?.username || 'local', problems: string[] = [];
    for (const repository of repositories) {
      // One repository that cannot be read does not stop the others.
      try {
        // An issue with both labels waits for approval: its message is made by the first pass, and the second makes no other.
        for (const label of [GITHUB_ASK_LABEL, GITHUB_LABEL]) for (const issue of await fetchIssues(repository.name, label)) {
          if (issue.pull_request || !WRITERS.includes(issue.author_association)) continue;
          const before = lastCheck.delivered!;
          receive({ connector: GITHUB_CONNECTOR, sourceRef: issue.html_url, sender, title: issue.title.slice(0, 200), request: (issue.body?.trim() || issue.title).slice(0, 20000), repository: repository.path, ...(label === GITHUB_ASK_LABEL ? { needsApproval: true } : {}),
            context: `GitHub issue #${issue.number} of ${repository.name}, opened by ${issue.user?.login || 'unknown'}: ${issue.html_url}` }, () => { lastCheck.delivered = before + 1; });
        }
      } catch (error) { problems.push(error instanceof Error ? error.message : String(error)); logFailure('GitHub issues could not be checked', { repository: repository.name }, error); }
    }
    if (problems.length) lastCheck.problem = [...new Set(problems)].join(' ');
  } catch (error) { lastCheck.problem = error instanceof Error ? error.message : String(error); logFailure('GitHub issues could not be checked', {}, error); }
  finally { checking = false; }
}
async function issues(repository: string, label: string): Promise<Issue[]> {
  const { token, from } = await signIn(); lastCheck.signIn = from;
  const response = await fetch(`https://api.github.com/repos/${repository}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=50&sort=created&direction=asc`,
    { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw Error(`GitHub answered ${response.status} for the issues of ${repository}.`);
  return await response.json() as Issue[];
}
export function startGithub(): void {
  const check = () => void checkGithub();
  check(); timer = setInterval(check, CHECK_MS); timer.unref();
}
export function stopGithub(): void { clearInterval(timer); timer = undefined; }

const router = Router();
router.post('/', route((req, res) => {
  if (typeof req.body?.enabled !== 'boolean') throw new HttpError(400, 'Say whether the connector is on.');
  setGithubEnabled(req.body.enabled);
  // Turning it on looks at once; the answer does not wait for GitHub.
  if (req.body.enabled) void checkGithub();
  res.status(204).end();
}));
export default router;
