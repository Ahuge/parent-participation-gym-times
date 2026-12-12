// Build the static site from site/index.html + site/styles.css + site/app.js
// and data/*.json.
// Usage: node scripts/build.mjs
// Writes dist/index.html (the GitHub Pages artifact) and index.html at the
// repo root (local preview; gitignored). The output is a single self-contained
// file: CSS and JS are inlined, so it works offline.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonOrDefault } from './read-json.mjs';
import { validateData } from './validate-data.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const events = readJsonOrDefault(join(root, 'data', 'events.json'), null);
if (!events) throw new Error('data/events.json is missing');
const { errors, warnings } = validateData(root);
for (const w of warnings) console.log(`warning: ${w}`);
if (errors.length) throw new Error(`data validation failed:\n${errors.map((e) => ` - ${e}`).join('\n')}`);

let html = readFileSync(join(root, 'site', 'index.html'), 'utf8');
const css = readFileSync(join(root, 'site', 'styles.css'), 'utf8');
let app = readFileSync(join(root, 'site', 'app.js'), 'utf8');

// JSON injected into an inline <script>: escape "<" so a scraped "</script>"
// can never break out of the tag, and use a function replacer so "$&" and
// friends in the data are never interpreted as replacement tokens.
const safeJsonForScript = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c');
const inject = (token, value) => {
  if (!app.includes(token)) throw new Error(`site/app.js is missing placeholder ${token}`);
  app = app.replace(token, () => value);
};

inject('/*__SESSIONS__*/[]', safeJsonForScript(events.sessions));
inject('/*__SWIM_SESSIONS__*/[]', safeJsonForScript(events.swimSessions));
inject('/*__SPECIAL_EVENTS__*/[]', safeJsonForScript(events.specialEvents));
inject('/*__SPECIAL_URLS__*/{}', safeJsonForScript(events.specialUrls));
inject('/*__GYM_URLS__*/{}', safeJsonForScript(events.gymUrls));
const standingRules = readJsonOrDefault(join(root, 'data', 'standing-rules.json'), null);
if (!standingRules) throw new Error('data/standing-rules.json is missing');
inject('/*__STANDING_RULES__*/[]', safeJsonForScript(standingRules.rules));
// The shared rule evaluator is dependency-free; strip its export and inline it.
const rulesEvalSrc = readFileSync(join(root, 'scripts', 'rules.mjs'), 'utf8').replace(/^export /gm, '');
inject('/*__RULES_EVAL__*/', rulesEvalSrc);
// The shared calendar logic (sessionEndOn, getEventsForDate, layoutTimeline)
// is dependency-free too; same treatment. It takes its data as a ctx the
// page assembles in PAGE_EVENTS_CTX, so the tests can feed it fixtures.
const calendarSrc = readFileSync(join(root, 'scripts', 'calendar.mjs'), 'utf8').replace(/^export /gm, '');
inject('/*__CALENDAR__*/', calendarSrc);
const ruleExceptions = readJsonOrDefault(join(root, 'data', 'rule-exceptions.json'), {});
inject('/*__RULE_EXCEPTIONS__*/{}', safeJsonForScript(ruleExceptions));
const highlights = readJsonOrDefault(join(root, 'data', 'highlights.json'), null);
if (!highlights) throw new Error('data/highlights.json is missing');
inject('/*__HIGHLIGHTS__*/{ holidays: [], signups: [], notice: null }', safeJsonForScript(highlights));

// Inline the assets so the output is one file.
if (!html.includes('<link rel="stylesheet" href="styles.css">')) throw new Error('site/index.html is missing the styles.css link');
html = html.replace('<link rel="stylesheet" href="styles.css">', () => `<style>\n${css}</style>`);
if (!html.includes('<script src="app.js"></script>')) throw new Error('site/index.html is missing the app.js script');
html = html.replace('<script src="app.js"></script>', () => `<script>\n${app}\n</script>`);

// The visible "last checked" stamp: the date of the most recent scrape
// (data/last-checked.json, written by the scraper and never committed), so
// the page shows today's check even on a quiet day with no data changes.
// Falls back to the last data change when no scrape has run here.
const lastChecked = readJsonOrDefault(join(root, 'data', 'last-checked.json'), null);
const updated = lastChecked?.date ?? events.updated ?? new Date().toISOString().slice(0, 10);
html = html.replaceAll('__UPDATED__', updated);

mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist', 'index.html'), html);
writeFileSync(join(root, 'index.html'), html);
// PWA files are separate from the single self-contained page, so copy them
// into dist/ (the Pages artifact) alongside it. The service worker must sit
// next to index.html to control the whole sub-path.
for (const f of ['manifest.webmanifest', 'sw.js', 'icon-192.png', 'icon-512.png']) {
  copyFileSync(join(root, 'site', f), join(root, 'dist', f));
}
console.log(`Built dist/index.html (${events.sessions.length} weekly sessions, ${events.specialEvents.length} special events, ${events.swimSessions.length} swim sessions; data updated ${events.updated})`);
