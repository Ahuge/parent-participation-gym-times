// Tests for the shared calendar logic in scripts/calendar.mjs — the same
// code the build inlines into site/app.js.
// Run: node --test scripts/calendar.test.mjs  (or: npm test)
import test from 'node:test';
import assert from 'node:assert/strict';
import { dateStrOf, sessionEndOn, layoutTimeline, getEventsForDate } from './calendar.mjs';
import { ruleApplies } from './rules.mjs';

const d = (ds) => new Date(`${ds}T12:00:00`);

test('dateStrOf renders a local date as YYYY-MM-DD', () => {
  assert.equal(dateStrOf(new Date(2026, 11, 7)), '2026-12-07');
  assert.equal(dateStrOf(new Date(2027, 0, 5)), '2027-01-05');
});

test('sessionEndOn returns the plain end, an override, or null', () => {
  const s = { end: '11:30', endOverrides: { '2026-12-10': '11:00' } };
  assert.equal(sessionEndOn(s, '2026-12-08'), '11:30');
  assert.equal(sessionEndOn(s, '2026-12-10'), '11:00');
  assert.equal(sessionEndOn({ ...s, skip: ['2026-12-09'] }, '2026-12-09'), null);
  assert.equal(sessionEndOn({ ...s, only: ['2026-12-08'] }, '2026-12-09'), null);
  assert.equal(sessionEndOn({ ...s, only: ['2026-12-08'] }, '2026-12-08'), '11:30');
});

test('layoutTimeline puts non-overlapping events in one column', () => {
  const out = layoutTimeline([
    { title: 'a', sMin: 540, eMin: 600 },
    { title: 'b', sMin: 660, eMin: 720 },
  ]);
  assert.deepEqual(out.map((i) => [i.title, i.col, i.cols]), [['a', 0, 1], ['b', 0, 1]]);
});

test('layoutTimeline puts overlapping events side by side', () => {
  const out = layoutTimeline([
    { title: 'a', sMin: 540, eMin: 660 },
    { title: 'b', sMin: 600, eMin: 720 },
  ]);
  assert.deepEqual(out.map((i) => [i.title, i.col, i.cols]), [['a', 0, 2], ['b', 1, 2]]);
});

test('layoutTimeline starts a new cluster after the previous one ends', () => {
  const out = layoutTimeline([
    { title: 'a', sMin: 540, eMin: 660 },
    { title: 'b', sMin: 600, eMin: 720 },
    { title: 'c', sMin: 780, eMin: 840 },
  ]);
  assert.deepEqual(out.map((i) => [i.title, i.col, i.cols]), [['a', 0, 2], ['b', 1, 2], ['c', 0, 1]]);
});

test('layoutTimeline reuses a freed column', () => {
  const out = layoutTimeline([
    { title: 'a', sMin: 540, eMin: 600 },
    { title: 'b', sMin: 560, eMin: 620 },
    { title: 'c', sMin: 610, eMin: 670 },
  ]);
  assert.deepEqual(out.map((i) => [i.title, i.col, i.cols]), [['a', 0, 2], ['b', 1, 2], ['c', 0, 2]]);
});

// A minimal page context: one Monday gym session, one Monday swim, one
// weekday StrongStart rule, one special event. register() mimics the page's
// registerEvent (id + timeLabel) without the DOM.
function ctxFixture(overrides = {}) {
  return {
    sessions: [{ centre: 'Lynn Valley', label: 'Parent Participation Playtime', full: 'Lynn Valley Community Centre', day: 1, start: '09:30', end: '11:30', kids: ['jasper', 'gemma'] }],
    swimSessions: [
      { centre: 'Karen Magnussen', full: 'Karen Magnussen Community Recreation Centre', label: 'Early Years Swim', day: 1, start: '10:00', end: '11:00', kids: ['jasper', 'gemma'], skipRanges: [{ from: '2026-12-19', to: '2027-01-03' }], url: 'https://example.org/karen' },
      { centre: 'Karen Magnussen', full: 'Karen Magnussen Community Recreation Centre', label: 'Public Swim', dates: ['2026-12-24'], start: '09:00', end: '16:00', kids: ['jasper'], url: 'https://example.org/karen' },
      { centre: 'Harry Jerome', full: 'Harry Jerome Community Recreation Centre', label: 'Public Swim Leisure Pool', dates: ['2026-12-08'], start: '05:30', end: '13:00', kids: ['jasper', 'gemma'], url: 'https://example.org/harry' },
    ],
    specialEvents: [{ title: 'Holiday Playgroup', venue: 'Lions Gate', date: '2026-12-21', start: '10:30', end: '12:00', kids: ['jasper', 'gemma'], kind: 'Playgroup', source: 'capilano' }],
    specialUrls: { 'Holiday Playgroup': 'https://example.org/playgroup' },
    standingRules: [{ id: 'strongStart', daysOfWeek: [1, 2, 3, 4, 5], start: '09:00', end: '11:30', timeLabel: 'Morning', title: 'StrongStart — pick a centre', venue: 'Lynnmour', kids: ['jasper', 'gemma'], kind: 'StrongStart', source: 'sd44', url: 'https://example.org/strongstart', excludeRanges: [{ from: '2026-12-21', to: '2027-01-01' }] }],
    ruleExceptions: {},
    gymUrls: {},
    gymFallbackUrl: 'https://example.org/fallback',
    swimUrl: 'https://example.org/pool',
    register: (ev) => ({ ...ev, id: `${ev.kind}-${ev.dateStr}-${ev.title}`, timeLabel: ev.timeLabel || `${ev.start} – ${ev.end}` }),
    ruleApplies,
    ...overrides,
  };
}

test('getEventsForDate lists gym, swim and rule sessions on a normal weekday, sorted by start', () => {
  const evs = getEventsForDate(d('2026-12-07'), ctxFixture()); // a Monday
  assert.deepEqual(evs.map((e) => e.title), ['StrongStart — pick a centre', 'Lynn Valley — Parent Participation Playtime', 'Karen Magnussen Pool — Early Years Swim']);
  assert.equal(evs[1].url, 'https://example.org/fallback');
});

test('getEventsForDate honours skip and only dates on a session', () => {
  const skipCtx = ctxFixture({ sessions: [{ centre: 'Lynn Valley', label: 'Parent Participation Playtime', full: 'Lynn Valley Community Centre', day: 1, start: '09:30', end: '11:30', kids: ['jasper', 'gemma'], skip: ['2026-12-07'] }] });
  assert.equal(getEventsForDate(d('2026-12-07'), skipCtx).filter((e) => e.kind === 'Gym playtime').length, 0);
  const onlyCtx = ctxFixture({ sessions: [{ centre: 'Lynn Valley', label: 'Parent Participation Playtime', full: 'Lynn Valley Community Centre', day: 1, start: '09:30', end: '11:30', kids: ['jasper', 'gemma'], only: ['2026-12-14'] }] });
  assert.equal(getEventsForDate(d('2026-12-07'), onlyCtx).filter((e) => e.kind === 'Gym playtime').length, 0);
  assert.equal(getEventsForDate(d('2026-12-14'), onlyCtx).filter((e) => e.kind === 'Gym playtime').length, 1);
});

test('getEventsForDate applies an endOverride', () => {
  const ctx = ctxFixture({ sessions: [{ centre: 'Lynn Valley', label: 'Parent Participation Playtime', full: 'Lynn Valley Community Centre', day: 1, start: '09:30', end: '11:30', kids: ['jasper', 'gemma'], endOverrides: { '2026-12-07': '11:00' } }] });
  assert.equal(getEventsForDate(d('2026-12-07'), ctx).find((e) => e.kind === 'Gym playtime').end, '11:00');
});

test('getEventsForDate shows nothing gym or swim on Christmas Day, but rules and specials still run', () => {
  const ctx = ctxFixture({ specialEvents: [{ title: 'Christmas Special', venue: 'Somewhere', date: '2026-12-25', start: '10:00', end: '11:00', kids: ['jasper'], kind: 'Special', source: 'other' }] });
  const evs = getEventsForDate(d('2026-12-25'), ctx);
  assert.equal(evs.filter((e) => e.kind === 'Gym playtime' || e.kind === 'Pool swim').length, 0);
  assert.equal(evs.filter((e) => e.title === 'Christmas Special').length, 1);
});

test('getEventsForDate uses the holiday swim schedule Dec 21 – Jan 2', () => {
  const evs = getEventsForDate(d('2026-12-24'), ctxFixture());
  const swims = evs.filter((e) => e.kind === 'Pool swim');
  assert.equal(swims.length, 1);
  assert.equal(swims[0].start, '09:00');
  assert.equal(swims[0].end, '16:00');
  // A holiday Monday with no listed public swim has no swim at all, but the
  // special event and the (excluded) rule behave as expected.
  const evs21 = getEventsForDate(d('2026-12-21'), ctxFixture());
  assert.equal(evs21.filter((e) => e.kind === 'Pool swim').length, 0);
  assert.equal(evs21.filter((e) => e.title === 'Holiday Playgroup').length, 1);
  assert.equal(evs21.filter((e) => e.title.startsWith('StrongStart')).length, 0);
});

test('getEventsForDate lists dated Harry Jerome swims with their own centre and link', () => {
  const evs = getEventsForDate(d('2026-12-08'), ctxFixture());
  const swim = evs.find((e) => e.title.startsWith('Harry Jerome Pool'));
  assert.equal(swim.title, 'Harry Jerome Pool — Public Swim Leisure Pool');
  assert.equal(swim.url, 'https://example.org/harry');
  assert.deepEqual(swim.kids, ['jasper', 'gemma']);
});

test('getEventsForDate hides a rule on an exception date', () => {
  const ctx = ctxFixture({ ruleExceptions: { strongStart: { off: ['2026-12-07'], coverage: '2026-12-01..2026-12-31' } } });
  assert.equal(getEventsForDate(d('2026-12-07'), ctx).filter((e) => e.title.startsWith('StrongStart')).length, 0);
  assert.equal(getEventsForDate(d('2026-12-08'), ctx).filter((e) => e.title.startsWith('StrongStart')).length, 1);
});

test('getEventsForDate: a dated swim replaces the usual weekly pattern that day', () => {
  const ctx = ctxFixture({ swimSessions: [
    { centre: 'Harry Jerome', full: 'Harry Jerome Community Recreation Centre', label: 'Public Swim Leisure Pool', day: 4, start: '05:30', end: '08:45', kids: ['jasper', 'gemma'], note: 'Usual weekly pattern', url: 'https://example.org/harry' },
    { centre: 'Harry Jerome', full: 'Harry Jerome Community Recreation Centre', label: 'Public Swim Leisure Pool', dates: ['2027-01-14'], start: '05:30', end: '08:45', kids: ['jasper', 'gemma'], url: 'https://example.org/harry' },
  ] });
  const swims = getEventsForDate(d('2027-01-14'), ctx).filter((e) => e.kind === 'Pool swim');
  assert.equal(swims.length, 1);
  assert.equal(swims[0].venue.includes('Usual'), false);
});
