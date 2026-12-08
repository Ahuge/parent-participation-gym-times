// The page's calendar logic, shared by the page and the tests. Pure: no
// DOM, no localStorage, no network. The build inlines this module into
// site/app.js (stripping the exports, like scripts/rules.mjs), so the page
// and the tests run the same code.
//
// getEventsForDate takes its data as a context object so the tests can
// feed it small fixtures instead of the whole data set:
//   { sessions, swimSessions, specialEvents, specialUrls, standingRules,
//     ruleExceptions, gymUrls, gymFallbackUrl, swimUrl, register, ruleApplies }

export function dateStrOf(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/* Effective end time for a weekly session on a date, or null when it doesn't run that day. */
export function sessionEndOn(s, ds) {
  if (s.only && s.only.indexOf(ds) === -1) return null;
  if (s.skip && s.skip.indexOf(ds) > -1) return null;
  return (s.endOverrides?.[ds]) || s.end;
}

function ruleOff(ruleExceptions, id, ds) {
  const e = ruleExceptions[id];
  return !!(e?.off && e.off.indexOf(ds) > -1);
}

function gymUrl(ctx, s) {
  return ctx.gymUrls[`${s.centre}|${s.day}|${s.start}`] || ctx.gymFallbackUrl;
}

export function getEventsForDate(date, ctx) {
  const ds = dateStrOf(date), dow = date.getDay(), out = [];
  const closedDay = ds === '2026-12-25'; // rec centres closed Christmas Day; Jan 1 is handled per-session (only John Braithwaite Fri playtime runs)
  // Gym playtime (weekly, with the verified per-date exceptions on each session)
  if (!closedDay) {
    ctx.sessions.filter((s) => s.day === dow).forEach((s) => {
      const effEnd = sessionEndOn(s, ds);
      if (!effEnd) return;
      out.push({ dateStr: ds, title: `${s.centre} — ${s.label}`, venue: s.full, start: s.start, end: effEnd, kids: s.kids, kind: 'Gym playtime', source: 'nvrc', url: gymUrl(ctx, s) });
    });
  }
  // Karen Magnussen pool swims. Dec 21 – Jan 2 is a holiday schedule: NO Adult / Early Years
  // swims, and only three Public Swims fit entirely inside 8 AM–5 PM. Outside that window the
  // standard weekly pattern applies (posted through Mar 12, 2027).
  const HOLIDAY_SWIMS = { '2026-12-24': ['09:00', '16:00'], '2026-12-31': ['09:00', '16:00'], '2027-01-01': ['09:00', '17:00'] };
  if (ds >= '2026-12-21' && ds <= '2027-01-02') {
    const hs = HOLIDAY_SWIMS[ds];
    if (hs) out.push({ dateStr: ds, title: 'Karen Magnussen Pool — Public Swim', venue: 'Karen Magnussen Community Recreation Centre · Pool · Holiday schedule — no Adult / Early Years swim Dec 21 – Jan 2', start: hs[0], end: hs[1], kids: ['jasper'], kind: 'Pool swim', source: 'nvrc', url: ctx.swimUrl });
  } else if (!closedDay) {
    ctx.swimSessions.filter((s) => s.day === dow).forEach((s) => {
      out.push({ dateStr: ds, title: `Karen Magnussen Pool — ${s.label}`, venue: 'Karen Magnussen Community Recreation Centre · Pool · Posted weekly pattern — re-check NVRC for dates beyond the posted window', start: s.start, end: s.end, kids: s.kids, kind: 'Pool swim', source: 'nvrc', url: ctx.swimUrl });
    });
  }
  // Standing weekly rules from data/standing-rules.json (shared with the
  // scraper). Rule exceptions from the daily scrape hide a rule on a date
  // the live calendar does not list.
  for (const rule of ctx.standingRules) {
    if (ctx.ruleApplies(rule, ds) && !ruleOff(ctx.ruleExceptions, rule.id, ds)) {
      out.push({ dateStr: ds, title: rule.title, venue: rule.venue, start: rule.start, end: rule.end, timeLabel: rule.timeLabel, kids: rule.kids, kind: rule.kind, source: rule.source, url: rule.url });
    }
  }
  for (const e of ctx.specialEvents.filter((e) => e.date === ds)) {
    out.push({ dateStr: ds, title: e.title, venue: e.venue, start: e.start, end: e.end, kids: e.kids, kind: e.kind, source: e.source || 'other', url: ctx.specialUrls[e.title] || '' });
  }
  return out.map(ctx.register).sort((a, b) => (a.start || '99').localeCompare(b.start || '99'));
}

/* Lay events out Google Calendar-style: cluster overlapping events,
   then give each event a column inside its cluster so overlaps sit side by side. */
export function layoutTimeline(items) {
  const sorted = items.slice().sort((a, b) => a.sMin - b.sMin || b.eMin - a.eMin);
  let cluster = [], clusterEnd = -1;
  function flush() {
    if (!cluster.length) return;
    const cols = []; // end minute of the last event in each column
    cluster.forEach((it) => {
      let placed = -1;
      for (let i = 0; i < cols.length; i++) { if (cols[i] <= it.sMin) { placed = i; break; } }
      if (placed === -1) { cols.push(it.eMin); placed = cols.length - 1; }
      else cols[placed] = it.eMin;
      it.col = placed;
    });
    cluster.forEach((it) => { it.cols = cols.length; });
    cluster = []; clusterEnd = -1;
  }
  sorted.forEach((it) => {
    if (cluster.length && it.sMin >= clusterEnd) flush();
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.eMin);
  });
  flush();
  return sorted;
}
