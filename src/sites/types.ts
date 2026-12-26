/** One website: a folder of plain files. A run hands a version over; it is public only after the user publishes it.
 * Once published it is shown at the shared address under its name and at its own domains. */
export interface PublicSite { name: string;
  /** Its address at the shared address; empty while no shared address is set. */
  url: string; domains: string[];
  /** When a run handed over a version that the user has not published yet; null when none waits. The public does not see it. */
  waitingSince: string | null;
  /** When the user last published a version; null when never, so the public sees nothing. */
  publishedAt: string | null;
  /** False: taken down. Its files and domains are kept and nothing is shown. */
  online: boolean }
export interface SitesPage {
  /** The port of the public listener (DRAKEN_SITES_PORT); 0 means nothing is served. */
  port: number;
  /** The shared address, with * for a site's name, such as *-draken.example.com. Empty: not set. */
  address: string;
  /** The model that builds websites, as provider/model; empty: the model configured for every run, which is `defaultModel`. */
  model: string; defaultModel: string; sites: PublicSite[] }
