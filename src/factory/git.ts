import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/** Read-only git in a repository; '' when the command fails. */
export function git(repository: string, args: string[], maxBuffer = 20_000_000): string {
  try { return execFileSync('git', ['-C', repository, ...args], { encoding: 'utf8', timeout: 15000, maxBuffer, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; }
}
/** Whether a git command succeeds (for checks that answer only with their exit code). */
export function gitSucceeds(repository: string, args: string[]): boolean {
  try { execFileSync('git', ['-C', repository, ...args], { stdio: 'ignore', timeout: 15000 }); return true; } catch { return false; }
}
/** The branch work starts from when none is named: the remote's default branch, else the checked-out one. */
export function defaultBranch(repository: string): string {
  return git(repository, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).trim().replace(/^origin\//, '') || git(repository, ['branch', '--show-current']).trim();
}

/** Get a branch from the repository's address and name the commit it is at there (origin/<branch>), so work starts from what is
 * published and not from what this machine's folder last saw. `envFile` is the repository's credentials file (KEY=VALUE lines),
 * used for this one command. Without an address, or when the branch cannot be got, the folder's own branch is named. */
export function publishedBranch(repository: { path: string; remote: string; envFile: string }, branch: string): string {
  if (!repository.remote) return branch;
  let credentials: Record<string, string> = {};
  try { credentials = Object.fromEntries(readFileSync(repository.envFile, 'utf8').split('\n').filter(line => /^[A-Za-z_][A-Za-z0-9_]*=/.test(line)).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])); } catch { /* no credentials file: a public address needs none */ }
  try {
    execFileSync('git', ['-C', repository.path, 'fetch', '--quiet', repository.remote, `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { stdio: 'ignore', timeout: 120000, env: { ...process.env, ...credentials, GIT_TERMINAL_PROMPT: '0' } });
    return `origin/${branch}`;
  } catch { return gitSucceeds(repository.path, ['rev-parse', '--verify', '--quiet', `${branch}^{commit}`]) ? branch : `origin/${branch}`; }
}
