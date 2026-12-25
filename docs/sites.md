# Public sites

Draken can serve websites to the public, each at its own address or domain. A site is a folder of static files that a Factory run published. Sites are a feature of their own (`src/sites/`): Factory only hands over a folder to publish, and the Website connector only takes orders on the same listener.

## Set up

1. Set `DRAKEN_SITES_PORT` (for example 40380) and restart Draken. A second listener starts on 127.0.0.1 at that port. It serves sites and nothing else: Draken's pages, API and other files are not on it. Unset means off.
2. In **Settings → Sites**, give the shared address with `*` for a site's name, for example `*-draken.example.com`. The site `cafe` is then at `cafe-draken.example.com`.
3. Point a tunnel or reverse proxy at `http://127.0.0.1:<DRAKEN_SITES_PORT>`. **Never point a public host name at `DRAKEN_PORT`.**

`DRAKEN_SITES_DIR` optionally names the folder for the sites' files; otherwise it is `sites/` in the data directory.

Settings → Sites lists every site. There a site gets domains of its own (`cafe.com`), is taken down (nothing is shown; files and domains are kept), put online again, or deleted with its files.

### Cloudflare Tunnel

Add the public hostname `*.example.com` to `http://127.0.0.1:<DRAKEN_SITES_PORT>`. A wildcard stands for a whole label, so Cloudflare cannot match `*-draken` itself; Draken answers 404 to every name that is not a site. A name with a DNS record of its own keeps that record. If the dashboard makes no DNS record for the wildcard, add a proxied CNAME `*` to `<tunnel id>.cfargotunnel.com`. Cloudflare's free certificate covers `*.example.com` but not `*.works.example.com`.

A tunnel only routes host names of zones in your own Cloudflare account. A site's own domain that belongs to someone else needs Cloudflare for SaaS custom hostnames, or another proxy that sends that domain to the sites' port. Draken only has to be told the domain in Settings → Sites.

## Publishing

A workflow written by hand publishes with a publish block (`draken_publish="works"`, see `docs/factory-plan.md` and `docs/workflows/site-order.dot`). The folder it names must hold exactly one folder, the site, with an `index.html`. The site's folder name becomes the site's name: `a-z`, `0-9` and hyphens, at most 50 characters. A name that another site has gets a number (`cafe-2`).

A site belongs to the piece of work that first published it: an Inbox thread, or a run started outside the Inbox. Later runs of the same thread replace that site's files. No other work can publish to it.

## Sites of different people

Sites may be ordered by people who do not trust each other. This is what keeps them apart, and what does not:

- **Files are static.** Nothing in a site runs on this machine, so a site's content cannot read another site's files. The listener chooses the folder from the host name alone, and a site with a link or special file is refused when it is published. This is why sites do not run in containers of their own; a site with its own server code would need one, and Draken does not serve such sites.
- **Each site is its own host**, so a browser keeps their pages and storage apart. But every site under the shared address can set cookies for the parent domain (`example.com`), which the other sites and anything else on that domain receive. Use a domain for the shared address that hosts nothing with a sign-in, or give sites their own domains.
- **Only the owning work publishes to a site.** After a site is deleted its name is free, and the work that owned it would get a new site.
- **Builds share the repository.** Each run has its own container, but every order is built in the same repository. A workflow that commits a site's sources there shows them to the next order's run. The example workflow leaves the site uncommitted; later runs of the same thread still get it.
- **Nobody looks at a site before it is public** unless the workflow asks. Approving an order approves its text, not what was built from it. Put a question block before the publish block, as the example does.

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
