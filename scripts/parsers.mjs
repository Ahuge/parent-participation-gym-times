// Pure parsers for the gym-times scraper, kept free of I/O so they can be
// tested (scripts/scrape.test.mjs). Every function that resolves a
// month/day to a year takes `today` (a Date) explicitly.
export const MONTHS = { January: 0, February: 1, March: 2, April: 3, May: 4, June: 5, July: 6, August: 7, September: 8, October: 9, November: 10, December: 11 };

export const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const parseMDY = (s) => {
  const [m, d, y] = s.split('/').map(Number);
  return new Date(2000 + y, m - 1, d);
};

// Year for a month/day seen on a source page: the current year, unless the
// date would be more than 45 days in the past, in which case next year.
export function yearFor(today, monthName, day) {
  const cand = new Date(today.getFullYear(), MONTHS[monthName], day);
  const floor = new Date(today);
  floor.setDate(floor.getDate() - 45);
  return cand < floor ? today.getFullYear() + 1 : today.getFullYear();
}

export const stripHtml = (html) => html
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
  .replace(/&#8211;|&#8212;/g, '-').replace(/&#038;/g, '&')
  .replace(/\s+/g, ' ').trim();

// "Today" in Pacific time as YYYY-MM-DD, regardless of the machine's
// timezone or its tzdata. BC is on permanent UTC-7 year-round (no clock
// change since 2026), so a fixed offset is used instead of
// Intl.DateTimeFormat with America/Vancouver: some systems still resolve
// that zone as UTC-8 in winter, which dated runs a day off after 11pm.
export function vancouverDateString(now = new Date()) {
  return new Date(now.getTime() - 7 * 3600 * 1000).toISOString().slice(0, 10);
}

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// The next calendar month after `today`: the month whose schedule a source
// page would be posting next (in December, watch for "January").
export function nextMonthName(today) {
  return MONTH_NAMES[(today.getMonth() + 1) % 12];
}

// "09:30 AM" -> "09:30", "3:30 PM" -> "15:30"; null when unparseable.
export function to24(t) {
  const m = typeof t === 'string' ? t.match(/(\d{1,2}):(\d{2})\s*([AP])M/) : null;
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3] === 'P' && h !== 12) h += 12;
  if (m[3] === 'A' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

// PerfectMind session rows look like: Mon 12/14/26 09:30 AM - 11:30 AM
export function parsePerfectMindRows(plain) {
  const out = [];
  for (const m of plain.matchAll(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(\d{1,2}\/\d{1,2}\/\d{2})\s+(\d{1,2}:\d{2}\s*[AP]M)\s*-\s*(\d{1,2}:\d{2}\s*[AP]M)/g)) {
    out.push({ date: iso(parseMDY(m[1])), start: m[2], end: m[3] });
  }
  return out;
}

// Thrive: the calendar page lists "Events for December 7th 9:30 am - 11:30 am
// Learning Together Through Play - Morning Maplewood ...". Returns the dated
// blocks plus the dates each program actually runs.
export function parseThrive(plain, today) {
  const blocks = [];
  const re = /Events for (January|February|March|April|May|June|July|August|September|October|November|December) (\d+)(?:st|nd|rd|th)\s+/g;
  const starts = [];
  let m = re.exec(plain);
  while (m) {
    starts.push({ month: m[1], day: Number(m[2]), idx: m.index + m[0].length });
    m = re.exec(plain);
  }
  for (let i = 0; i < starts.length; i++) {
    // slice from this block's start to the next "Events for" marker
    const nextIdx = plain.indexOf('Events for ', starts[i].idx);
    const body = plain.slice(starts[i].idx, nextIdx >= 0 ? nextIdx : plain.length);
    const year = yearFor(today, starts[i].month, starts[i].day);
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
export function parseCapilano(plain, today) {
  const out = [];
  const re = /(January|February|March|April|May|June|July|August|September|October|November|December) (\d+)\s+@\s+10:30 am - 12:00 pm\s+# (Family Playgroup \(Newborn to 5 years\)|Play & Ask \(Newborn to 30 months\)|Family Playgroup \(Newborn to 30 months\))/g;
  let match = re.exec(plain);
  while (match) {
    const year = yearFor(today, match[1], Number(match[2]));
    const ds = `${year}-${String(MONTHS[match[1]] + 1).padStart(2, '0')}-${String(Number(match[2])).padStart(2, '0')}`;
    const isWed = new Date(year, MONTHS[match[1]], Number(match[2])).getDay() === 3;
    if (match[3] === 'Family Playgroup (Newborn to 5 years)') {
      out.push({ date: ds, title: 'Family Playgroup (newborn–5) — Capilano at Lions Gate', venue: isWed ? 'Lions Gate Community Recreation Centre · Newborn–5 · By donation · First-come · Wednesday includes library storytime' : 'Lions Gate Community Recreation Centre · Newborn–5 · By donation · First-come, first-served', start: '10:30', end: '12:00', kids: ['jasper', 'gemma'], kind: 'Family playgroup', source: 'capilano' });
    } else if (match[3] === 'Play & Ask (Newborn to 30 months)') {
      out.push({ date: ds, title: 'Play & Ask (newborn–30 mo) — Capilano at Lions Gate', venue: 'Lions Gate Community Recreation Centre · Newborn–30 mo · Jasper at upper age edge · By donation · First-come', start: '10:30', end: '12:00', kids: ['jasper', 'gemma'], kind: 'Family playgroup', source: 'capilano' });
    } else {
      out.push({ date: ds, title: 'Family Playgroup (newborn–30 mo) — Capilano at Lions Gate', venue: 'Lions Gate Community Recreation Centre · Newborn–30 mo · Jasper at upper age edge · By donation · First-come', start: '10:30', end: '12:00', kids: ['jasper', 'gemma'], kind: 'Family playgroup', source: 'capilano' });
    }
    match = re.exec(plain);
  }
  return out;
}

// NSNH: the family-programs page text carries no session dates (they live in
// the flyer PDF), so this watches for a January schedule and any explicit
// dated playgroup mentions, and flags the watched Sunshine Song series.
export function parseNsnh(plain) {
  const found = [];
  const re = /(January|February|March|April|May|June|July|August|September|October|November|December) (\d{1,2})(?:st|nd|rd|th)?/g;
  let m = re.exec(plain);
  while (m) {
    found.push(`${m[1]} ${m[2]}`);
    m = re.exec(plain);
  }
  return found;
}

// NVCL: best effort — the calendar is a JS app, so look for dated
// "Baby Storytime" mentions in whatever text the page returns.
export function parseNvcl(plain, today) {
  const out = [];
  const re = /(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),?\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})/g;
  let match = re.exec(plain);
  while (match) {
    const year = yearFor(today, match[1], Number(match[2]));
    out.push(`${year}-${String(MONTHS[match[1]] + 1).padStart(2, '0')}-${String(Number(match[2])).padStart(2, '0')}`);
    match = re.exec(plain);
  }
  return [...new Set(out)].sort();
}

// Harry Jerome public swims: NVRC's drop-in calendar page embeds its
// FullCalendar events in the drupalSettings JSON (calendar_options is a
// JSON string inside it). Each event title is HTML carrying the program
// name, location, and facility. Returns the public-swim sessions that at
// least partially overlap 8:00am-5:00pm (Alex's Dec 8, 2026 rule), plus
// the calendar's coverage end so the scraper only reconciles dates the
// calendar actually lists and keeps later hand-verified sessions.
export function parseHarryJeromeSwims(html) {
  const m = html.match(/data-drupal-selector="drupal-settings-json">([\s\S]*?)<\/script>/);
  if (!m) return { sessions: [], coverageEnd: null };
  let events;
  try {
    const settings = JSON.parse(m[1]);
    const options = JSON.parse(settings.fullCalendarView?.[0]?.calendar_options ?? '{}');
    events = options.events ?? [];
  } catch {
    return { sessions: [], coverageEnd: null };
  }
  const sessions = [];
  let coverageEnd = null;
  for (const e of events) {
    const date = String(e.start ?? '').slice(0, 10);
    // NVRC typo'd one Dec 22, 2026 listing as "$2 Pubic Swim"; accept and
    // normalize it so the session is not silently dropped.
    const label = e.title?.match(/<strong>([^<]+)<\/strong>/)?.[1]?.trim().replace('Pubic Swim', 'Public Swim');
    // Public swims plus Adult/Early Years (0-6yrs) swims: the Early Years
    // sessions fit both kids and were silently dropped before Dec 26, 2026.
    if (!label || !(/Public Swim/.test(label) || /Early Years.*Swim/.test(label))) continue;
    if (!/Harry Jerome/.test(e.title)) continue;
    const start = String(e.start).slice(11, 16);
    const end = String(e.end ?? '').slice(11, 16);
    // Coverage ends at the last date carrying a daytime swim, not the last
    // date carrying any event: NVRC posts the next day's lane swims (Jan 10,
    // 2027) and early-morning public swim (Jan 14, 2027) before the rest of
    // that day's public swims, and counting such a day as covered deleted
    // hand-verified swims and hid the usual-pattern daytime sessions.
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && start >= '09:00' && (!coverageEnd || date > coverageEnd)) coverageEnd = date;
    if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) continue;
    if (!(start < '17:00' && end > '08:00')) continue;
    const facility = e.title.match(/event-facility">([^<]+)</)?.[1]?.trim() ?? null;
    sessions.push({
      date,
      start,
      end,
      label,
      facility,
      url: e.url ? new URL(e.url, 'https://www.nvrc.ca').href : null,
    });
  }
  sessions.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  return { sessions, coverageEnd };
}

// A swim a human verified absent on a specific date (e.g. a regular-weekday
// listing wrongly applied to a holiday). The scraper keeps today's sessions
// because NVRC prunes already-started ones from its embed, so without this
// list a verified-absent session survives every scrape on the day itself.
export function isVerifiedAbsentSwim(absent, { date, start, end, label }) {
  return (absent ?? []).some((a) => a.date === date && a.start === start && a.end === end && a.label === label);
}
