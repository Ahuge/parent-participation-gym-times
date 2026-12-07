// Daily scraper for Parent Participation Gym Times.
// Usage: node scripts/scrape.mjs
// - Fetches all 20 wired NVRC sessions and reconciles the weekly session
//   dates they list against data/events.json (skip/only dates).
//   PerfectMind only shows the next few sessions per class ("Load more"),
//   so a date is only treated as cancelled when it falls on or before the
//   latest date that class page actually lists. A class gets a new ID each
//   term, so sources.json can list several IDs per session and the scraper
//   merges them. Harry Jerome Toddler & Me is a course with a new ID every
//   week, so it is read from ScoutMySpot's JSON-LD instead.
// - Parses Thrive, Capilano, NSNH and NVCL structurally: dated events are
//   merged into data/events.json, and dates the page's standing weekly rules
//   would show but the live calendar does not list become rule exceptions
//   in data/rule-exceptions.json (the template applies them at render).
// - Every other source is fetched, hashed, and keyword-scanned so a change
//   is flagged even when its layout cannot be parsed yet.
// - The scraper never invents event dates from a page it cannot parse, and
//   never adds the excluded programs (NSNH ballet/yoga, Capilano Move With
//   Me, United Strangers while paused).
// - A fetch that lands on google.com is a bot block (Capilano does this),
//   not a success: it is recorded as blocked and the last verified dates
//   are kept. Never fails the workflow on one bad source.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const eventsPath = join(root, 'data', 'events.json');
const exceptionsPath = join(root, 'data', 'rule-exceptions.json');
const sources = JSON.parse(readFileSync(join(root, 'data', 'sources.json'), 'utf8'));
const events = JSON.parse(readFileSync(eventsPath, 'utf8'));
let ruleExceptions = {};
try { ruleExceptions = JSON.parse(readFileSync(exceptionsPath, 'utf8')); } catch { /* first run */ }

const today = new Date();
const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
const WIDGET_ID = 'a28b2c65-61af-407f-80d1-eaa58f30a94a';

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseMDY = (s) => {
  const [m, d, y] = s.split('/').map(Number);
  return new Date(2000 + y, m - 1, d);
};
const MONTHS = { January: 0, February: 1, March: 2, April: 3, May: 4, June: 5, July: 6, August: 7, September: 8, October: 9, November: 10, December: 11 };
// Year for a month/day seen on a source page: the current year, unless the
// date would be more than 45 days in the past, in which case next year.
function yearFor(monthName, day) {
  const cand = new Date(today.getFullYear(), MONTHS[monthName], day);
  const floor = new Date(today);
  floor.setDate(floor.getDate() - 45);
  return cand < floor ? today.getFullYear() + 1 : today.getFullYear();
}
const stripHtml = (html) => html
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
  .replace(/&#8211;|&#8212;/g, '-').replace(/&#038;/g, '&')
  .replace(/\s+/g, ' ').trim();

async function fetchText(url, timeoutMs = 20000) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'user-agent': 'parent-participation-gym-times daily scraper (personal family calendar; +https://github.com/Ahuge/parent-participation-gym-times)', accept: 'text/html,application/pdf,*/*' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const finalUrl = res.url;
  if (/google\.com/.test(new URL(finalUrl).hostname)) throw new Error(`blocked: redirected to ${finalUrl}`);
  return { status: res.status, text: await res.text(), contentType: res.headers.get('content-type') ?? '' };
}

const changes = [];
const sourceChecks = [];
let previousChecks = {};
try { previousChecks = JSON.parse(readFileSync(join(root, 'data', 'source-checks.json'), 'utf8')).byId ?? {}; } catch { /* first run */ }

// Merge a dated special event into events.json (dedup by title+date).
// Returns true when it added or changed something.
function upsertSpecial(ev) {
  const i = events.specialEvents.findIndex((e) => e.title === ev.title && e.date === ev.date);
  if (i >= 0) {
    const cur = events.specialEvents[i];
    if (JSON.stringify(cur) !== JSON.stringify({ ...cur, ...ev })) {
      events.specialEvents[i] = { ...cur, ...ev };
      return true;
    }
    return false;
  }
  events.specialEvents.push(ev);
  return true;
}
function removeSpecial(predicate, why) {
  const before = events.specialEvents.length;
  events.specialEvents = events.specialEvents.filter((e) => !predicate(e));
  return events.specialEvents.length !== before ? why : null;
}

// ---- NVRC: reconcile weekly session dates ---------------------------------
for (const wired of sources.nvrc) {
  const label = `NVRC ${wired.centre} (day ${wired.day}, ${wired.start})`;
  const check = { id: `nvrc-${wired.centre}-${wired.day}-${wired.start}`, name: label, kind: wired.scoutUrl ? 'scout' : 'perfectmind' };
  try {
    let observed = [];
    if (wired.scoutUrl) {
      check.url = wired.scoutUrl;
      const { text } = await fetchText(wired.scoutUrl);
      // ScoutMySpot embeds a JSON-LD script block with Event entries.
      for (const m of text.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
        let data;
        try { data = JSON.parse(m[1]); } catch { continue; }
        const nodes = Array.isArray(data) ? data : [data];
        for (const n of nodes) {
          if (n?.['@type'] === 'Event' && n.name === wired.scoutMatch && n.startDate) {
            observed.push({ date: String(n.startDate).slice(0, 10) });
          }
        }
      }
    } else {
      const ids = wired.perfectMindClassIds ?? [wired.perfectMindClassId];
      check.url = `https://nvrc.perfectmind.com/23734/Clients/BookMe4LandingPages/Class?widgetId=${WIDGET_ID}&classId=${ids[0]}`;
      for (const classId of ids) {
        const url = `https://nvrc.perfectmind.com/23734/Clients/BookMe4LandingPages/Class?widgetId=${WIDGET_ID}&classId=${classId}`;
        const { text } = await fetchText(url);
        const plain = stripHtml(text);
        // Session rows look like: Mon 12/14/26 09:30 AM - 11:30 AM
        for (const m of plain.matchAll(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(\d{1,2}\/\d{1,2}\/\d{2})\s+(\d{1,2}:\d{2}\s*[AP]M)\s*-\s*(\d{1,2}:\d{2}\s*[AP]M)/g)) {
          observed.push({ date: iso(parseMDY(m[1])), start: m[2], end: m[3] });
        }
      }
    }
    check.status = 'ok';
    check.observedSessions = observed.length;
    check.observedDates = [...new Set(observed.map((o) => o.date))].sort();
    if (!observed.length) {
      check.note = 'No session rows parsed; left unchanged.';
      sourceChecks.push(check);
      continue;
    }
    const maxObserved = check.observedDates.at(-1);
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
      // Parkgate-style: the class only runs on the dates the source lists.
      const only = [...observedSet].sort();
      if (JSON.stringify(only) !== JSON.stringify(session.only)) {
        changes.push(`${label}: only-dates ${JSON.stringify(session.only)} -> ${JSON.stringify(only)}`);
        session.only = only;
      }
    } else {
      const after = [...skip].sort();
      if (JSON.stringify(after) !== JSON.stringify(before)) {
        changes.push(`${label}: skip ${JSON.stringify(before)} -> ${JSON.stringify(after)} (missing vs source through ${maxObserved})`);
        session.skip = after;
      }
      if (session.skip?.length === 0) delete session.skip;
    }
    // Time changes on observed sessions.
    for (const o of observed) {
      if (!o.start) continue;
      const to24 = (t) => {
        const m = t.match(/(\d{1,2}):(\d{2})\s*([AP])M/);
        let h = Number(m[1]);
        if (m[3] === 'P' && h !== 12) h += 12;
        if (m[3] === 'A' && h === 12) h = 0;
        return `${String(h).padStart(2, '0')}:${m[2]}`;
      };
      if (to24(o.start) !== session.start) {
        changes.push(`${label}: start ${session.start} -> ${to24(o.start)} on ${o.date}`);
      }
    }
  } catch (err) {
    check.status = 'error';
    check.error = String(err.message ?? err);
  }
  sourceChecks.push(check);
}

// ---- Structured parsers for the other providers ----------------------------

// Thrive: the calendar page lists "Events for December 7th 9:30 am - 11:30 am
// Learning Together Through Play - Morning Maplewood ...". Compare the dated
// events against the template's standing rules and record exceptions.
function parseThrive(plain) {
  const blocks = [];
  const re = /Events for (January|February|March|April|May|June|July|August|September|October|November|December) (\d+)(?:st|nd|rd|th)\s+/g;
  let m;
  const starts = [];
  while ((m = re.exec(plain))) starts.push({ month: m[1], day: Number(m[2]), idx: m.index + m[0].length });
  for (let i = 0; i < starts.length; i++) {
    // slice from this block's start to the next "Events for" marker
    const nextIdx = plain.indexOf('Events for ', starts[i].idx);
    const body = plain.slice(starts[i].idx, nextIdx >= 0 ? nextIdx : plain.length);
    const year = yearFor(starts[i].month, starts[i].day);
    const ds = `${year}-${String(MONTHS[starts[i].month] + 1).padStart(2, '0')}-${String(starts[i].day).padStart(2, '0')}`;
    blocks.push({ date: ds, body, empty: /^\s*No Events/.test(body) });
  }
  const programs = { pancakes: [], learningTogether: [], babyBasics: [] };
  for (const b of blocks) {
    if (b.empty) continue;
    const entries = [...b.body.matchAll(/(\d{1,2}:\d{2}\s*[ap]m)\s*-\s*(\d{1,2}:\d{2}\s*[ap]m)\s+([^0-9]+?)(?=\d{1,2}:\d{2}\s*[ap]m|$)/gi)]
      .map((e) => ({ start: e[1].trim(), title: e[3].trim() }));
    for (const { start, title } of entries) {
      if (/Pancakes/.test(title)) programs.pancakes.push(b.date);
      else if (/Learning Together Through Play/.test(title) && /Maplewood/.test(title) && /Morning/.test(title)) programs.learningTogether.push(b.date);
      // Baby Basics runs twice some Thursdays (morning + afternoon); the
      // page's standing entry is the 1:00-2:30 afternoon session.
      else if (/Baby Basics/.test(title) && /Maplewood/.test(title) && (/Afternoon/.test(title) || /^1:00 pm/.test(start))) programs.babyBasics.push(b.date);
    }
  }
  for (const k of Object.keys(programs)) programs[k] = [...new Set(programs[k])].sort();
  return { blocks, programs };
}

// Capilano: the Tribe calendar lists "December 7 @ 10:30 am - 12:00 pm" then
// "# Family Playgroup (Newborn to 5 years)". Merge dated drop-ins.
function parseCapilano(plain) {
  const out = [];
  const re = /(January|February|March|April|May|June|July|August|September|October|November|December) (\d+)\s+@\s+10:30 am - 12:00 pm\s+# (Family Playgroup \(Newborn to 5 years\)|Play & Ask \(Newborn to 30 months\)|Family Playgroup \(Newborn to 30 months\))/g;
  let m;
  while ((m = re.exec(plain))) {
    const year = yearFor(m[1], Number(m[2]));
    const ds = `${year}-${String(MONTHS[m[1]] + 1).padStart(2, '0')}-${String(Number(m[2])).padStart(2, '0')}`;
    const isWed = new Date(year, MONTHS[m[1]], Number(m[2])).getDay() === 3;
    if (m[3] === 'Family Playgroup (Newborn to 5 years)') {
      out.push({ date: ds, title: 'Family Playgroup (newborn–5) — Capilano at Lions Gate', venue: isWed ? 'Lions Gate Community Recreation Centre · Newborn–5 · By donation · First-come · Wednesday includes library storytime' : 'Lions Gate Community Recreation Centre · Newborn–5 · By donation · First-come, first-served', start: '10:30', end: '12:00', kids: ['jasper', 'gemma'], kind: 'Family playgroup', source: 'capilano' });
    } else if (m[3] === 'Play & Ask (Newborn to 30 months)') {
      out.push({ date: ds, title: 'Play & Ask (newborn–30 mo) — Capilano at Lions Gate', venue: 'Lions Gate Community Recreation Centre · Newborn–30 mo · Jasper at upper age edge · By donation · First-come', start: '10:30', end: '12:00', kids: ['jasper', 'gemma'], kind: 'Family playgroup', source: 'capilano' });
    } else {
      out.push({ date: ds, title: 'Family Playgroup (newborn–30 mo) — Capilano at Lions Gate', venue: 'Lions Gate Community Recreation Centre · Newborn–30 mo · Jasper at upper age edge · By donation · First-come', start: '10:30', end: '12:00', kids: ['jasper', 'gemma'], kind: 'Family playgroup', source: 'capilano' });
    }
  }
  return out;
}

// NSNH: the family-programs page text carries no session dates (they live in
// the flyer PDF), so this watches for a January schedule and any explicit
// dated playgroup mentions, and flags the watched Sunshine Song series.
function parseNsnh(plain) {
  const found = [];
  const re = /(January|February|March|April|May|June|July|August|September|October|November|December) (\d{1,2})(?:st|nd|rd|th)?/g;
  let m;
  while ((m = re.exec(plain))) found.push(`${m[1]} ${m[2]}`);
  return found;
}

// NVCL: best effort — the calendar is a JS app, so look for dated
// "Baby Storytime" mentions in whatever text the page returns.
function parseNvcl(plain) {
  const out = [];
  const re = /(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),?\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})/g;
  let m;
  while ((m = re.exec(plain))) {
    const year = yearFor(m[1], Number(m[2]));
    out.push(`${year}-${String(MONTHS[m[1]] + 1).padStart(2, '0')}-${String(Number(m[2])).padStart(2, '0')}`);
  }
  return [...new Set(out)].sort();
}

const parsers = {
  async thrive(check, plain) {
    const { blocks, programs } = parseThrive(plain);
    check.parsed = { blocks: blocks.length, coverage: blocks.length ? `${blocks[0].date}..${blocks.at(-1).date}` : null, programs };
    if (!blocks.length) { check.note = 'No date blocks parsed; left unchanged.'; return; }
    const lo = blocks[0].date, hi = blocks.at(-1).date;
    // Standing rules as they appear in the template. Exceptions are dates
    // inside coverage where the rule would show a session but the live
    // calendar has none (Dec 21 Learning Together is covered by a special
    // event in the template, and Dec 22-31 / Dec 27 / Jan 3 are already
    // excluded there, so they are not exceptions). Past dates never become
    // exceptions; only today onward matters.
    const rules = [
      { id: 'pancakes', dates: programs.pancakes, expected: (d) => d.getDay() === 0 && d.toISOString().slice(0, 10) !== '2026-12-27' && d.toISOString().slice(0, 10) !== '2027-01-03' },
      { id: 'learningTogether', dates: programs.learningTogether, expected: (d) => d.getDay() >= 1 && d.getDay() <= 4 && !(d.toISOString().slice(0, 10) >= '2026-12-22' && d.toISOString().slice(0, 10) <= '2026-12-31') && d.toISOString().slice(0, 10) !== '2026-12-21' },
      { id: 'babyBasics', dates: programs.babyBasics, expected: (d) => d.getDay() === 4 && !(d.toISOString().slice(0, 10) >= '2026-12-22' && d.toISOString().slice(0, 10) <= '2026-12-31') },
    ];
    for (const rule of rules) {
      const have = new Set(rule.dates);
      const off = [];
      const startFrom = lo < todayStr ? todayStr : lo;
      for (let d = new Date(startFrom + 'T12:00:00'); iso(d) <= hi; d.setDate(d.getDate() + 1)) {
        const ds = iso(d);
        if (rule.expected(d) && !have.has(ds)) off.push(ds);
      }
      const before = (ruleExceptions[rule.id]?.off ?? []).slice().sort();
      if (JSON.stringify(off.sort()) !== JSON.stringify(before)) {
        changes.push(`Thrive ${rule.id}: rule exceptions ${JSON.stringify(before)} -> ${JSON.stringify(off.sort())}`);
      }
      ruleExceptions[rule.id] = { off: off.sort(), coverage: `${lo}..${hi}` };
    }
  },
  async capilano(check, plain) {
    const found = parseCapilano(plain);
    check.parsed = { datedDropIns: found.length, dates: found.map((f) => f.date) };
    if (!found.length) { check.note = 'No dated drop-ins parsed; kept last verified dates.'; return; }
    let added = 0, removed = 0;
    for (const ev of found) if (upsertSpecial(ev)) added++;
    // Drop Capilano sessions the live calendar no longer lists (future only).
    const liveKeys = new Set(found.map((f) => `${f.title}|${f.date}`));
    const gone = events.specialEvents.filter((e) => e.source === 'capilano' && e.date >= todayStr && !liveKeys.has(`${e.title}|${e.date}`));
    if (gone.length) {
      events.specialEvents = events.specialEvents.filter((e) => !(e.source === 'capilano' && e.date >= todayStr && !liveKeys.has(`${e.title}|${e.date}`)));
      removed = gone.length;
    }
    if (added || removed) changes.push(`Capilano: ${added} dated drop-in(s) added/updated, ${removed} no longer listed`);
  },
  async nsnh(check, plain) {
    const mentions = parseNsnh(plain);
    check.parsed = { monthDayMentions: mentions.slice(0, 12) };
    const january = /January/i.test(plain);
    check.note = january ? 'January mentioned on the page — check whether the January playgroup schedule is posted.' : 'No January schedule on the page yet.';
    if (january) changes.push('NSNH: "January" now appears on the family-programs page — review whether the January playgroup schedule is posted');
  },
  async nvcl(check, plain) {
    const dates = parseNvcl(plain);
    check.parsed = { datedMentions: dates };
    if (!dates.length) { check.note = 'No dated Baby Storytime mentions parsed; Friday rule stands.'; return; }
    // Baby Storytime runs Fridays except Dec 25 and Jan 1.
    const off = [];
    const lo = dates[0], hi = dates.at(-1);
    const startFrom = lo < todayStr ? todayStr : lo;
    for (let d = new Date(startFrom + 'T12:00:00'); iso(d) <= hi; d.setDate(d.getDate() + 1)) {
      const ds = iso(d);
      if (d.getDay() === 5 && ds !== '2026-12-25' && ds !== '2027-01-01' && !dates.includes(ds)) off.push(ds);
    }
    const before = (ruleExceptions.babyStorytime?.off ?? []).slice().sort();
    if (JSON.stringify(off.sort()) !== JSON.stringify(before)) changes.push(`NVCL Baby Storytime: rule exceptions ${JSON.stringify(before)} -> ${JSON.stringify(off.sort())}`);
    ruleExceptions.babyStorytime = { off: off.sort(), coverage: `${lo}..${hi}` };
  },
  async 'nvdpl-rss'(check) {
    // The December post is a JS-rendered Wix page, so watch the RSS feed
    // for a new post (e.g. "January at the Library") instead.
    const { text } = await fetchText('https://www.nvdpl.ca/blog-feed.xml');
    const titles = [...text.matchAll(/<item>[\s\S]*?<title><!\[CDATA\[([^\]]+)\]\]><\/title>/g)].map((m) => m[1]);
    check.parsed = { latestPosts: titles.slice(0, 5) };
    const january = titles.find((t) => /January/i.test(t));
    if (january) changes.push(`NVDPL: new post "${january}" — review for new Baby Social / Babytime / Family Funtime dates`);
  },
};

// ---- Every other source: fetch, hash, keyword-scan, then parse -------------
for (const page of sources.pages) {
  const check = { id: page.id, name: page.name, url: page.url, kind: page.parser ? `page+${page.parser}` : 'page' };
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
    if (page.parser && parsers[page.parser]) {
      try { await parsers[page.parser](check, plain); }
      catch (perr) { check.parserError = String(perr.message ?? perr); }
    }
  } catch (err) {
    check.status = 'error';
    check.error = String(err.message ?? err);
  }
  sourceChecks.push(check);
}

events.updated = todayStr;
events.specialEvents.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
writeFileSync(eventsPath, JSON.stringify(events, null, 2) + '\n');
writeFileSync(exceptionsPath, JSON.stringify(ruleExceptions, null, 2) + '\n');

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
