/** One public website: a folder of plain files, shown at the shared address under its name and at its own domains. */
export interface PublicSite { name: string;
  /** Its address at the shared address; empty while no shared address is set. */
  url: string; domains: string[];
  /** False: taken down. Its files and domains are kept and nothing is shown. */
  online: boolean; updatedAt: string }
export interface SitesPage {
  /** The port of the public listener (DRAKEN_SITES_PORT); 0 means nothing is served. */
  port: number;
  /** The shared address, with * for a site's name, such as *-draken.example.com. Empty: not set. */
  address: string; sites: PublicSite[] }
