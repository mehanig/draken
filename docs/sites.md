# Public sites

Draken can build web pages and serve them to the public, each at its own address or domain. A site is a folder of static files that a Factory run built and that you published. Any work can end in a page: a website someone ordered, or a page about work Draken did in one of your repositories. Sites are a feature of their own (`src/sites/`): Factory only hands over a folder, and the Website connector only takes orders on the same listener.

## Set up

1. Set `DRAKEN_SITES_PORT` (for example 40380) and restart Draken. A second listener starts on 127.0.0.1 at that port. It serves sites and nothing else: Draken's pages, API and other files are not on it. Unset means off.
2. On the **Sites** page, give the shared address with `*` for a site's name, for example `*-draken.example.com`. The site `cafe` is then at `cafe-draken.example.com`.
3. Point a tunnel or reverse proxy at `http://127.0.0.1:<DRAKEN_SITES_PORT>`. **Never point a public host name at `DRAKEN_PORT`.**

`DRAKEN_SITES_DIR` optionally names the folder for the sites' files; otherwise it is `sites/` in the data directory.

The Sites page lists every site. There you look at a site and publish it, give it domains of its own (`cafe.com`), take it down (nothing is shown; files and domains are kept), put it online again, or delete it with its files.

### Cloudflare Tunnel

Add the public hostname `*.example.com` to `http://127.0.0.1:<DRAKEN_SITES_PORT>`. A wildcard stands for a whole label, so Cloudflare cannot match `*-draken` itself; Draken answers 404 to every name that is not a site. A name with a DNS record of its own keeps that record. If the dashboard makes no DNS record for the wildcard, add a proxied CNAME `*` to `<tunnel id>.cfargotunnel.com`. Cloudflare's free certificate covers `*.example.com` but not `*.works.example.com`.

A tunnel only routes host names of zones in your own Cloudflare account. A site's own domain that belongs to someone else needs Cloudflare for SaaS custom hostnames, or another proxy that sends that domain to the sites' port. Draken only has to be told the domain on the Sites page.

Draken sends every file of a site with `Cache-Control: private, no-cache`: a browser keeps the file and asks each time whether it changed, so a newly published version shows at once. Cloudflare passes this on unchanged and keeps no copy of its own.

## Asking for a website

With sites turned on, write what you want in the Inbox: "Build a website for a tattoo studio in Oslo." Nothing else is set up. Draken has a workflow of its own for this ("Build a website and hand it over for publishing") and an empty folder of its own to run it in, `site-builds/` in the data directory, made the first time Draken starts with `DRAKEN_SITES_PORT` set. A later message in the same thread changes that site.

That folder holds no code and has no credentials file, so a run there can read nothing but the site it builds. A site's files stay with the runs of its own thread and are never committed, so the run of one site does not see another. The folder is not shown in Settings → Repositories. Its workflow is in Factory like any other and can be disabled there. A site is built in Playwright's Docker image (about 2 GB, downloaded the first time), because the agent looks at its own page in a browser.

### Which model builds a site

The Sites page has a field "Model that builds sites", as provider/model, for example `anthropic/claude-sonnet-5`. Empty means the model configured for every run. The provider must be signed in to pi on this machine with `/login`. Choosing the workflow for a message still uses the configured model.

### How Draken designs a site

The folder holds `RULES.md`, which the agent reads before it plans anything, and `tools/look.mjs`. Draken writes both; a new version of Draken replaces them. The rules gather what published design guidance for coding agents agrees on (Anthropic's frontend-design skill and aesthetics cookbook, Impeccable, Taste Skill, Vercel's web interface guidelines):

- **The brief decides.** Where it names a look, that look is built.
- **The design comes from the subject,** and is planned before any code: colours, typefaces, the first screen and the one thing a visitor would remember. The plan is checked against a list of looks that models fall into whatever the subject, and changed where it matches.
- **Nothing is invented:** no made-up prices, addresses, people or reviews. What the client must supply gets a plainly marked place.
- **Everything is in the folder:** fonts, pictures and libraries (for animation, scrolling and the like) are files of the site, and the finished site loads nothing from another website. The agent has the internet while it builds, and finds and downloads what the site needs itself.
- **The agent looks at the page** in a browser at phone and desktop width, fixes what it sees, and looks again, at most three times.

A workflow of your own repository can publish a page too, for example a report about a release: give it a publish block.

## Publishing

Nothing a run built is public until you publish it.

1. **A run hands a site over** at a publish block of its workflow (`draken_publish="works"`, see `docs/factory-plan.md`). The folder it names must hold exactly one folder, the site, with an `index.html`. The site's folder name becomes the site's name: `a-z`, `0-9` and hyphens, at most 50 characters. A name that another site has gets a number (`cafe-2`).
2. **The version waits.** The Sites page shows the site as "Waits for you". The public sees nothing of it.
3. **You look at it** with "Look at it". (For a site that is already public and has no new version waiting, "Look at it" opens its public address instead: its own domain when it has one.) It opens in a new tab at an address of Draken with a random key, good for 7 days or until Draken restarts. It is an address of your dashboard, so it is for you, not for clients. The browser is told to treat the page as a foreign one, so the site's scripts cannot read your sign-in or use Draken as you.
4. **You press Publish.** The version becomes public at the site's addresses.

A later version of a published site waits the same way: the public keeps seeing the published one until you publish the new one, or you discard it.

A site belongs to the piece of work that first handed it over: an Inbox thread, or a run started outside the Inbox. Later runs of the same thread hand new versions to that site. No other work can.

## Sites of different people

Sites may be ordered by people who do not trust each other. This is what keeps them apart, and what does not:

- **Files are static.** Nothing in a site runs on this machine, so a site's content cannot read another site's files. The listener chooses the folder from the host name alone, and a site with a link or special file is refused when it is published. This is why sites do not run in containers of their own; a site with its own server code would need one, and Draken does not serve such sites.
- **Each site is its own host**, so a browser keeps their pages and storage apart. But every site under the shared address can set cookies for the parent domain (`example.com`), which the other sites and anything else on that domain receive. Use a domain for the shared address that hosts nothing with a sign-in, or give sites their own domains.
- **Only the owning work hands versions to a site.** After a site is deleted its name is free, and the work that owned it would get a new site.
- **Builds are apart.** Each run has its own container, and Draken's own workflow never commits a site, so the run of one site starts without the files of another.
- **A run can put what its container holds into a site**: the repository, its credentials file, the model sign-in. Text in an order can talk a model into that. This is why you look at every version before it is public; look at the page's source too when an order was odd. Draken's own folder for building sites has no credentials file and nothing private for this reason: a run with network access could also send such things elsewhere without any site. A publish block in a workflow of your own repository runs with what that repository's runs can read.

## Website orders

The `website` connector takes orders from a form on your own website. Set `DRAKEN_ORDERS_ORIGIN` to that website, such as `https://example.com`. The form sends a `POST` with JSON to the site name `orders` at the shared address, such as `https://orders-draken.example.com/`:

| Field | |
|---|---|
| `wish` | Required. What the website should do. At most 900 characters; longer text is cut. |
| `contact` | Required. At most 200 characters. |
| `name` | Optional. At most 60 characters. |
| `website` | Leave empty and hide it from people. An order with this field filled is dropped (answer 204): programs that fill in every field fill it. |

Answers: 201 taken, 400 `wish` or `contact` missing, 403 sent from another website, 429 too many orders, 404 orders are off.

An order becomes an Inbox message that waits for Approve; no model is asked before that. Its task is written by Draken and the visitor's words are a quotation in it.

At most 5 orders an hour are taken from one visitor and 30 in all, counted while the server runs. The check of the sending website stops forms on other websites in a browser; a program can send any `Origin`, so one sender can use up the hour's 30 orders.
