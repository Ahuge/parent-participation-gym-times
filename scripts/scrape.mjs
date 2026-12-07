// Daily scraper for Parent Participation Gym Times.
// Usage: node scripts/scrape.mjs
// - Fetches the wired NVRC PerfectMind class pages and reconciles the weekly
//   session dates they list against data/events.json (skip/only dates).
//   PerfectMind only shows the next few sessions per class ("Load more"),
//   so a date is only treated as cancelled when it falls on or before the
//   latest date that class page actually lists.
// - Fetches every other source page, hashes it, and keyword-scans the text.
//   A changed hash is recorded in data/scraped.json (and data/source-checks.json)
//   so a human can review it; the scraper never invents event dates from a
//   page it cannot parse, and never adds the excluded programs
//   (NSNH ballet/yoga, Capilano Move With Me, Capilano's unverified
//   Dec 21-24 / Dec 28-31 holiday drop-ins).
// - Never fails the workflow on one bad source: failures are recorded.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const eventsPath = join(root, 'data', 'events.json');
const sources = JSON.parse(readFileSync(join(root, 'data', 'sources.json'), 'utf8'));
const events = JSON.parse(readFileSync(eventsPath, 'utf8'));

const today = new Date();
const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
const WIDGET_ID = 'a28b2c65-61af-407f-80d1-eaa58f30a94a';

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseMDY = (s) => {
  const [m, d, y] = s.split('/').map(Number);
  return new Date(2000 + y, m - 1, d);
};
const stripHtml = (html) => html
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
  .replace(/\s+/g, ' ').trim();

async function fetchText(url, timeoutMs = 20000) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'user-agent': 'parent-participation-gym-times daily scraper (personal family calendar; +https://github.com/Ahuge/parent-participation-gym-times)', accept: 'text/html,application/pdf,*/*' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { status: res.status, text: await res.text(), contentType: res.headers.get('content-type') ?? '' };
}

const changes = [];
const sourceChecks = [];
let previousChecks = {};
try { previousChecks = JSON.parse(readFileSync(join(root, 'data', 'source-checks.json'), 'utf8')).byId ?? {}; } catch { /* first run */ }

// ---- NVRC PerfectMind: reconcile weekly session dates -----------------------
for (const wired of sources.nvrc) {
  const url = `https://nvrc.perfectmind.com/23734/Clients/BookMe4LandingPages/Class?widgetId=${WIDGET_ID}&classId=${wired.perfectMindClassId}`;
  const check = { id: `nvrc-${wired.centre}-${wired.day}-${wired.start}`, name: `NVRC ${wired.centre} (day ${wired.day}, ${wired.start})`, url, kind: 'perfectmind' };
  try {
    const { text } = await fetchText(url);
    const plain = stripHtml(text);
    // Session rows look like: Mon 12/14/26 09:30 AM - 11:30 AM
    const observed = [...plain.matchAll(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(\d{1,2}\/\d{1,2}\/\d{2})\s+(\d{1,2}:\d{2}\s*[AP]M)\s*-\s*(\d{1,2}:\d{2}\s*[AP]M)/g)]
      .map((m) => ({ date: iso(parseMDY(m[1])), start: m[2], end: m[3] }));
    check.status = 'ok';
    check.observedSessions = observed.length;
    check.observedDates = observed.map((o) => o.date);
    if (!observed.length) {
      check.note = 'No session rows parsed; left unchanged.';
      sourceChecks.push(check);
      continue;
    }
    const maxObserved = observed.map((o) => o.date).sort().at(-1);
    const session = events.sessions.find((s) => s.centre === wired.centre && s.day === wired.day && s.start === wired.start);
    if (!session) {
      check.note = 'No matching weekly session in events.json; left unchanged.';
      sourceChecks.push(check);
      continue;
    }
    // Expected weekly dates from tomorrow through the latest date the page
    // lists. PerfectMind lists upcoming sessions, so today's session is
    // already gone from the list once its day is under way; starting
    // tomorrow avoids flagging today's session as cancelled.
    const expected = [];
    const startDay = new Date(today);
    startDay.setDate(startDay.getDate() + 1);
    for (let d = startDay; iso(d) <= maxObserved; d.setDate(d.getDate() + 1)) {
      if (d.getDay() === wired.day) expected.push(iso(d));
    }
    const observedSet = new Set(observed.map((o) => o.date));
    const missing = expected.filter((ds) => !observedSet.has(ds));
    const skip = new Set(session.skip ?? []);
    const before = [...skip].sort();
    // Prune skip dates that are already past; they can never matter again.
    for (const ds of [...skip]) if (ds < todayStr) skip.delete(ds);
    for (const ds of missing) skip.add(ds);
    // A date that was skipped but now appears on the class page runs again.
    for (const ds of [...skip]) if (observedSet.has(ds) && ds <= maxObserved) skip.delete(ds);
    if (session.only) {
      // Parkgate-style: the class only runs on the dates PerfectMind lists.
      const only = observed.map((o) => o.date).sort();
      if (JSON.stringify(only) !== JSON.stringify(session.only)) {
        changes.push(`NVRC ${wired.centre} (day ${wired.day}): only-dates ${JSON.stringify(session.only)} -> ${JSON.stringify(only)}`);
        session.only = only;
      }
    } else {
      const after = [...skip].sort();
      if (JSON.stringify(after) !== JSON.stringify(before)) {
        changes.push(`NVRC ${wired.centre} (day ${wired.day}, ${wired.start}): skip ${JSON.stringify(before)} -> ${JSON.stringify(after)} (missing vs PerfectMind through ${maxObserved})`);
        session.skip = after;
      }
      if (session.skip?.length === 0) delete session.skip;
    }
    // Time changes on observed sessions.
    for (const o of observed) {
      const to24 = (t) => {
        const m = t.match(/(\d{1,2}):(\d{2})\s*([AP])M/);
        let h = Number(m[1]);
        if (m[3] === 'P' && h !== 12) h += 12;
        if (m[3] === 'A' && h === 12) h = 0;
        return `${String(h).padStart(2, '0')}:${m[2]}`;
      };
      if (to24(o.start) !== session.start) {
        changes.push(`NVRC ${wired.centre} (day ${wired.day}): start ${session.start} -> ${to24(o.start)} on ${o.date}`);
      }
    }
  } catch (err) {
    check.status = 'error';
    check.error = String(err.message ?? err);
  }
  sourceChecks.push(check);
}

// ---- Every other source: fetch, hash, keyword-scan --------------------------
for (const page of sources.pages) {
  const check = { id: page.id, name: page.name, url: page.url, kind: 'page' };
  try {
    const { text, contentType } = await fetchText(page.url);
    const plain = contentType.includes('pdf') ? '' : stripHtml(text);
    // Hash the visible text, not the raw HTML: some pages (Cloudflare
    // challenge scripts, rotating tokens) change on every fetch even when
    // the content is identical. PDFs are hashed raw.
    const hash = createHash('sha256').update(contentType.includes('pdf') ? text : plain).digest('hex');
    check.status = 'ok';
    check.hash = hash;
    check.changed = previousChecks[page.id]?.hash !== undefined && previousChecks[page.id].hash !== hash;
    check.contentType = contentType;
    check.matches = [];
    for (const kw of page.keywords ?? []) {
      const idx = plain.toLowerCase().indexOf(kw.toLowerCase());
      if (idx >= 0) check.matches.push(plain.slice(Math.max(0, idx - 60), idx + kw.length + 120).trim());
    }
    if (check.changed) changes.push(`Source changed: ${page.name} (${page.url})`);
  } catch (err) {
    check.status = 'error';
    check.error = String(err.message ?? err);
  }
  sourceChecks.push(check);
}

events.updated = todayStr;
writeFileSync(eventsPath, JSON.stringify(events, null, 2) + '\n');

const scraped = {
  runAt: new Date().toISOString(),
  runDate: todayStr,
  changes,
  sources: sourceChecks,
};
writeFileSync(join(root, 'data', 'scraped.json'), JSON.stringify(scraped, null, 2) + '\n');
const byId = {};
for (const c of sourceChecks) byId[c.id] = { hash: c.hash, status: c.status, checkedAt: scraped.runAt };
writeFileSync(join(root, 'data', 'source-checks.json'), JSON.stringify({ updated: scraped.runAt, byId }, null, 2) + '\n');

console.log(`Scrape ${todayStr}: ${changes.length} change(s), ${sourceChecks.filter((c) => c.status === 'ok').length}/${sourceChecks.length} sources ok`);
for (const c of changes) console.log(' -', c);
for (const c of sourceChecks.filter((c) => c.status !== 'ok')) console.log(' !', c.id, c.error);
