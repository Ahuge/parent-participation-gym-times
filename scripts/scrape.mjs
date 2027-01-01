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
// - Parses Thrive, Capilano, NSNH, NVCL and Harry Jerome public swims
//   structurally: dated events are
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
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { iso, stripHtml, parsePerfectMindRows, parseThrive, parseCapilano, parseNsnh, parseNvcl, parseHarryJeromeSwims, isVerifiedAbsentSwim, to24, nextMonthName, vancouverDateString } from './parsers.mjs';
import { fetchText, mapWithConcurrency } from './lib/utils.mjs';
import { ruleApplies } from './rules.mjs';
import { readJsonOrDefault } from './read-json.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const eventsPath = join(root, 'data', 'events.json');
const exceptionsPath = join(root, 'data', 'rule-exceptions.json');
const sources = JSON.parse(readFileSync(join(root, 'data', 'sources.json'), 'utf8'));
const standingRules = JSON.parse(readFileSync(join(root, 'data', 'standing-rules.json'), 'utf8')).rules;
const ruleById = Object.fromEntries(standingRules.map((r) => [r.id, r]));

// --dry-run prints what would change and writes nothing.
const DRY_RUN = process.argv.includes('--dry-run');
function writeJson(path, obj) {
  const text = `${JSON.stringify(obj, null, 2)}\n`;
  if (DRY_RUN) { console.log(`[dry-run] would write ${basename(path)}`); return; }
  writeFileSync(path, text);
}
const events = JSON.parse(readFileSync(eventsPath, 'utf8'));
const ruleExceptions = readJsonOrDefault(exceptionsPath, {});
// Snapshots for change detection: only files whose content actually changed
// get rewritten, so a quiet day produces no git diff at all.
const stripUpdated = (obj) => JSON.stringify(obj, (k, v) => (k === 'updated' ? undefined : v));
const eventsBefore = stripUpdated(events);
const exceptionsBefore = JSON.stringify(ruleExceptions);

// "Today" in America/Vancouver, not the machine's local date: GitHub
// Actions runners run on UTC, so after 5pm Pacific a machine-local date
// would already be tomorrow there. `today` is that Vancouver date at noon
// local time, so iso() renders it identically on any machine.
const todayStr = vancouverDateString();
const today = new Date(`${todayStr}T12:00:00`);
const WIDGET_ID = 'a28b2c65-61af-407f-80d1-eaa58f30a94a';

const changes = [];
const sourceChecks = [];
const previousChecks = readJsonOrDefault(join(root, 'data', 'source-checks.json'), {}).byId ?? {};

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
// Each wired session is independent (its own session object), so they run
// concurrently with a limit of 4; results merge back in registry order.
async function checkNvrc(wired) {
  const label = `NVRC ${wired.centre} (day ${wired.day}, ${wired.start})`;
  const check = { id: `nvrc-${wired.centre}-${wired.day}-${wired.start}`, name: label, kind: wired.scoutUrl ? 'scout' : 'perfectmind' };
  try {
    const observed = [];
    if (wired.scoutUrl) {
      check.url = wired.scoutUrl;
      const { text } = await fetchText(wired.scoutUrl);
      // ScoutMySpot embeds a JSON-LD script block with Event entries.
      for (const m of text.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
        let data;
        try { data = JSON.parse(m[1]); } catch { continue; }
        const nodes = Array.isArray(data) ? data : [data];
        for (const n of nodes) {
          // Prefix match: the holiday Toddler & Me variant ends 10:30, not
          // 10:00, and an exact title match read Dec 27 / Jan 3 as absent.
          if (n?.['@type'] === 'Event' && n.name?.startsWith(wired.scoutMatch) && n.startDate) {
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
        observed.push(...parsePerfectMindRows(plain));
      }
    }
    check.status = 'ok';
    check.observedSessions = observed.length;
    check.observedDates = [...new Set(observed.map((o) => o.date))].sort();
    if (!observed.length) {
      check.note = 'No session rows parsed; left unchanged.';
      return check;
    }
    const maxObserved = check.observedDates.at(-1);
    const session = events.sessions.find((s) => s.centre === wired.centre && s.day === wired.day && s.start === wired.start);
    if (!session) {
      check.note = 'No matching weekly session in events.json; left unchanged.';
      return check;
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
      if (o.start) {
        const s24 = to24(o.start);
        if (s24 && s24 !== session.start) changes.push(`${label}: start ${session.start} -> ${s24} on ${o.date}`);
      }
      if (o.end) {
        const e24 = to24(o.end);
        const expectedEnd = session.endOverrides?.[o.date] ?? session.end;
        if (e24 && expectedEnd && e24 !== expectedEnd) changes.push(`${label}: end ${expectedEnd} -> ${e24} on ${o.date}`);
      }
    }
  } catch (err) {
    check.status = 'error';
    check.error = String(err.message ?? err);
  }
  return check;
}

// ---- Structured parsers for the other providers ----------------------------

// Thrive: compare the dated calendar events against the template's standing
// rules and record exceptions (see parsers.mjs for the page parsing).

const parsers = {
  async thrive(check, plain) {
    const { blocks, programs } = parseThrive(plain, today);
    check.parsed = { blocks: blocks.length, coverage: blocks.length ? `${blocks[0].date}..${blocks.at(-1).date}` : null, programs };
    if (!blocks.length) { check.note = 'No date blocks parsed; left unchanged.'; return; }
    const lo = blocks[0].date, hi = blocks.at(-1).date;
    // Standing rules as they appear in the template (data/standing-rules.json).
    // Exceptions are dates inside coverage where the rule would show a
    // session but the live calendar has none (Dec 21 Learning Together is
    // covered by a special event in the template, and Dec 22-31 / Dec 27 /
    // Jan 3 are already excluded there, so they are not exceptions). Past
    // dates never become exceptions; only today onward matters.
    const rules = ['pancakes', 'learningTogether', 'babyBasics'].map((id) => ({
      id,
      dates: programs[id],
      expected: (d) => ruleApplies(ruleById[id], iso(d)),
    }));
    for (const rule of rules) {
      const have = new Set(rule.dates);
      const off = [];
      let startFrom = lo;
      if (todayStr > startFrom) startFrom = todayStr;
      for (let d = new Date(`${startFrom}T12:00:00`); iso(d) <= hi; d.setDate(d.getDate() + 1)) {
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
    const found = parseCapilano(plain, today);
    check.parsed = { datedDropIns: found.length, dates: found.map((f) => f.date) };
    if (!found.length) { check.note = 'No dated drop-ins parsed; kept last verified dates.'; return; }
    let added = 0, removed = 0;
    for (const ev of found) if (upsertSpecial(ev)) added++;
    // Drop Capilano sessions the live calendar no longer lists (future only,
    // and only inside the parsed calendar's coverage: the page text carries
    // one month at a time, so hand-verified sessions in later months — e.g.
    // January 2027, checked live Dec 24, 2026 while the text still showed
    // December — must survive until the calendar reaches them).
    const liveKeys = new Set(found.map((f) => `${f.title}|${f.date}`));
    const coverageEnd = found.map((f) => f.date).sort().at(-1);
    const beforeCount = events.specialEvents.length;
    removeSpecial((e) => e.source === 'capilano' && e.date >= todayStr && e.date <= coverageEnd && !liveKeys.has(`${e.title}|${e.date}`));
    removed = beforeCount - events.specialEvents.length;
    if (added || removed) changes.push(`Capilano: ${added} dated drop-in(s) added/updated, ${removed} no longer listed`);
  },
  async nsnh(check, plain) {
    const mentions = parseNsnh(plain);
    check.parsed = { monthDayMentions: mentions.slice(0, 12) };
    const nextMonth = nextMonthName(today);
    const mentioned = new RegExp(nextMonth, 'i').test(plain);
    check.note = mentioned ? `${nextMonth} mentioned on the page — check whether the ${nextMonth} playgroup schedule is posted.` : `No ${nextMonth} schedule on the page yet.`;
    if (mentioned) changes.push(`NSNH: "${nextMonth}" now appears on the family-programs page — review whether the ${nextMonth} playgroup schedule is posted`);
  },
  async nvcl(check, plain) {
    const dates = parseNvcl(plain, today);
    check.parsed = { datedMentions: dates };
    if (!dates.length) { check.note = 'No dated Baby Storytime mentions parsed; Friday rule stands.'; return; }
    // Baby Storytime runs on the standing rule's dates (Fridays except
    // Dec 25 and Jan 1); a dated mention missing from the live calendar
    // becomes a rule exception.
    const off = [];
    const lo = dates[0], hi = dates.at(-1);
    let startFrom = lo;
    if (todayStr > startFrom) startFrom = todayStr;
    for (let d = new Date(`${startFrom}T12:00:00`); iso(d) <= hi; d.setDate(d.getDate() + 1)) {
      const ds = iso(d);
      if (ruleApplies(ruleById.babyStorytime, ds) && !dates.includes(ds)) off.push(ds);
    }
    const before = (ruleExceptions.babyStorytime?.off ?? []).slice().sort();
    if (JSON.stringify(off.sort()) !== JSON.stringify(before)) changes.push(`NVCL Baby Storytime: rule exceptions ${JSON.stringify(before)} -> ${JSON.stringify(off.sort())}`);
    ruleExceptions.babyStorytime = { off: off.sort(), coverage: `${lo}..${hi}` };
  },

  async 'harry-jerome-swims'(check, _plain, text) {
    const { sessions, coverageEnd } = parseHarryJeromeSwims(text);
    check.parsed = { publicSwims: sessions.length, coverage: sessions.length ? `${sessions[0].date}..${coverageEnd}` : null };
    if (!sessions.length || !coverageEnd) { check.note = 'No Harry Jerome public swims parsed; kept last verified dates.'; return; }
    // Reconcile only the window the NVRC calendar lists (today through its
    // coverage end). Dated sessions past that window were verified from
    // program pages and stay until the calendar reaches them; past dated
    // sessions are pruned so the rolling window does not grow the file.
    const key = (date, start, end, label) => `${date}|${start}|${end}|${label}`;
    const absent = ruleExceptions.harryJeromeSwimsAbsent ?? [];
    const live = new Map(sessions.filter((s) => s.date >= todayStr && !isVerifiedAbsentSwim(absent, s)).map((s) => [key(s.date, s.start, s.end, s.label), s]));
    const before = events.swimSessions.length;
    events.swimSessions = events.swimSessions.filter((s) => {
      if (s.centre !== 'Harry Jerome' || !s.dates?.length) return true;
      const date = s.dates[0];
      // A session verified absent on that date goes even when it is today:
      // the keep-today rule below exists for sessions NVRC pruned after they
      // started, not for listings a human confirmed never ran that day.
      if (isVerifiedAbsentSwim(absent, { date, start: s.start, end: s.end, label: s.label })) return false;
      if (date < todayStr) return false;
      // NVRC prunes today's already-started sessions from the embed, so a
      // missing today session is not a cancellation; keep it for the day.
      if (date === todayStr) return true;
      if (date > coverageEnd) return true;
      return live.has(key(date, s.start, s.end, s.label));
    });
    const removed = before - events.swimSessions.length;
    let added = 0, updated = 0;
    for (const s of live.values()) {
      const session = {
        centre: 'Harry Jerome',
        full: 'Harry Jerome Community Recreation Centre',
        label: s.label,
        dates: [s.date],
        start: s.start,
        end: s.end,
        kids: ['jasper', 'gemma'],
        note: `${/Early Years/.test(s.label) ? 'Ages 0–6' : 'Age 0+'}${s.facility ? ` · ${s.facility}` : ''} · Dated NVRC schedule`,
        url: s.url ?? 'https://www.nvrc.ca/drop-in-schedules?activity=512&location=1922&service=All',
      };
      const i = events.swimSessions.findIndex((x) => x.centre === 'Harry Jerome' && x.dates?.[0] === s.date && x.start === s.start && x.end === s.end && x.label === s.label);
      if (i >= 0) {
        if (JSON.stringify(events.swimSessions[i]) !== JSON.stringify(session)) { events.swimSessions[i] = session; updated++; }
      } else {
        events.swimSessions.push(session);
        added++;
      }
    }
    // The usual-pattern weekly sessions stand in only for dates NVRC has
    // not posted yet; as the dated calendar advances, extend their skip
    // range so a posted date never shows both copies.
    for (const s of events.swimSessions) {
      if (s.centre !== 'Harry Jerome' || s.dates?.length || s.day === undefined) continue;
      const range = (s.skipRanges ??= [{ from: '2026-12-18', to: coverageEnd }])[0];
      if (coverageEnd > range.to) range.to = coverageEnd;
    }
    if (added || updated || removed) changes.push(`Harry Jerome swims: ${added} added, ${updated} updated, ${removed} removed/pruned (NVRC calendar through ${coverageEnd})`);
  },
  async 'nvdpl-rss'(check) {
    // The December post is a JS-rendered Wix page, so watch the RSS feed
    // for a new post about next month instead.
    const { text } = await fetchText('https://www.nvdpl.ca/blog-feed.xml');
    const titles = [...text.matchAll(/<item>[\s\S]*?<title><!\[CDATA\[([^\]]+)\]\]><\/title>/g)].map((m) => m[1]);
    check.parsed = { latestPosts: titles.slice(0, 5) };
    const nextMonth = nextMonthName(today);
    const post = titles.find((t) => new RegExp(nextMonth, 'i').test(t));
    if (post) changes.push(`NVDPL: new post "${post}" — review for new Baby Social / Babytime / Family Funtime dates`);
  },
};

// ---- Every other source: fetch, hash, keyword-scan, then parse -------------
// Same concurrency as NVRC. Parsers only mutate their own rule ids or the
// Capilano special events, and each mutation runs synchronously between
// awaits, so concurrent pages cannot interleave mid-write.
async function checkPage(page) {
  const check = { id: page.id, name: page.name, url: page.url, kind: page.parser ? `page+${page.parser}` : 'page' };
  try {
    const { text, buffer, contentType } = await fetchText(page.url);
    const plain = contentType.includes('pdf') ? '' : stripHtml(text);
    // Hash the visible text, not the raw HTML: some pages (Cloudflare
    // challenge scripts, rotating tokens) change on every fetch even when
    // the content is identical. PDFs are hashed from their raw bytes.
    // A source with skipHash (NVDPL's Wix page: its text shifts on every
    // fetch) is not hashed at all — its RSS parser is the change signal instead.
    check.status = 'ok';
    if (page.skipHash) {
      check.hash = null;
      check.changed = false;
      check.note = 'Hash skipped: page text shifts on every fetch; RSS watch is the change signal.';
    } else {
      const hash = createHash('sha256').update(contentType.includes('pdf') ? buffer : plain).digest('hex');
      check.hash = hash;
      check.changed = previousChecks[page.id]?.hash !== undefined && previousChecks[page.id].hash !== hash;
    }
    check.contentType = contentType;
    check.matches = [];
    for (const kw of page.keywords ?? []) {
      const idx = plain.toLowerCase().indexOf(kw.toLowerCase());
      if (idx >= 0) check.matches.push(plain.slice(Math.max(0, idx - 60), idx + kw.length + 120).trim());
    }
    if (check.changed) changes.push(`Source changed: ${page.name} (${page.url})`);
    if (page.parser && parsers[page.parser]) {
      try { await parsers[page.parser](check, plain, text); }
      catch (perr) { check.parserError = String(perr.message ?? perr); }
    }
  } catch (err) {
    check.status = 'error';
    check.error = String(err.message ?? err);
  }
  return check;
}

// The entrypoint. Importing this module loads the data and defines the
// checkers but runs nothing — only main() fetches sources and writes files,
// so a test can import it without triggering a scrape.
async function main() {
  const nvrcResults = await mapWithConcurrency(sources.nvrc, 4, checkNvrc);
  sourceChecks.push(...nvrcResults);
  const pageResults = await mapWithConcurrency(sources.pages, 4, checkPage);
  sourceChecks.push(...pageResults);
  // Only rewrite data files whose content actually changed, and only then
  // move the `updated` stamp forward — a quiet day produces no git diff.
  events.specialEvents.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  const eventsChanged = stripUpdated(events) !== eventsBefore;
  if (eventsChanged) {
    events.updated = todayStr;
    writeJson(eventsPath, events);
  } else if (DRY_RUN) {
    console.log('[dry-run] events.json unchanged');
  }
  const exceptionsChanged = JSON.stringify(ruleExceptions) !== exceptionsBefore;
  if (exceptionsChanged) writeJson(exceptionsPath, ruleExceptions);
  else if (DRY_RUN) console.log('[dry-run] rule-exceptions.json unchanged');

  const scraped = {
    runAt: new Date().toISOString(),
    runDate: todayStr,
    changes,
    sources: sourceChecks,
  };
  writeJson(join(root, 'data', 'scraped.json'), scraped);
  const byId = {};
  for (const c of sourceChecks) byId[c.id] = { hash: c.hash, status: c.status };
  writeJson(join(root, 'data', 'source-checks.json'), { byId });
  // The visible "last checked" stamp lives here, not in events.json, so the
  // page can show today's check without a commit on a quiet day.
  writeJson(join(root, 'data', 'last-checked.json'), { date: todayStr });

  console.log(`Scrape ${todayStr}: ${changes.length} change(s), ${sourceChecks.filter((c) => c.status === 'ok').length}/${sourceChecks.length} sources ok`);
  for (const c of changes) console.log(' -', c);
  for (const c of sourceChecks.filter((c) => c.status !== 'ok')) console.log(' !', c.id, c.error);
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? '')).href) await main();
