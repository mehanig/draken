import { execFileSync } from 'node:child_process';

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
