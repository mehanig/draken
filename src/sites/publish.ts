import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from '../config';
import { getDataDir } from '../data-dir';
import { HttpError } from '../errors';

/** The name at which orders are taken, so no site can have it. */
export const ORDERS_NAME = 'orders';
/** What follows a site's name in its address, such as -draken.example.com. Empty when publishing is not set up. */
const addressEnd = () => /^\*[a-z0-9-]*(\.[a-z0-9-]+)+$/.test(config.sitesAddress) ? config.sitesAddress.slice(1) : '';
/** The name in a public host such as cafe-draken.example.com; empty for every host that is not a site's address. */
export function nameAt(host: string): string {
  const end = addressEnd(), name = end && host.endsWith(end) ? host.slice(0, -end.length) : '';
  return siteName(name) ? name : '';
}
/** What can be a site: its folder's name is part of its address. */
const siteName = (name: string) => /^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$/.test(name);
/** One folder in here is one site, shown at DRAKEN_SITES_ADDRESS with the folder's name for *. */
export const sitesDir = () => path.resolve(config.sitesDir || path.join(getDataDir(), 'sites'));

/** Copies nothing but plain files and folders: a link could show another file of this machine. */
function copyPlain(from: string, to: string): void {
  fs.mkdirSync(to, { mode: 0o755 });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name), target = path.join(to, entry.name);
    if (entry.isDirectory()) copyPlain(source, target);
    else if (entry.isFile()) fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    else throw new HttpError(400, `${entry.name} is a link or a special file. A site is published from plain files only.`);
  }
}
/** Publish the one site in `from` (a folder that holds the site's folder) and return its name and address. `earlier` is the name under
 * which this piece of work is already published: that site is replaced. A new site never replaces another one; it gets a free name. */
export function publishSite(from: string, earlier?: string): { name: string; url: string } {
  if (!config.sitesPort || !addressEnd()) throw new HttpError(409, 'Publishing is not set up. Set DRAKEN_SITES_PORT, and DRAKEN_SITES_ADDRESS such as *-draken.example.com.');
  const folders = fs.readdirSync(from, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
  if (folders.length !== 1) throw new HttpError(400, `The folder to publish must hold exactly one site's folder; it holds ${folders.length}.`);
  const wanted = folders[0], root = sitesDir();
  if (!siteName(wanted)) throw new HttpError(400, `${wanted} cannot be an address: use a-z, 0-9 and hyphens, at most 50 characters.`);
  if (!fs.existsSync(path.join(from, wanted, 'index.html'))) throw new HttpError(400, 'The site has no index.html.');
  fs.mkdirSync(root, { recursive: true });
  let name = earlier || wanted;
  if (!earlier) for (let n = 2; name === ORDERS_NAME || fs.existsSync(path.join(root, name)); n++) name = `${wanted.slice(0, 45)}-${n}`;
  // Built beside the sites under names that are never served, then put in place at once.
  const next = path.join(root, `.new-${randomUUID()}`), old = path.join(root, `.old-${randomUUID()}`), target = path.join(root, name);
  try {
    copyPlain(path.join(from, wanted), next);
    if (fs.existsSync(target)) fs.renameSync(target, old);
    fs.renameSync(next, target);
  } finally { fs.rmSync(next, { recursive: true, force: true }); fs.rmSync(old, { recursive: true, force: true }); }
  return { name, url: `https://${name}${addressEnd()}` };
}
