import type { RequestHandler } from 'express';
import { getDb } from '../db/schema';
import { HttpError } from '../errors';
import type { PublicSite } from './types';

/** The saved records of public websites (Settings → Sites): each site's name, the piece of work that owns it, whether a version
 * waits for the user, when it was published, whether it is online, and its own domains. The shared address is a setting. Files are in `publish.ts`; nothing here reads them. */
const ADDRESS = 'sites_address';

export const sitesAddress = () => (getDb().prepare('SELECT value FROM sync_settings WHERE key=?').get(ADDRESS) as { value: string } | undefined)?.value || '';
/** What follows a site's name in the shared address, such as -draken.example.com. Empty while none is set. */
const addressEnd = () => sitesAddress().slice(1);
export function setSitesAddress(value: unknown): void {
  const address = typeof value === 'string' ? value.trim().toLowerCase() : null;
  if (address === null || address.length > 200 || (address && !/^\*[a-z0-9-]*(\.[a-z0-9-]+)+$/.test(address))) throw new HttpError(400, 'Give the address with * for the site’s name, such as *-draken.example.com, or leave it empty.');
  getDb().prepare('INSERT INTO sync_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(ADDRESS, address);
}
/** What can be a site's name: it is part of a host name and the name of the site's folder. */
const siteName = (name: string) => /^[a-z0-9]([a-z0-9-]{0,48}[a-z0-9])?$/.test(name);
const urlOf = (name: string) => { const end = addressEnd(); return end ? `https://${name}${end}` : ''; };
/** The name in a host of the shared address, such as cafe in cafe-draken.example.com; empty for every other host. */
function nameAt(host: string): string {
  const end = addressEnd(), name = end && host.endsWith(end) ? host.slice(0, -end.length) : '';
  return siteName(name) ? name : '';
}

/** Names at the shared address that another part of Draken answers, such as website orders. No site can have one. */
const answered = new Map<string, RequestHandler>();
export function answerAt(name: string, handler: RequestHandler): void { answered.set(name, handler); }

/** What a public host shows: another part of Draken's answer, the name of a site that is online, or nothing.
 * A host is a name at the shared address or a site's own domain. Two lookups by primary key at most. */
export function hostTarget(host: string): RequestHandler | string | undefined {
  const shared = nameAt(host), handler = answered.get(shared);
  if (handler) return handler;
  const name = shared || (getDb().prepare('SELECT site FROM site_domains WHERE domain=?').get(host) as { site: string } | undefined)?.site;
  return name && getDb().prepare('SELECT 1 FROM sites WHERE name=? AND online=1 AND published_at IS NOT NULL').get(name) ? name : undefined;
}

/** The site of a piece of work, made when the work first hands a version over, and noted as having a version that waits for the
 * user. A new site gets a name no other site has (a taken name gets a number), and keeps it: only the work that owns a site
 * hands versions to it. */
export function siteOfWork(owner: string, wanted: string): { name: string; url: string } {
  if (!addressEnd()) throw new HttpError(409, 'Publishing is not set up: give the sites’ address in Settings → Sites.');
  if (!siteName(wanted)) throw new HttpError(400, `${wanted} cannot be an address: use a-z, 0-9 and hyphens, at most 50 characters.`);
  const db = getDb(), now = new Date().toISOString();
  const name = db.transaction(() => {
    const own = (db.prepare('SELECT name FROM sites WHERE owner=?').get(owner) as { name: string } | undefined)?.name;
    if (own) { db.prepare('UPDATE sites SET draft_at=? WHERE name=?').run(now, own); return own; }
    let free = wanted;
    for (let n = 2; answered.has(free) || db.prepare('SELECT 1 FROM sites WHERE name=?').get(free); n++) free = `${wanted.slice(0, 45)}-${n}`;
    db.prepare('INSERT INTO sites(name,owner,online,draft_at) VALUES (?,?,1,?)').run(free, owner, now);
    return free;
  })();
  return { name, url: urlOf(name) };
}
/** Whether a version of the site waits for the user. */
export const waits = (name: string) => !!(getDb().prepare('SELECT draft_at FROM sites WHERE name=?').get(name) as { draft_at: string | null } | undefined)?.draft_at;
/** The waiting version became the published one (`published`), or was discarded. */
export function draftGone(name: string, published: boolean): void {
  getDb().prepare(`UPDATE sites SET draft_at=NULL${published ? ',published_at=?' : ''} WHERE name=?`).run(...(published ? [new Date().toISOString()] : []), name);
}

export function listSites(): PublicSite[] {
  const domains = getDb().prepare('SELECT site,domain FROM site_domains ORDER BY domain').all() as { site: string; domain: string }[];
  return (getDb().prepare('SELECT name,online,draft_at,published_at FROM sites ORDER BY name').all() as { name: string; online: number; draft_at: string | null; published_at: string | null }[])
    .map(row => ({ name: row.name, url: urlOf(row.name), domains: domains.filter(d => d.site === row.name).map(d => d.domain), waitingSince: row.draft_at, publishedAt: row.published_at, online: !!row.online }));
}
export function existing(name: string): void {
  if (!getDb().prepare('SELECT 1 FROM sites WHERE name=?').get(name)) throw new HttpError(404, 'There is no such site.');
}
export function setOnline(name: string, online: unknown): void {
  if (typeof online !== 'boolean') throw new HttpError(400, 'Say whether the site is online.');
  existing(name); getDb().prepare('UPDATE sites SET online=? WHERE name=?').run(online ? 1 : 0, name);
}
/** A domain of the site's own, such as cafe.com. One domain shows one site. */
export function addDomain(name: string, value: unknown): void {
  const domain = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (domain.length > 253 || !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(domain)) throw new HttpError(400, 'Give a domain such as cafe.com, without https:// or a path.');
  if (nameAt(domain)) throw new HttpError(400, `${domain} is a name at the shared address, which already shows the site of that name.`);
  existing(name);
  const taken = (getDb().prepare('SELECT site FROM site_domains WHERE domain=?').get(domain) as { site: string } | undefined)?.site;
  if (taken && taken !== name) throw new HttpError(409, `${domain} already shows the site ${taken}.`);
  getDb().prepare('INSERT OR IGNORE INTO site_domains(domain,site) VALUES (?,?)').run(domain, name);
}
export function removeDomain(name: string, domain: string): void {
  if (!getDb().prepare('DELETE FROM site_domains WHERE site=? AND domain=?').run(name, domain).changes) throw new HttpError(404, 'The site has no such domain.');
}
/** Forget the site and its domains. Its name is free again, and the work that owned it would publish a new site. */
export function forgetSite(name: string): void {
  const db = getDb();
  db.transaction(() => { existing(name); db.prepare('DELETE FROM site_domains WHERE site=?').run(name); db.prepare('DELETE FROM sites WHERE name=?').run(name); })();
}
