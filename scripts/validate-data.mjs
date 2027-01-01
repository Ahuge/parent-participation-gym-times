// Data integrity checks for data/*.json. Run: node scripts/validate-data.mjs
// (or: npm run validate). build.mjs runs it before building, and CI runs it
// on every push. Errors exit non-zero; warnings are printed but pass.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const KNOWN_SOURCES = new Set(['nvrc', 'sd44', 'thrive', 'parkgate', 'libraries', 'nsnh', 'capilano', 'other']);

function isRealDate(s) {
  if (!DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function validateData(root) {
  const errors = [];
  const warnings = [];
  const err = (where, msg) => errors.push(`${where}: ${msg}`);
  const warn = (where, msg) => warnings.push(`${where}: ${msg}`);

  let sources, events, exceptions = {};
  try { sources = JSON.parse(readFileSync(join(root, 'data', 'sources.json'), 'utf8')); }
  catch (e) { err('data/sources.json', `unreadable: ${e.message}`); return { errors, warnings }; }
  try { events = JSON.parse(readFileSync(join(root, 'data', 'events.json'), 'utf8')); }
  catch (e) { err('data/events.json', `unreadable: ${e.message}`); return { errors, warnings }; }
  try { exceptions = JSON.parse(readFileSync(join(root, 'data', 'rule-exceptions.json'), 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') err('data/rule-exceptions.json', `unreadable: ${e.message}`); }

  // NVRC registry and sessions must match by (centre, day, start).
  const key = (s) => `${s.centre}|${s.day}|${s.start}`;
  const sessionKeys = new Set((events.sessions ?? []).map(key));
  for (const [i, w] of (sources.nvrc ?? []).entries()) {
    if (!sessionKeys.has(key(w))) err(`data/sources.json nvrc[${i}]`, `no matching session in events.json for ${w.centre} day ${w.day} ${w.start}`);
  }
  const wiredKeys = new Set((sources.nvrc ?? []).map(key));
  for (const [i, s] of (events.sessions ?? []).entries()) {
    if (!wiredKeys.has(key(s))) err(`data/events.json sessions[${i}]`, `no wired source in sources.json for ${s.centre} day ${s.day} ${s.start}`);
  }

  const checkTime = (where, start, end) => {
    if (start !== undefined && !TIME_RE.test(start)) err(where, `bad start time ${JSON.stringify(start)}`);
    if (end !== undefined && !TIME_RE.test(end)) err(where, `bad end time ${JSON.stringify(end)}`);
    if (TIME_RE.test(start ?? '') && TIME_RE.test(end ?? '') && start >= end) err(where, `start ${start} is not before end ${end}`);
  };
  const checkDates = (where, dates) => {
    for (const ds of dates ?? []) if (!isRealDate(ds)) err(where, `bad date ${JSON.stringify(ds)}`);
  };

  for (const [i, s] of (events.sessions ?? []).entries()) {
    const where = `data/events.json sessions[${i}] (${s.centre ?? '?'})`;
    checkTime(where, s.start, s.end);
    checkDates(where, s.skip);
    checkDates(where, s.only);
    for (const [ds, end] of Object.entries(s.endOverrides ?? {})) {
      if (!isRealDate(ds)) err(where, `bad endOverrides date ${JSON.stringify(ds)}`);
      if (!TIME_RE.test(end)) err(where, `bad endOverrides time ${JSON.stringify(end)} for ${ds}`);
    }
    if (!Array.isArray(s.kids) || s.kids.some((k) => k !== 'jasper' && k !== 'gemma')) err(where, 'kids must be an array of jasper/gemma');
    if (!s.centre || typeof s.day !== 'number' || s.day < 0 || s.day > 6) err(where, 'missing/invalid centre or day');
  }
  for (const [i, s] of (events.swimSessions ?? []).entries()) {
    const where = `data/events.json swimSessions[${i}] (${s.centre ?? '?'} ${s.label ?? '?'})`;
    checkTime(where, s.start, s.end);
    if (!s.centre || !s.full || !s.label || !s.url) err(where, 'missing centre/full/label/url');
    if (!Array.isArray(s.kids) || s.kids.some((k) => k !== 'jasper' && k !== 'gemma')) err(where, 'kids must be an array of jasper/gemma');
    const hasDay = typeof s.day === 'number' && s.day >= 0 && s.day <= 6;
    const hasDates = Array.isArray(s.dates) && s.dates.length > 0;
    if (hasDay === hasDates) err(where, 'needs exactly one of day or dates');
    checkDates(where, s.dates);
    for (const range of s.skipRanges ?? []) {
      if (!isRealDate(range.from) || !isRealDate(range.to) || range.from > range.to) err(where, `bad skipRange ${JSON.stringify(range)}`);
    }
    if (TIME_RE.test(s.start ?? '') && TIME_RE.test(s.end ?? '') && !(s.start < '17:00' && s.end > '08:00')) {
      err(where, 'swim does not overlap the 8:00am-5:00pm window');
    }
  }
  for (const [i, e] of (events.specialEvents ?? []).entries()) {
    const where = `data/events.json specialEvents[${i}] (${e.title ?? '?'})`;
    if (!isRealDate(e.date)) err(where, `bad date ${JSON.stringify(e.date)}`);
    checkTime(where, e.start, e.end);
    if (!KNOWN_SOURCES.has(e.source)) err(where, `unknown source ${JSON.stringify(e.source)}`);
    if (!Array.isArray(e.kids) || e.kids.some((k) => k !== 'jasper' && k !== 'gemma')) err(where, 'kids must be an array of jasper/gemma');
  }
  for (const [id, ex] of Object.entries(exceptions)) {
    if (id === 'harryJeromeSwimsAbsent') {
      // Sessions a human verified absent on a date; the scraper must not
      // re-add them. A list, not a standing-rule exception.
      if (!Array.isArray(ex)) { err(`data/rule-exceptions.json ${id}`, 'must be a list'); continue; }
      for (const [i, a] of ex.entries()) {
        const where = `data/rule-exceptions.json ${id}[${i}]`;
        if (!isRealDate(a.date)) err(where, `bad date ${JSON.stringify(a.date)}`);
        checkTime(where, a.start, a.end);
        if (typeof a.label !== 'string' || !a.label) err(where, 'missing label');
      }
      continue;
    }
    checkDates(`data/rule-exceptions.json ${id}`, ex.off);
    if (typeof ex.coverage !== 'string') err(`data/rule-exceptions.json ${id}`, 'missing coverage string');
  }

  // Standing rules: ids unique, fields present, dates/times valid.
  let rules = [];
  try { rules = JSON.parse(readFileSync(join(root, 'data', 'standing-rules.json'), 'utf8')).rules ?? []; }
  catch (e) { err('data/standing-rules.json', `unreadable: ${e.message}`); }
  const ruleIds = new Set();
  for (const [i, r] of rules.entries()) {
    const where = `data/standing-rules.json rules[${i}] (${r.id ?? '?'})`;
    if (!r.id || typeof r.id !== 'string') err(where, 'missing id');
    if (ruleIds.has(r.id)) err(where, `duplicate id ${r.id}`);
    ruleIds.add(r.id);
    for (const f of ['title', 'venue', 'kind', 'source', 'url']) if (typeof r[f] !== 'string' || !r[f]) err(where, `missing ${f}`);
    checkTime(where, r.start, r.end);
    if (!Array.isArray(r.kids) || r.kids.some((k) => k !== 'jasper' && k !== 'gemma')) err(where, 'kids must be an array of jasper/gemma');
    if (!KNOWN_SOURCES.has(r.source)) err(where, `unknown source ${JSON.stringify(r.source)}`);
    if (r.daysOfWeek?.some((d) => typeof d !== 'number' || d < 0 || d > 6)) err(where, 'daysOfWeek must be 0-6');
    checkDates(where, r.dates);
    checkDates(where, r.excludeDates);
    for (const range of r.excludeRanges ?? []) {
      if (!isRealDate(range.from) || !isRealDate(range.to) || range.from > range.to) err(where, `bad excludeRange ${JSON.stringify(range)}`);
    }
    if (r.startDate && !isRealDate(r.startDate)) err(where, `bad startDate ${r.startDate}`);
    if (r.endDate && !isRealDate(r.endDate)) err(where, `bad endDate ${r.endDate}`);
    if (!r.dates && !r.daysOfWeek) err(where, 'needs dates or daysOfWeek');
  }
  for (const id of Object.keys(exceptions)) {
    if (id !== 'harryJeromeSwimsAbsent' && !ruleIds.has(id)) err(`data/rule-exceptions.json ${id}`, 'no matching standing rule');
  }

  // Highlights: holiday items and sign-up cards.
  let highlights = null;
  try { highlights = JSON.parse(readFileSync(join(root, 'data', 'highlights.json'), 'utf8')); }
  catch (e) { err('data/highlights.json', `unreadable: ${e.message}`); }
  if (highlights) {
    for (const [i, h] of (highlights.holidays ?? []).entries()) {
      const where = `data/highlights.json holidays[${i}] (${h.title ?? '?'})`;
      if (typeof h.title !== 'string' || !h.title) err(where, 'missing title');
      if (typeof h.blurb !== 'string' || !h.blurb) err(where, 'missing blurb');
      if (!isRealDate(h.date)) err(where, `bad date ${h.date}`);
      if (h.expiresAfter && !isRealDate(h.expiresAfter)) err(where, `bad expiresAfter ${h.expiresAfter}`);
      if (!h.always && (!Array.isArray(h.kids) || h.kids.some((k) => k !== 'jasper' && k !== 'gemma'))) err(where, 'kids must be an array of jasper/gemma');
      if (!h.always && (!Array.isArray(h.source) || h.source.some((s) => !KNOWN_SOURCES.has(s)))) err(where, 'unknown source');
    }
    for (const [i, s] of (highlights.signups ?? []).entries()) {
      const where = `data/highlights.json signups[${i}] (${s.title ?? '?'})`;
      if (typeof s.title !== 'string' || !s.title) err(where, 'missing title');
      if (typeof s.body !== 'string' || !s.body) err(where, 'missing body');
      if (typeof s.when !== 'string' || !s.when) err(where, 'missing when');
      if (s.expiresAfter && !isRealDate(s.expiresAfter)) err(where, `bad expiresAfter ${s.expiresAfter}`);
      if (!Array.isArray(s.kids) || s.kids.some((k) => k !== 'jasper' && k !== 'gemma')) err(where, 'kids must be an array of jasper/gemma');
      if (!Array.isArray(s.source) || s.source.some((x) => !KNOWN_SOURCES.has(x))) err(where, 'unknown source');
    }
  }

  // Warnings, not errors: sessions without a source page fall back to momiga.
  // gymUrls is keyed "centre|day|start".
  for (const s of events.sessions ?? []) {
    if (!events.gymUrls?.[`${s.centre}|${s.day}|${s.start}`]) warn(`data/events.json sessions (${s.centre} day ${s.day} ${s.start})`, 'no entry in gymUrls; page falls back to momiga.com');
  }
  for (const e of events.specialEvents ?? []) {
    if (!events.specialUrls?.[e.title]) warn(`data/events.json specialEvents (${e.title} ${e.date})`, 'no entry in specialUrls; event renders without a source link');
  }

  // Every data/*.json file must be 2-space pretty-printed (keeps diffs readable).
  for (const f of readdirSync(join(root, 'data')).filter((n) => n.endsWith('.json'))) {
    const raw = readFileSync(join(root, 'data', f), 'utf8');
    let parsed;
    try { parsed = JSON.parse(raw); } catch { continue; } // unreadable already reported above
    if (raw !== `${JSON.stringify(parsed, null, 2)}\n`) err(`data/${f}`, 'not 2-space pretty-printed; run the formatter');
  }

  return { errors, warnings };
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const { errors, warnings } = validateData(root);
  for (const w of warnings) console.log(`warning: ${w}`);
  if (errors.length) {
    for (const e of errors) console.error(`error: ${e}`);
    console.error(`${errors.length} error(s), ${warnings.length} warning(s)`);
    process.exit(1);
  }
  console.log(`Data OK (${warnings.length} warning(s))`);
}
