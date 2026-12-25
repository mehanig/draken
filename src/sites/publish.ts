import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from '../config';
import { getDataDir } from '../data-dir';
import { HttpError } from '../errors';
import { forgetSite, siteOfWork } from './store';

/** One folder in here holds the files of one site, under the site's name. */
export const sitesDir = () => path.resolve(config.sitesDir || path.join(getDataDir(), 'sites'));

/** Copies nothing but plain files and folders: a link could show another file of this machine, or of another site. */
function copyPlain(from: string, to: string): void {
  fs.mkdirSync(to, { mode: 0o755 });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name), target = path.join(to, entry.name);
    if (entry.isDirectory()) copyPlain(source, target);
    else if (entry.isFile()) fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    else throw new HttpError(400, `${entry.name} is a link or a special file. A site is published from plain files only.`);
  }
}
/** Publish the one site in `from` (a folder that holds the site's folder) as the site of the piece of work `owner`, and return its
 * name and address. The first publication of a piece of work makes its site, named after the folder; later ones replace that site's
 * files. The files are static: nothing in them runs on this machine. */
export function publishSite(from: string, owner: string): { name: string; url: string } {
  if (!config.sitesPort) throw new HttpError(409, 'Publishing is not set up: set DRAKEN_SITES_PORT and restart Draken.');
  const folders = fs.readdirSync(from, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
  if (folders.length !== 1) throw new HttpError(400, `The folder to publish must hold exactly one site's folder; it holds ${folders.length}.`);
  const wanted = folders[0], root = sitesDir();
  if (!fs.existsSync(path.join(from, wanted, 'index.html'))) throw new HttpError(400, 'The site has no index.html.');
  fs.mkdirSync(root, { recursive: true });
  // Built beside the sites under names that are never served, then put in place at once.
  const next = path.join(root, `.new-${randomUUID()}`), old = path.join(root, `.old-${randomUUID()}`);
  try {
    copyPlain(path.join(from, wanted), next);
    const site = siteOfWork(owner, wanted), target = path.join(root, site.name);
    if (fs.existsSync(target)) fs.renameSync(target, old);
    fs.renameSync(next, target);
    return site;
  } finally { fs.rmSync(next, { recursive: true, force: true }); fs.rmSync(old, { recursive: true, force: true }); }
}
/** Delete a site: its record, its domains and its files. */
export function deleteSite(name: string): void {
  forgetSite(name); fs.rmSync(path.join(sitesDir(), name), { recursive: true, force: true });
}
