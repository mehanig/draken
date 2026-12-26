/** The files that come with Draken's folder for building websites (`site-builds.ts`): the rules the agent reads before it builds,
 * and the script it looks at its own page with. The rules gather what published design guidance for coding agents agrees on:
 * Anthropic's frontend-design skill and frontend aesthetics cookbook, Impeccable, Taste Skill and Vercel's web interface
 * guidelines. They are written anew here, for static sites built from a short brief. */
export const SITE_RULES = `# Rules for building a website

Read this before you plan or write anything. You build one static website in \`works/<name>/\` from a short brief.
The brief decides. Where it names a look, a colour, a typeface or a wording, do that, even where these rules advise otherwise.

## What is delivered

- Plain files: \`index.html\` and what it needs, all inside the site's folder. No build step and nothing that must run on a server.
- Every path is relative, so the site works at any address.
- Fonts, pictures and scripts are files in the folder. The finished site loads nothing from another website: it must not
  depend on one, and a visitor's address must not be sent to one.
- While you build, you have the internet. Download what the site needs (fonts, photographs) and save it in the folder.
- Use only material whose licence allows it. Fonts: an open licence such as OFL, as \`.woff2\` files with the licence file
  beside them. The Fontsource packages on npm hold such files: fetch one with \`npm pack @fontsource/<family>\` in \`/tmp\`.

## What the site may say

- Write for the business in the brief, in the language of the brief unless it says otherwise.
- Do not invent facts: no made-up prices, opening hours, addresses, phone numbers, people, awards, client names or reviews.
  Where the client has to supply something, leave a place for it that says so plainly, such as "Opening hours: to be added".
- Keep the contact of the person who ordered the site out of it, unless the brief gives it as contact for visitors.
- No sign-in, no payment, no form that asks for a password or card details, and no page that passes itself off as another
  company. If the brief asks for one, stop and report it.
- Put nothing from this run into the site: no tokens, no environment values, no text about how the site was made.

## Decide the design before writing code

A good site looks as if it could belong to no other business. That comes from the subject, not from decoration.

1. Name the subject's own world: its materials, tools, places, objects, printed matter and words. A bicycle workshop has
   chain grease, spoke keys, repair tags and a wall of tyres; a bakery has flour, ovens, crates and early mornings. List ten
   such things for this subject and take the design from one that the next business of the same kind would not pick.
2. Write the plan in your report, in a few lines:
   - **Colours:** 4 to 6, each with a name and a hex value, and which one covers the most area.
   - **Type:** one family or two that are clearly different, and what each is used for.
   - **First screen:** what a visitor sees before scrolling, as one sentence and a rough sketch in text.
   - **The one thing** a visitor would describe an hour later. If the answer is a mood, the plan is not finished.
3. Check the plan: would you have written the same one for any other business of this kind, or for no business at all?
   Then it is a default, not a choice. Change that part and say what you changed.

### Looks that are defaults, not choices

Pages made by a model tend to land on the same few looks whatever the subject. Each is fine when the brief asks for it.
Where the brief leaves the look open, do not use one of these:

- A warm cream background with a high-contrast serif headline and a terracotta or clay accent.
- A near-black background with one neon, acid-green or vermilion accent.
- A newspaper look: hairline rules, no rounded corners, an italic serif headline, small spaced-out capitals as labels.
- Identical rounded cards with the same soft grey shadow, three in a row, each an icon, a heading and two lines.
- A purple or blue gradient on white, gradient-filled text, glass and blur as decoration.

And these habits, which give a generated page away:

- A small label in capitals above every heading.
- One word of a headline set in italics or another colour.
- Numbers such as 01 / 02 / 03 on things that are not steps in an order.
- "Fig. 1", coordinates, version numbers and other invented technical labels as ornament.
- Monospace type for labels that are not code or measurements.
- An arrow added to every link and button. Things joined by middle dots (A · B · C).
- Emoji or symbol characters used as icons.
- Every section fading and sliding in as it is scrolled to.

## Type

- Choose typefaces for this subject. Not the ones reached for on every project: Inter, Roboto, Arial and system fonts as the
  headline face, and Playfair Display, Fraunces, Cormorant, Space Grotesk, DM Sans, DM Serif, Syne, Outfit, Plus Jakarta Sans.
- Set a clear scale: few sizes, clearly apart. Body text at least 16px, lines of 45 to 75 characters, line height about 1.5
  (a little more for a serif). Headlines tighter, about 1.0 to 1.2, and balanced over their lines (\`text-wrap: balance\`).
- When type is the picture, let it be one: size, weight, width and placement are the design, not a neutral carrier.
- Use the real quotation marks, dashes and letters of the site's language (å, ø, æ and so on must be in the font files).

## Colour

- Decide how much colour before which colours: neutrals with one accent; one strong colour over a third or more of the page;
  or a full palette with a job for each colour. Colour works in large fields that own a region, not in specks.
- Light or dark follows from where and when the site is read, not from the kind of business.
- Tint the neutrals from the palette; pure grey beside a colour looks dead. Text on a coloured ground takes a shade of that colour.
- Body text has a contrast of at least 4.5 to 1 with its ground, large text at least 3 to 1.

## Layout

- The first screen says what this is and for whom, and shows the most characteristic thing of the subject at full size.
  It is not a header above the real page.
- Each later section answers one new question of a visitor (what, for whom, how, where, how to start) with something real.
  No section exists to fill the page.
- Change scale and density along the page: a dense passage, then a quiet one. One rhythm of spacing throughout, tight inside
  a group and generous between groups, with more room above a heading than below it.
- Borders, boxes, rules and numbers carry meaning or are left out.
- Spend boldness in one place and keep the rest quiet. Before finishing, remove one decoration.

## Pictures

- Use photographs where the subject is something a visitor expects to see: a place, food, a craft, a material, a product.
  Use drawing where the idea is graphic. One strong picture is better than five weak ones.
- Draw as SVG in the technique of the subject: an engraving as lines and hatching, a stencil as flat cut shapes, a blueprint
  as thin measured lines. A flat coloured shape with a thin outline reads as clip art. Icons, if any, share one stroke width and style.
- Give every picture its width and height and a text alternative that says what it shows.

### Finding photographs

Two sources state the licence of every picture and need no account:

- Openverse: \`https://api.openverse.org/v1/images/?q=<words>&license=cc0,pdm,by,by-sa&page_size=20\`
  (each result has \`url\`, \`title\`, \`creator\`, \`license\`, \`foreign_landing_url\`, \`width\`, \`height\`).
- Wikimedia Commons: \`https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=20&gsrsearch=<words>&prop=imageinfo&iiprop=url|size|extmetadata&iiurlwidth=2400\`
  (\`extmetadata\` holds \`LicenseShortName\`, \`Artist\` and \`ImageDescription\`).

Search for the physical thing, not the category: "tattoo machine close-up", not "tattoo business". Then:

1. Take a picture only with a licence that allows use on a business's website: CC0 or public domain first, then CC BY or
   CC BY-SA. Not NC (no commercial use) and not ND (no changes).
2. Download it and open it with the read tool before using it. It must show what you think it shows, be sharp, be at least
   1600 pixels wide where it is shown large, and fit the palette and the light of the page. Drop it otherwise.
3. Prepare it with sharp, which is installed in \`/tmp/tools\` (\`createRequire('/tmp/tools/')('sharp')\`): crop to the shape it is
   shown in, make it at most twice the width it is shown at and never more than 2400 pixels, and save it as WebP at quality 80.
4. Write \`credits.txt\` in the site's folder: for each picture its file, title, author, the page it comes from and its licence.
   For CC BY and CC BY-SA the site itself must name the author and the licence: a "Picture credits" line or page linked from the foot.

A found photograph sets the scene. It is never shown as the client's own work, premises, staff, products or customers:
where the client's own pictures belong (a portfolio, the team, the shop), leave a marked place for them. Do not use a found
photograph in which a person can be recognised.

## Movement

- One composed moment, such as the first screen arriving, is better than effects scattered over the page.
- Movement that answers the visitor (opening, expanding, confirming) is welcome when it shows what changed.
- Everything is visible and usable without movement. Respect \`prefers-reduced-motion\`.

## Words

- Say what the business does in plain words a visitor would use. Specific is better than clever.
- A button says what happens when it is pressed: "Book a consultation", not "Submit" or "Learn more".
- Sentence case. No filler lines and no slogans that would fit any business.

## What every site must get right

- It works at 360 pixels wide and at 1440: nothing cut off, nothing overlapping, no scrolling sideways.
- It can be used with the keyboard, and the focused element is clearly visible.
- \`<html lang>\` is the site's language. The page has a title, a description, and a picture and title for link previews.
- Headings are in order, links say where they lead, and form fields have labels.
- No errors in the browser console and no file that fails to load.

## Look at it

You cannot judge a page from its code. After building, and after every round of changes:

1. Run \`node tools/look.mjs works/<name>\`. It opens the site in a browser at phone and desktop width and saves pictures
   to \`/tmp/look/\`. It also lists console errors, files that failed to load and sideways overflow.
2. Open the pictures and look at them as a visitor would.
3. Fix what is wrong: cut or overlapping text, weak contrast, a first screen that says nothing, sections that look the same,
   anything that matches the list of defaults above, anything unfinished.
4. Look again. Stop when a round finds nothing, or after three rounds; then say in the report what is still weak.

Keep the pictures out of \`works/\`.
`;

export const LOOK_SCRIPT = `// Shows the agent its own page: node tools/look.mjs works/<name>
// Serves the folder on this machine, opens it at phone and desktop width, and saves pictures to /tmp/look/.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = path.resolve(process.argv[2] || '');
if (!fs.existsSync(path.join(root, 'index.html'))) { console.error('Give the site folder, with an index.html: node tools/look.mjs works/<name>'); process.exit(1); }
const { chromium } = createRequire('/tmp/tools/')('playwright');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.txt': 'text/plain' };
const server = http.createServer((request, response) => {
  let file = path.join(root, decodeURIComponent(new URL(request.url, 'http://x').pathname));
  if (!file.startsWith(root)) { response.writeHead(403).end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { response.writeHead(404).end(); return; }
  response.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream' }).end(fs.readFileSync(file));
}).listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const address = \`http://127.0.0.1:\${server.address().port}/\`, out = '/tmp/look';
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch(), problems = [];
for (const [name, width, height] of [['phone', 390, 844], ['desktop', 1440, 900]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('console', message => { if (message.type() === 'error') problems.push(\`\${name}: console error: \${message.text()}\`); });
  page.on('pageerror', error => problems.push(\`\${name}: script error: \${error.message}\`));
  page.on('requestfailed', request => problems.push(\`\${name}: did not load: \${request.url()}\`));
  page.on('response', response => { if (response.status() >= 400) problems.push(\`\${name}: \${response.status()}: \${response.url()}\`); });
  page.on('request', request => { if (!request.url().startsWith(address) && !request.url().startsWith('data:')) problems.push(\`\${name}: loads from another website: \${request.url()}\`); });
  await page.goto(address, { waitUntil: 'networkidle' }); await page.waitForTimeout(1200);
  const size = await page.evaluate(() => ({ wide: document.documentElement.scrollWidth, high: document.documentElement.scrollHeight }));
  if (size.wide > width) problems.push(\`\${name}: the page is \${size.wide}px wide in a \${width}px window, so it scrolls sideways\`);
  await page.screenshot({ path: \`\${out}/\${name}-first-screen.png\` });
  // The whole page in pieces of one screen each, so that each picture can be read at full size.
  const pieces = Math.min(Math.ceil(size.high / height), 8);
  for (let n = 1; n < pieces; n++) { await page.evaluate(y => scrollTo(0, y), n * height); await page.waitForTimeout(500); await page.screenshot({ path: \`\${out}/\${name}-part-\${n + 1}.png\` }); }
  console.log(\`\${name} (\${width}px): \${pieces} pictures, page height \${size.high}px\${size.high > pieces * height ? ', the end is not shown' : ''}\`);
  await page.close();
}
await browser.close(); server.close();
console.log(\`Pictures: \${fs.readdirSync(out).sort().map(file => \`\${out}/\${file}\`).join(' ')}\`);
console.log(problems.length ? \`Problems:\\n\${[...new Set(problems)].join('\\n')}\` : 'No console errors, no missing files, no sideways scrolling.');
`;
