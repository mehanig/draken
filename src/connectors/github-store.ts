import { getDb } from '../db/schema';
import { listRepositories } from '../factory/repositories';

/** What the GitHub connector saves and reports. No Inbox imports, so the connector list can read it. */
export const GITHUB_CONNECTOR = 'github';
/** An issue is taken only when it carries this label. Only people who may write to the repository can set labels. */
export const GITHUB_LABEL = 'draken';
/** An issue with this label becomes a message that waits for the user's approval: for text written by someone else, such as an
 * order from a website's form. A label of its own, so that a Draken that does not know it leaves the issue alone. */
export const GITHUB_ASK_LABEL = 'draken-ask';
const KEY = 'github_connector';

/** The repositories Factory runs in whose saved address is on GitHub: each one's owner/name there and its folder here. */
export function githubRepositories(): { name: string; path: string }[] {
  return listRepositories().flatMap(repository => {
    const name = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(repository.remote)?.[1];
    return name ? [{ name, path: repository.path }] : [];
  });
}
export const githubEnabled = () => (getDb().prepare('SELECT value FROM sync_settings WHERE key=?').get(KEY) as { value: string } | undefined)?.value === 'on';
export function setGithubEnabled(on: boolean): void {
  getDb().prepare('INSERT INTO sync_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(KEY, on ? 'on' : 'off');
}
/** The latest check, kept while the server runs: which sign-in was used and what it found. */
export const lastCheck: { at?: string; signIn?: string; problem?: string; delivered?: number } = {};
export function githubSettings(): { enabled: boolean; settings: { label: string; value: string }[] } {
  const repositories = githubRepositories(), enabled = githubEnabled();
  return { enabled, settings: [
    { label: 'State', value: enabled ? 'On: checked every two minutes' : 'Off' },
    { label: 'Repositories', value: repositories.map(r => r.name).join(', ') || 'None: give a repository its GitHub address in Settings → Repositories.' },
    { label: 'Takes', value: `Open issues labelled “${GITHUB_LABEL}” that were opened by someone who can write to the repository. Those labelled “${GITHUB_ASK_LABEL}” wait for your approval in the Inbox` },
    ...(lastCheck.signIn ? [{ label: 'Sign-in', value: lastCheck.signIn }] : []),
    ...(enabled && lastCheck.at ? [{ label: 'Last check', value: lastCheck.problem ? `${lastCheck.at}: ${lastCheck.problem}` : `${lastCheck.at}: ${lastCheck.delivered ? `${lastCheck.delivered} new` : 'nothing new'}` }] : []),
  ] };
}
