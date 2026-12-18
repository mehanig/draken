import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/schema';
import { listRepositories } from './repositories';

/** The linked worktrees a repository has now, from Git's own records: `.git/worktrees/<name>/gitdir` names each
 * worktree's `.git` file. No Git command runs. A record that cannot be read is skipped. */
function currentWorktrees(repository: string): string[] {
  const records = path.join(repository, '.git', 'worktrees');
  let names: string[];
  try { names = fs.readdirSync(records); } catch { return []; }
  return names.flatMap(name => {
    try {
      const file = path.join(records, name, 'gitdir');
      if (fs.statSync(file).size > 4096) return [];
      const marker = fs.readFileSync(file, 'utf8').trim();
      return path.isAbsolute(marker) && path.basename(marker) === '.git' ? [path.dirname(marker)] : [];
    } catch { return []; }
  });
}

/** Save the worktree folders that the saved repositories have now. A worktree is often removed when its change is
 * merged; history that is read later still names its folder, and this is how Draken knows whose folder it was.
 * Cost: one folder listing and one small file read for each worktree of each saved repository. */
export function rememberWorktrees(): void {
  const db = getDb(), save = db.prepare('INSERT INTO repository_worktrees(folder,repository) VALUES (?,?) ON CONFLICT(folder) DO UPDATE SET repository=excluded.repository');
  for (const repository of listRepositories()) for (const folder of currentWorktrees(repository.path)) if (folder !== repository.path) save.run(folder, repository.path);
}

/** For each saved repository, its known worktree folders that `text` names. Folders that the text does not name are
 * left out, so a long list of old worktrees does not go to the model with every chunk. */
export function namedWorktrees(text: string): Record<string, string[]> {
  const found: Record<string, string[]> = {};
  for (const row of getDb().prepare('SELECT w.folder,w.repository FROM repository_worktrees w JOIN factory_repositories r ON r.path=w.repository ORDER BY w.folder').all() as { folder: string; repository: string }[]) {
    // The folder itself, not a longer name that starts with it: /code/app-fix is not /code/app-fix-2 or /code/app-fix.old.
    // A full stop that ends a sentence after the folder is not part of a name.
    const named = new RegExp(`${row.folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_-]|\\.[A-Za-z0-9_-])`).test(text);
    if (named) (found[row.repository] ||= []).push(row.folder);
  }
  return found;
}
