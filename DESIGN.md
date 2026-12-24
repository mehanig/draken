# Draken carton

Draken looks like a printed grocery carton: a few flat inks, tall capitals, slab letters, square edges and a wooden dragon. The website, the app, the call dragon and the logo all use it.

It comes in two strengths. **The website is the front of the box**: large red and green fields, illustration and motion. **The app is the side with the table**: the same inks and letters on cream paper, with one loud field at most, because people read and decide there.

This is Draken's own identity. Before this, Draken shared a Bauhaus look with GifGun.

See every element on one page: open [`docs/elements.html`](docs/elements.html) from a checkout.

## Where it lives

| File | What it decides |
|---|---|
| `site/carton.css` | Fonts, inks and shared elements. The website links it; the app's build bundles it. Change an ink here and both change. |
| `site/site.css` | Sizes and layout of the website |
| `client/src/styles/index.css` | The app's reading colours, sizes and layout. Other files in `client/src/styles/` belong to one page each. |
| `client/src/components/GraphCanvas.tsx` | `INK`: the same colours as values, because Graphviz cannot read CSS variables |
| `client/src/status.ts` | Which colour a state gets |

`carton.css` decides how an element looks; each surface decides how large it is.

## Inks

| Token | Colour | Use |
|---|---|---|
| `--red` | `#c5281c` | The front field, page titles, numbers, whatever waits for the person, failures, focus outline |
| `--green` | `#17512c` | The top bar, the open tab, links, finished work, a pressed button |
| `--recipe` | `#f4e98f` | A second field, the person's own messages, a row under the pointer |
| `--crest` | `#f3d31c` | The main action, running work, small tags |
| `--cream` | `#f8f3e4` | Paper, and text on red and green |
| `--ink` | `#16281a` | Text and lines |

The app adds quieter colours for reading: `--panel` `#fffdf5`, `--muted` `#585640`, `--rule` `#cdc4a4`, and three pale fills for success, warning and danger.

## Letters

- **Anton**, always in capitals: page titles, numbers and names Draken gives, such as “Sync #12”. Never for text a person or an agent wrote.
- **Rokkitt** for everything else, in sentence case. In the app it is `Rokkitt Text`, the same font enlarged, because its small letters are low. Roboto Slab supplies Cyrillic.
- **Sacramento** only for “Mehanigs” above the wordmark on the website.
- The system's fixed-width font for code in the app, IBM Plex Mono on the website.

All fonts are in `site/fonts/`, with their licences. Nothing loads from another server.

## Elements

- **Field** (`on-red`, `on-green`, `on-recipe`): a printed area. Red and green have a fine grain, set text to cream, and turn the focus outline yellow.
- **Strip**: the green teeth on yellow that close a field. Under the app's top bar and at the website's foot.
- **Cut**: the slanted lower edge of a red field. In the app only on Home.
- **Table**: a 9px line on top, thin lines between rows. For lists, runs, plans and facts.
- **Button** (`btn`): `btn-primary` is yellow, once per place. `btn-secondary` is an outline. `btn-danger` is red, for ending or deleting.
- **State** (`status`): a word in a box. Red outline: waits for you. Yellow: running. Green: done. Solid red: failed. Plain: anything else.
- **Tag** (`tag`): a yellow label for something new or for where you are.
- **Dragon**: `site/img/dragon.png`, printed in the six inks, always on `--recipe`. In the app only where there is nothing to read yet.

## Rules

- Square corners, 2px lines, no shadows. Print has no depth. The exceptions are the website's main button, which can be pressed, and its 3D carton.
- Waiting for the person and failing are different. A red outline asks; a solid red box reports.
- Never show a state by colour alone. The word is always there.
- Keep every keyboard focus visible. Respect reduced motion and forced colours.
- In the app, no moving decoration, no fields behind long text, and no new panels only to show the style.
- Do not copy real brands' logos, crests or names from any packaging.

## Checks

`tests/ui/appearance.spec.ts` checks the inks, letters, square shapes, contrast, focus, narrow screens, login errors, reduced motion, forced colours, and that nothing loads from another server. `tests/site-browser.cjs` checks the website the same way. Their screenshots use synthetic sessions and stay local.
