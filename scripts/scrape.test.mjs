// Tests for the pure parsers in scripts/parsers.mjs.
// Run: node --test scripts/scrape.test.mjs  (or: npm test)
// Fixtures are small excerpts shaped like the real source pages, including
// the December 2026 Thrive calendar that caught the Dec 10 / Dec 17 errors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { yearFor, stripHtml, parsePerfectMindRows, parseThrive, parseCapilano, parseNsnh, parseNvcl, parseHarryJeromeSwims, isVerifiedAbsentSwim, to24, nextMonthName, vancouverDateString } from './parsers.mjs';
import { mapWithConcurrency, sleep } from './lib/utils.mjs';
import { ruleApplies } from './rules.mjs';
import { readJsonOrDefault } from './read-json.mjs';

const TODAY = new Date(2026, 11, 7); // Monday Dec 7, 2026
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('yearFor rolls a month/day more than 45 days past into next year', () => {
  assert.equal(yearFor(TODAY, 'January', 6), 2027);
  assert.equal(yearFor(TODAY, 'November', 20), 2026);
  assert.equal(yearFor(TODAY, 'December', 25), 2026);
});

test('stripHtml drops scripts and decodes entities', () => {
  assert.equal(
    stripHtml('<script>var x = 1;</script><p>Hello &amp; goodbye &#8212; done</p>'),
    'Hello & goodbye - done',
  );
});

test('parsePerfectMindRows reads session rows', () => {
  const rows = parsePerfectMindRows('Mon 12/14/26 09:30 AM - 11:30 AM Tue 12/15/26 11:00 AM - 12:00 PM');
  assert.deepEqual(rows, [
    { date: '2026-12-14', start: '09:30 AM', end: '11:30 AM' },
    { date: '2026-12-15', start: '11:00 AM', end: '12:00 PM' },
  ]);
});

test('parseThrive catches the real Dec 10 / Dec 17 Maplewood gaps', () => {
  const plain = [
    'Events for December 7th 9:30 am - 11:30 am Learning Together Through Play - Morning Maplewood 1:00 pm - 2:30 pm Baby Basics - Afternoon Maplewood',
    'Events for December 10th 9:30 am - 11:30 am Learning Together Through Play - Morning Community Hub 1:00 pm - 2:30 pm Baby Basics - Afternoon Maplewood',
    'Events for December 13th 9:30 am - 11:30 am Pancakes & Play',
    'Events for December 17th 9:30 am - 11:30 am Learning Together Through Play - Morning Community Hub',
  ].join(' ');
  const { blocks, programs } = parseThrive(plain, TODAY);
  assert.equal(blocks.length, 4);
  // Dec 10 and Dec 17 have Learning Together at Community Hub only, never
  // the Maplewood morning session the standing rule would show.
  assert.deepEqual(programs.learningTogether, ['2026-12-07']);
  // Baby Basics runs Dec 10 (afternoon) but not Dec 17.
  assert.deepEqual(programs.babyBasics, ['2026-12-07', '2026-12-10']);
  assert.deepEqual(programs.pancakes, ['2026-12-13']);
});

test('parseThrive skips empty days', () => {
  const { blocks, programs } = parseThrive('Events for December 21st No Events', TODAY);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].empty, true);
  assert.deepEqual(programs, { pancakes: [], learningTogether: [], babyBasics: [] });
});

test('parseCapilano reads dated drop-ins and flags the Wednesday storytime', () => {
  const plain = [
    'December 21 @ 10:30 am - 12:00 pm # Family Playgroup (Newborn to 5 years)',
    'December 22 @ 10:30 am - 12:00 pm # Play & Ask (Newborn to 30 months)',
    'December 23 @ 10:30 am - 12:00 pm # Family Playgroup (Newborn to 5 years)',
    'December 24 @ 10:30 am - 12:00 pm # Family Playgroup (Newborn to 30 months)',
  ].join(' ');
  const out = parseCapilano(plain, TODAY);
  assert.equal(out.length, 4);
  assert.deepEqual(out.map((e) => e.date), ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
  assert.equal(out[0].title, 'Family Playgroup (newborn–5) — Capilano at Lions Gate');
  assert.equal(out[1].title, 'Play & Ask (newborn–30 mo) — Capilano at Lions Gate');
  assert.equal(out[3].title, 'Family Playgroup (newborn–30 mo) — Capilano at Lions Gate');
  // Dec 23, 2026 is a Wednesday, so the venue carries the storytime note.
  assert.match(out[2].venue, /storytime/);
  assert.doesNotMatch(out[0].venue, /storytime/);
  for (const e of out) assert.deepEqual(e.kids, ['jasper', 'gemma']);
});

test('parseNsnh finds month/day mentions', () => {
  assert.deepEqual(parseNsnh('Family Playgroup Drop In. January 5th. Sessions December 8 and December 10.'), ['January 5', 'December 8', 'December 10']);
});

test('parseNvcl finds dated mentions and rolls January forward', () => {
  assert.deepEqual(
    parseNvcl('Fri, December 11 Baby Storytime. Mon, January 11 Baby Storytime.', TODAY),
    ['2026-12-11', '2027-01-11'],
  );
});

test('to24 converts 12-hour times and returns null when unparseable', () => {
  assert.equal(to24('09:30 AM'), '09:30');
  assert.equal(to24('3:30 PM'), '15:30');
  assert.equal(to24('12:00 PM'), '12:00');
  assert.equal(to24('12:00 AM'), '00:00');
  assert.equal(to24('invalid'), null);
  assert.equal(to24(null), null);
});

test('nextMonthName follows the calendar', () => {
  assert.equal(nextMonthName(new Date(2026, 11, 7)), 'January');
  assert.equal(nextMonthName(new Date(2027, 1, 15)), 'March');
  assert.equal(nextMonthName(new Date(2027, 0, 1)), 'February');
});

test('vancouverDateString is the Pacific date even on a UTC machine', () => {
  // BC is on permanent UTC-7: 06:00 UTC is 23:00 the previous evening in
  // Vancouver, while 07:00 UTC is already midnight the next day.
  assert.equal(vancouverDateString(new Date('2026-12-08T06:00:00Z')), '2026-12-07');
  assert.equal(vancouverDateString(new Date('2026-12-08T07:00:00Z')), '2026-12-08');
  assert.equal(vancouverDateString(new Date('2026-12-08T16:00:00Z')), '2026-12-08');
});

test('readJsonOrDefault falls back only when the file is missing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ppgt-test-'));
  try {
    const missing = join(dir, 'nope.json');
    assert.deepEqual(readJsonOrDefault(missing, {}), {});
    const good = join(dir, 'good.json');
    writeFileSync(good, '{"a":1}');
    assert.deepEqual(readJsonOrDefault(good, {}), { a: 1 });
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, '{invalid');
    assert.throws(() => readJsonOrDefault(bad, {}), /Cannot read/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mapWithConcurrency keeps results in input order', async () => {
  const out = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
    await sleep(5 * (6 - n));
    return n * 2;
  });
  assert.deepEqual(out, [2, 4, 6, 8, 10]);
});

test('mapWithConcurrency rejects when a job fails', async () => {
  await assert.rejects(() => mapWithConcurrency([1, 2], 2, async (n) => {
    if (n === 2) throw new Error('boom');
    return n;
  }), /boom/);
});

test('ruleApplies follows the real standing rules', () => {
  const rules = JSON.parse(readFileSync(new URL('../data/standing-rules.json', import.meta.url), 'utf8')).rules;
  const byId = Object.fromEntries(rules.map((r) => [r.id, r]));
  // Pancakes: Sundays, not Dec 27 or Jan 3.
  assert.equal(ruleApplies(byId.pancakes, '2026-12-06'), true);
  assert.equal(ruleApplies(byId.pancakes, '2026-12-27'), false);
  assert.equal(ruleApplies(byId.pancakes, '2027-01-03'), false);
  assert.equal(ruleApplies(byId.pancakes, '2026-12-07'), false);
  // Learning Together Maplewood: Mon-Wed only (Thu was a phantom), not
  // Dec 21, not Dec 22-31. The Community Hub runs Mon-Thu.
  assert.equal(ruleApplies(byId.learningTogether, '2026-12-09'), true);
  assert.equal(ruleApplies(byId.learningTogether, '2026-12-10'), false);
  assert.equal(ruleApplies(byId.learningTogetherHub, '2027-01-07'), true);
  assert.equal(ruleApplies(byId.learningTogether, '2026-12-21'), false);
  assert.equal(ruleApplies(byId.learningTogether, '2026-12-22'), false);
  assert.equal(ruleApplies(byId.learningTogether, '2026-12-24'), false);
  // Baby Basics: Thursdays, not Dec 22-31.
  assert.equal(ruleApplies(byId.babyBasics, '2026-12-10'), true);
  assert.equal(ruleApplies(byId.babyBasics, '2026-12-17'), true);
  assert.equal(ruleApplies(byId.babyBasics, '2026-12-24'), false);
  // Baby Storytime: Fridays, not Dec 25 or Jan 1.
  assert.equal(ruleApplies(byId.babyStorytime, '2026-12-11'), true);
  assert.equal(ruleApplies(byId.babyStorytime, '2026-12-25'), false);
  assert.equal(ruleApplies(byId.babyStorytime, '2027-01-01'), false);
  // Baby Social Capilano: explicit dates only.
  assert.equal(ruleApplies(byId.babySocialCapilano, '2026-12-09'), true);
  assert.equal(ruleApplies(byId.babySocialCapilano, '2026-12-10'), false);
  // StrongStart: weekdays, closed Dec 21-Jan 1.
  assert.equal(ruleApplies(byId.strongStart, '2026-12-18'), true);
  assert.equal(ruleApplies(byId.strongStart, '2026-12-21'), false);
  assert.equal(ruleApplies(byId.strongStart, '2026-12-19'), false);
});

test('parseHarryJeromeSwims reads NVRC calendar events and applies the time rule', () => {
  const ev = (label, start, end, facility = 'Leisure Pool') => ({
    title: `<div class="event-title"><strong>${label}</strong></div><div class="event-location">Harry Jerome Community Recreation Centre</div><div class="event-facility">${facility}</div>`,
    start, end, url: '/programs-memberships/find-program/example',
  });
  const settings = {
    fullCalendarView: [{
      calendar_options: JSON.stringify({
        events: [
          ev('Lane Swim', '2027-01-01T05:30:00', '2027-01-01T06:00:00'),
          ev('Public Swim Leisure Pool', '2027-01-01T07:00:00', '2027-01-01T12:00:00'),
          ev('Public Swim Whole Pool', '2027-01-01T12:00:00', '2027-01-01T16:00:00', 'Aquatic Space'),
          ev('Public Swim Leisure Pool', '2027-01-01T16:00:00', '2027-01-01T19:00:00'),
          // Starts at 5pm: no overlap with 8am-5pm, so it stays out.
          ev('Public Swim Whole Pool', '2027-01-01T17:00:00', '2027-01-01T20:00:00', 'Aquatic Space'),
          ev('$2 Public Swim Whole Pool', '2027-01-02T13:00:00', '2027-01-02T16:00:00', 'Aquatic Space'),
          // NVRC's Dec 22, 2026 typo: still a public swim, label normalized.
          ev('$2 Pubic Swim Whole Pool', '2027-01-02T16:00:00', '2027-01-02T17:00:00', 'Aquatic Space'),
          // Adult/Early Years swims fit both kids; keep them too.
          ev('Adult/Early Years (0-6yrs) Swim Leisure Pool', '2027-01-02T07:00:00', '2027-01-02T09:00:00'),
          // Next day posted only as far as lane swims: it must not extend
          // coverage, or reconcile deletes that day's hand-verified swims.
          ev('Lane Swim', '2027-01-03T07:00:00', '2027-01-03T09:00:00'),
          // An early-only public swim the next day (Jan 14, 2027 shape) is
          // kept as a session but must not extend coverage either.
          ev('Public Swim Leisure Pool', '2027-01-03T05:30:00', '2027-01-03T08:45:00'),
          ev('Water Walking', '2027-01-03T07:00:00', '2027-01-03T08:45:00'),
        ],
      }),
    }],
  };
  const html = `<script type="application/json" data-drupal-selector="drupal-settings-json">${JSON.stringify(settings)}</script>`;
  const { sessions, coverageEnd } = parseHarryJeromeSwims(html);
  assert.equal(coverageEnd, '2027-01-02');
  assert.deepEqual(sessions.map((s) => [s.date, s.start, s.end, s.label]), [
    ['2027-01-01', '07:00', '12:00', 'Public Swim Leisure Pool'],
    ['2027-01-01', '12:00', '16:00', 'Public Swim Whole Pool'],
    ['2027-01-01', '16:00', '19:00', 'Public Swim Leisure Pool'],
    ['2027-01-02', '07:00', '09:00', 'Adult/Early Years (0-6yrs) Swim Leisure Pool'],
    ['2027-01-02', '13:00', '16:00', '$2 Public Swim Whole Pool'],
    ['2027-01-02', '16:00', '17:00', '$2 Public Swim Whole Pool'],
    ['2027-01-03', '05:30', '08:45', 'Public Swim Leisure Pool'],
  ]);
  assert.equal(sessions[1].facility, 'Aquatic Space');
  assert.equal(sessions[0].url, 'https://www.nvrc.ca/programs-memberships/find-program/example');
  assert.deepEqual(parseHarryJeromeSwims('<p>no calendar</p>'), { sessions: [], coverageEnd: null });
});

test('PWA manifest is valid and its icons exist', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'site', 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.name, 'Parent Participation Gym Times');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/parent-participation-gym-times/');
  assert.equal(manifest.scope, '/parent-participation-gym-times/');
  for (const icon of manifest.icons) {
    assert.ok(existsSync(join(root, 'site', icon.src)), `missing icon ${icon.src}`);
  }
  assert.ok(readFileSync(join(root, 'site', 'sw.js'), 'utf8').includes('gym-times-v1'));
  assert.ok(readFileSync(join(root, 'site', 'index.html'), 'utf8').includes('manifest.webmanifest'));
});

test('day param parses YYYYMMDD and rejects impossible dates', () => {
  // Same shape as the page's dayParamToDateStr: real dates only.
  const parse = (raw) => {
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(raw || '');
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
    return `${m[1]}-${m[2]}-${m[3]}`;
  };
  assert.equal(parse('20261211'), '2026-12-11');
  assert.equal(parse('20260229'), null);
  assert.equal(parse('2026-12-11'), null);
  assert.equal(parse('not-a-date'), null);
});

test('isVerifiedAbsentSwim matches only the exact verified-absent session', () => {
  const absent = [{ date: '2027-01-01', start: '07:00', end: '12:00', label: 'Public Swim Leisure Pool' }];
  assert.equal(isVerifiedAbsentSwim(absent, { date: '2027-01-01', start: '07:00', end: '12:00', label: 'Public Swim Leisure Pool' }), true);
  assert.equal(isVerifiedAbsentSwim(absent, { date: '2027-01-08', start: '07:00', end: '12:00', label: 'Public Swim Leisure Pool' }), false);
  assert.equal(isVerifiedAbsentSwim(undefined, { date: '2027-01-01', start: '07:00', end: '12:00', label: 'Public Swim Leisure Pool' }), false);
});
