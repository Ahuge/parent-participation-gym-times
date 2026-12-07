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

1. Runs `node scripts/scrape.mjs`, which
   - fetches the wired NVRC PerfectMind class pages and reconciles the weekly
     session dates they list against `data/events.json` (adding/removing
     `skip` dates and updating `only` dates), and
   - fetches every other source page, hashes its visible text, and records
     changes in `data/scraped.json` for review. It never invents event dates
     from a page it cannot parse.
2. Runs `node scripts/build.mjs`, which injects `data/events.json` into
   `site/template.html` and writes `index.html` at the repo root.
3. Commits any changes to `data/` and `index.html`, pushes, and deploys the
   result to GitHub Pages.

## Sources

See `data/sources.json` for the full registry. The page covers NVRC Parent
Participation Playtime and Karen Magnussen swims, SD44 StrongStart, Thrive,
Parkgate Society, NVDPL / NVCL / West Vancouver library programs, North Shore
Neighbourhood House, Capilano Community Services, and United Strangers
(currently paused).

Standing rules carried over from the original page:

- Only Karen Magnussen swims fitting entirely inside 8:00am–5:00pm are shown.
- Never add NSNH ballet or yoga, Capilano Move With Me, or Capilano's
  unverified Dec 21–24 / Dec 28–31 holiday drop-ins.
- United Strangers stays out of the calendar while its meetup is paused.

## Running it locally

```sh
node scripts/scrape.mjs   # fetch sources, update data/events.json + data/scraped.json
node scripts/build.mjs     # rebuild index.html from site/template.html
```

Node 20+, no dependencies. Open `index.html` in a browser to preview.

## Adding a new NVRC session

Find the class on
[nvrc.perfectmind.com](https://nvrc.perfectmind.com) and add its
`perfectMindClassId`, centre, weekday, and start time to the `nvrc` list in
`data/sources.json`, plus a matching entry in `data/events.json`'s
`sessions`. The scraper will then keep its skip dates in sync.
