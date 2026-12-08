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
   - fetches all 20 wired NVRC sessions and reconciles the weekly session
     dates they list against `data/events.json` (adding/removing `skip`
     dates and updating `only` dates). A class gets a new PerfectMind ID
     each term, so `data/sources.json` can list several IDs per session and
     the scraper merges them. Harry Jerome Toddler & Me is a course with a
     new ID every week, so it is read from ScoutMySpot's JSON-LD instead.
   - parses Thrive, Capilano, NSNH and NVCL structurally: dated events are
     merged into `data/events.json`, and dates a standing weekly rule would
     show but the live calendar does not list become rule exceptions in
     `data/rule-exceptions.json`, which the template applies at render.
     (First catch, Dec 7, 2026: the Thrive calendar has no Learning
     Together at Maplewood on Thu Dec 10 or Thu Dec 17, and no Baby Basics
     on Dec 17, even though the standing rules said otherwise.)
   - fetches every other source page, hashes its visible text, and records
     changes in `data/scraped.json` for review. It never invents event dates
     from a page it cannot parse.
2. Runs `node scripts/build.mjs`, which injects `data/events.json` and
   `data/rule-exceptions.json` into `site/template.html` and writes
   `index.html` at the repo root. The build also stamps the visible
   "Schedules last checked …" line under the calendar. `index.html` is a
   build artifact and is not committed; the workflow uploads the workspace
   as built.
3. Commits any changes to `data/`, pushes (rebasing first, so a push that
   lands on main mid-run does not break it), and deploys the result to
   GitHub Pages. If the run fails, a second job opens one `scrape-failure`
   issue (only if none is already open) so the breakage is visible without
   watching the Actions tab.

## Sources

See `data/sources.json` for the full registry. The page covers NVRC Parent
Participation Playtime and Karen Magnussen swims, SD44 StrongStart, Thrive,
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

- Only Karen Magnussen swims fitting entirely inside 8:00am–5:00pm are shown.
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
node scripts/scrape.mjs   # fetch sources, update data/events.json + data/scraped.json
node scripts/build.mjs     # rebuild index.html from site/template.html
```

Node 20+, no dependencies. Open `index.html` in a browser to preview.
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
