// Shared standing-rule evaluator for data/standing-rules.json.
// Used by the scraper (Node, via import) and by the built page: build.mjs
// inlines this file's source into the page script with the `export `
// prefix stripped, so keep it dependency-free and free of module syntax
// other than that one export.
function dayOfWeek(ds) {
  const [y, m, d] = ds.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

export function ruleApplies(rule, ds) {
  // An explicit dates list wins outright.
  if (rule.dates) return rule.dates.includes(ds);
  if (rule.startDate && ds < rule.startDate) return false;
  if (rule.endDate && ds > rule.endDate) return false;
  if (rule.daysOfWeek && !rule.daysOfWeek.includes(dayOfWeek(ds))) return false;
  if (rule.excludeDates?.includes(ds)) return false;
  if (rule.excludeRanges?.some((r) => ds >= r.from && ds <= r.to)) return false;
  return true;
}
