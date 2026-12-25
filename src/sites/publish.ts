import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from '../config';
import { getDataDir } from '../data-dir';
import { HttpError } from '../errors';
import { draftGone, existing, forgetSite, siteOfWork, waits } from './store';

/** One folder in here holds the published files of one site, under the site's name. */
export const sitesDir = () => path.resolve(config.sitesDir || path.join(getDataDir(), 'sites'));
/** The version of a site that waits for the user. The public listener serves no folder whose name starts with a dot. */
export const draftDir = (name: string) => path.join(sitesDir(), '.waiting', name);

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
/** Puts the folder `next` where `target` is, at once, and removes what was there. */
function replace(target: string, next: string): void {
  const old = path.join(sitesDir(), `.old-${randomUUID()}`);
  try { if (fs.existsSync(target)) fs.renameSync(target, old); fs.renameSync(next, target); }
  finally { fs.rmSync(old, { recursive: true, force: true }); }
}
/** Take the one site in `from` (a folder that holds the site's folder) as the next version of the site of the piece of work
 * `owner`, and return the site's name and address. The first version of a piece of work makes its site, named after the folder.
 * The version waits: the public sees it only after the user publishes it (`publishWaiting`). A version that already waited is
 * replaced. The files are static: nothing in them runs on this machine. */
export function receiveSite(from: string, owner: string): { name: string; url: string } {
  if (!config.sitesPort) throw new HttpError(409, 'Publishing is not set up: set DRAKEN_SITES_PORT and restart Draken.');
  const folders = fs.readdirSync(from, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
  if (folders.length !== 1) throw new HttpError(400, `The folder to publish must hold exactly one site's folder; it holds ${folders.length}.`);
  const wanted = folders[0];
  if (!fs.existsSync(path.join(from, wanted, 'index.html'))) throw new HttpError(400, 'The site has no index.html.');
  fs.mkdirSync(path.join(sitesDir(), '.waiting'), { recursive: true });
  const next = path.join(sitesDir(), `.new-${randomUUID()}`);
  try {
    copyPlain(path.join(from, wanted), next);
    const site = siteOfWork(owner, wanted);
    replace(draftDir(site.name), next);
    return site;
  } finally { fs.rmSync(next, { recursive: true, force: true }); }
}
/** The user publishes the version that waits: it takes the place of the published one, all of it at once. */
export function publishWaiting(name: string): void {
  existing(name);
  if (!waits(name)) throw new HttpError(409, 'No version of this site waits to be published.');
  replace(path.join(sitesDir(), name), draftDir(name)); draftGone(name, true);
}
/** The user discards the version that waits. What is published stays as it is. */
export function discardWaiting(name: string): void {
  existing(name);
  if (!waits(name)) throw new HttpError(409, 'No version of this site waits to be published.');
  fs.rmSync(draftDir(name), { recursive: true, force: true }); draftGone(name, false);
}
/** Delete a site: its record, its domains and its files, published and waiting. */
export function deleteSite(name: string): void {
  forgetSite(name); fs.rmSync(path.join(sitesDir(), name), { recursive: true, force: true }); fs.rmSync(draftDir(name), { recursive: true, force: true });
}
