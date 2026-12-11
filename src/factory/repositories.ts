import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/schema';
import { HttpError } from '../errors';
import { workflowLocation } from './location';
import type { FactoryRepository } from './workspace-types';

interface Row { path: string; remote: string; env_file: string; script_env_file: string }

/** The repositories Factory runs workflows in, as saved in Settings → Repositories. */
export function listRepositories(): FactoryRepository[] {
  return (getDb().prepare('SELECT path,remote,env_file,script_env_file FROM factory_repositories ORDER BY path').all() as Row[])
    .map(row => ({ path: row.path, name: path.basename(row.path), remote: row.remote, envFile: row.env_file, scriptEnvFile: row.script_env_file }));
}

/** An optional credentials file: empty, or the absolute path of a file that exists. Its contents are never read here. */
function credentialsFile(value: unknown, label: string): string {
  if (value === undefined || value === '') return '';
  if (typeof value !== 'string' || !path.isAbsolute(value.trim())) throw new HttpError(400, `${label} must be the absolute path of a file on this machine, or empty.`);
  const file = value.trim();
  if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new HttpError(400, `${label}: ${file} is not a file on this machine.`);
  return file;
}

/** Add a repository, or change the settings of one already saved. The folder names the repository: any folder inside
 * it, a symlink to it or one of its worktrees saves the same repository. */
export function saveRepository(body: unknown): FactoryRepository {
  const value = body as { path?: unknown; remote?: unknown; envFile?: unknown; scriptEnvFile?: unknown } | null;
  if (!value || typeof value.path !== 'string' || !value.path.trim()) throw new HttpError(400, 'Give the repository’s folder.');
  const location = workflowLocation(value.path.trim());
  if (location.kind !== 'repository') throw new HttpError(400, `${value.path.trim()} is not a Git repository on this machine. Give the absolute path of the repository’s folder.`);
  if (value.remote !== undefined && (typeof value.remote !== 'string' || value.remote.length > 500 || /\s/.test(value.remote.trim()))) throw new HttpError(400, 'The repository’s address must be one URL, or empty.');
  const remote = (value.remote as string | undefined)?.trim() || '';
  const envFile = credentialsFile(value.envFile, 'The credentials file for the agent'), scriptEnvFile = credentialsFile(value.scriptEnvFile, 'The credentials file for script blocks');
  getDb().prepare(`INSERT INTO factory_repositories(path,remote,env_file,script_env_file) VALUES (?,?,?,?)
    ON CONFLICT(path) DO UPDATE SET remote=excluded.remote,env_file=excluded.env_file,script_env_file=excluded.script_env_file`).run(location.path, remote, envFile, scriptEnvFile);
  return { path: location.path, name: location.name, remote, envFile, scriptEnvFile };
}

/** Factory stops running in the repository. Its saved workflows and the records of its runs are kept. */
export function deleteRepository(folder: unknown): void {
  if (typeof folder !== 'string' || !getDb().prepare('DELETE FROM factory_repositories WHERE path=?').run(folder).changes) throw new HttpError(404, 'Factory does not run in that repository.');
}
