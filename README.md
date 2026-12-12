# Parent Participation Gym Times

A page listing North Vancouver parent participation gym times and toddler/baby
activities for Jasper (2½) and Gemma (1 month), with a calendar, a day-view
timeline, and browser-local picks ("Your Plan").

Live site: https://alex-hughes.com/parent-participation-gym-times/
(also reachable at https://ahuge.github.io/parent-participation-gym-times/,
which redirects to the custom domain)

## How it updates

A GitHub Actions workflow (`.github/workflows/daily-scrape.yml`) runs every
morning at 8:00am Pacific and:

1. Runs the parser tests (`node --test scripts/*.test.mjs`), so a broken parser fails
   the run before it can silently drop sessions, and validates `data/*.json`
   (`node scripts/validate-data.mjs`): sessions and sources must match, dates
   and times must be valid, and every data file must be 2-space pretty-printed.
2. Runs `node scripts/scrape.mjs`, which
   - fetches the 20 wired NVRC sessions (up to 4 at a time) and reconciles
     the weekly session dates they list against `data/events.json`
     (adding/removing `skip` dates and updating `only` dates). A class gets
     a new PerfectMind ID each term, so `data/sources.json` can list several
     IDs per session and the scraper merges them. Harry Jerome Toddler & Me
     is a course with a new ID every week, so it is read from ScoutMySpot's
     JSON-LD instead. Fetches retry twice on network errors and HTTP
     429/5xx; 403/404 and blocks are final.
   - parses Thrive, Capilano, NSNH and NVCL structurally: dated events are
     merged into `data/events.json`, and dates a standing weekly rule would
     show but the live calendar does not list become rule exceptions in
     `data/rule-exceptions.json`, which the page applies at render.
     (First catch, Dec 7, 2026: the Thrive calendar has no Learning
     Together at Maplewood on Thu Dec 10 or Thu Dec 17, and no Baby Basics
     on Dec 17, even though the standing rules said otherwise.)
   - fetches every other source page, hashes its visible text, and records
     changes in the run log. It never invents event dates from a page it
     cannot parse.
   - Only rewrites a data file when its content actually changed, so a
     quiet day produces no git diff. The per-run log
     (`data/scraped.json`) and the last-checked stamp
     (`data/last-checked.json`) are never committed.
3. Runs `node scripts/build.mjs`, which injects `data/events.json`,
   `data/rule-exceptions.json`, `data/standing-rules.json` and
   `data/highlights.json` into `site/app.js`, inlines `site/styles.css`
   and `site/app.js` into `site/index.html`, and writes one
   self-contained `dist/index.html` (plus `index.html` at the repo root
   for local preview). The build stamps the visible "Schedules last
   checked …" line from `data/last-checked.json`, so it shows the most
   recent check even on a day with no data changes. Neither output is
   committed; the workflow uploads `dist/` only.
4. Commits any changes to `data/`, pushes (rebasing first, so a push that
   lands on main mid-run does not break it), and deploys the result to
   GitHub Pages. If the run fails, a second job opens one `scrape-failure`
   issue (only if none is already open) so the breakage is visible without
   watching the Actions tab.

## Layout

- `site/index.html` — the page shell (markup only).
- `site/styles.css` — all styling, including the dark-mode custom properties.
- `site/app.js` — all page logic: calendar, day timeline, picks, holidays
  and sign-ups (rendered from `data/highlights.json`), source tabs, and
  service-worker registration.
- `site/manifest.webmanifest`, `site/sw.js`, `site/icon-192.png`,
  `site/icon-512.png` — the PWA: standalone display, offline cache of the
  page (network-first, so daily scrape updates still land), and installable
  icons. The build copies them into `dist/` next to `index.html`; the
  workflow already uploads `dist/` only, so no workflow change was needed.
- `scripts/scrape.mjs` — the daily runner: fetches sources, writes data.
  Importing it runs nothing; only `main()` fetches and writes, behind an
  entrypoint guard.
- `scripts/lib/utils.mjs` — generic helpers: bounded-concurrency fetching,
  retries, and the fetch-with-block-detection used by the scraper.
- `scripts/parsers.mjs` — pure, I/O-free parsers and helpers (importable by
  the tests without network or filesystem side effects).
- `scripts/calendar.mjs` — the page's calendar logic (session end dates,
  day events, timeline layout), shared by the page and the tests; the build
  inlines it into `site/app.js` the same way it inlines the rule evaluator.
- `scripts/rules.mjs` — the standing-rule evaluator, shared by the scraper
  and inlined into the page by the build.
- `scripts/validate-data.mjs` — data integrity checks; also run by the build.
- `scripts/read-json.mjs` — JSON reads that fail loudly on corrupt files
  (only a missing file falls back to a default).
- `data/standing-rules.json` — the standing weekly rules (StrongStart,
  Thrive, library baby sessions, Parkgate) used by both scraper and page.
- `data/highlights.json` — the seasonal holiday list and sign-up cards,
  with `expiresAfter` dates so stale items hide themselves.

## Sources

See `data/sources.json` for the full registry. The page covers NVRC Parent
Participation Playtime and Karen Magnussen and Harry Jerome swims, SD44 StrongStart, Thrive,
Parkgate Society, NVDPL / NVCL / West Vancouver library programs, North Shore
Neighbourhood House, Capilano Community Services, and United Strangers
(currently paused).

Known fetch limits (recorded, not silently skipped):

- Capilano redirects non-browser requests to google.com, so the scraper
  records it as blocked and keeps the last verified dates. Its Dec 21–31
  holiday drop-ins were verified against the live calendar (crawled
  Dec 6, 2026) and are in the calendar.
- NVDPL's December post is a JS-rendered Wix page whose text shifts on
  every fetch, so the scraper skips hashing it (its `skipHash` flag) and
  watches its RSS feed for a new post instead (e.g. "January at the
  Library"). Before this fix the page flagged "changed" on every run.
- West Vancouver library returns 403 to the scraper.

Standing rules carried over from the original page:

- Anything at least partially inside 8:00am–5:00pm is shown (Alex's rule, Dec 8, 2026) — a swim running 1–6pm counts because 1–5pm is in the window. This is why the weekend public swims appear.
- Never add NSNH ballet or yoga, Capilano Move With Me, or United Strangers
  while its meetup is paused.
- Picks are stored per browser (localStorage key `ppgt-picks-v1`). They do
  not follow you between links or devices, so the page has Export picks
  (.json) and Import picks buttons in Your Plan to move them.
- Widget mode: open the page with `?widget=1` for the small glanceable view.

## Running it locally

```sh
npm test                 # parser tests (node --test scripts/*.test.mjs)
npm run validate         # data integrity checks for data/*.json
npm run lint             # Biome lint for scripts/ and site/app.js
node scripts/scrape.mjs   # fetch sources, update data/*.json (quiet days: no diff)
node scripts/scrape.mjs --dry-run  # report what would change, write nothing
node scripts/build.mjs     # rebuild dist/index.html (+ index.html for preview)
```

Node 20+, no runtime dependencies (Biome is a devDependency for linting).
Open `dist/index.html` (or the root `index.html`) in a browser to preview.
The parsers live in `scripts/parsers.mjs`, kept free of I/O so the tests can
import them; `scripts/scrape.mjs` is the daily runner that fetches and writes
data. Dates are computed in America/Vancouver (the scraper runs on UTC
runners), PDFs are hashed from their raw bytes, and event fields are
HTML-escaped at render with `javascript:` URLs rejected, so a malicious pick
file cannot inject markup.

## Adding a new NVRC session

Find the class on
[nvrc.perfectmind.com](https://nvrc.perfectmind.com) and add its
PerfectMind class ID(s), centre, weekday, and start time to the `nvrc` list
in `data/sources.json`, plus a matching entry in `data/events.json`'s
`sessions`. The scraper will then keep its skip dates in sync. If the class
is a weekly course with a new ID every week (like Toddler & Me), wire it via
`scoutUrl` + `scoutMatch` against its ScoutMySpot listing instead.
