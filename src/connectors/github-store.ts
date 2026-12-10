import { getDb } from '../db/schema';
import { config } from '../config';

/** What the GitHub connector saves and reports. No Inbox imports, so the connector list can read it. */
export const GITHUB_CONNECTOR = 'github';
/** An issue is taken only when it carries this label. Only people who may write to the repository can set labels. */
export const GITHUB_LABEL = 'draken';
const KEY = 'github_connector';

/** owner/name of the repository Factory works in, from its configured GitHub address. */
export function githubRepository(): string | null {
  return /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(config.workspaceRemote)?.[1] || null;
}
export const githubEnabled = () => (getDb().prepare('SELECT value FROM sync_settings WHERE key=?').get(KEY) as { value: string } | undefined)?.value === 'on';
export function setGithubEnabled(on: boolean): void {
  getDb().prepare('INSERT INTO sync_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(KEY, on ? 'on' : 'off');
}
/** The latest check, kept while the server runs: which sign-in was used and what it found. */
export const lastCheck: { at?: string; signIn?: string; problem?: string; delivered?: number } = {};
export function githubSettings(): { enabled: boolean; settings: { label: string; value: string }[] } {
  const repository = githubRepository(), enabled = githubEnabled();
  return { enabled, settings: [
    { label: 'State', value: enabled ? 'On: checked every two minutes' : 'Off' },
    { label: 'Repository', value: repository || 'Not set: DRAKEN_WORKSPACE_REMOTE must be the repository’s GitHub address.' },
    { label: 'Takes', value: `Open issues labelled “${GITHUB_LABEL}” that were opened by someone who can write to the repository` },
    ...(lastCheck.signIn ? [{ label: 'Sign-in', value: lastCheck.signIn }] : []),
    ...(enabled && lastCheck.at ? [{ label: 'Last check', value: lastCheck.problem ? `${lastCheck.at}: ${lastCheck.problem}` : `${lastCheck.at}: ${lastCheck.delivered ? `${lastCheck.delivered} new` : 'nothing new'}` }] : []),
  ] };
}
