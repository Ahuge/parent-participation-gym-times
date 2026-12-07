// Build the static site from data/events.json + site/template.html.
// Usage: node scripts/build.mjs
// Writes index.html at the repo root (GitHub Pages serves it).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const events = JSON.parse(readFileSync(join(root, 'data', 'events.json'), 'utf8'));
let html = readFileSync(join(root, 'site', 'template.html'), 'utf8');

const inject = (token, value) => {
  if (!html.includes(token)) throw new Error(`template is missing placeholder ${token}`);
  html = html.replace(token, value);
};

inject('/*__SESSIONS__*/[]', JSON.stringify(events.sessions));
inject('/*__SWIM_SESSIONS__*/[]', JSON.stringify(events.swimSessions));
inject('/*__SPECIAL_EVENTS__*/[]', JSON.stringify(events.specialEvents));
inject('/*__SPECIAL_URLS__*/{}', JSON.stringify(events.specialUrls));
inject('/*__GYM_URLS__*/{}', JSON.stringify(events.gymUrls));
let ruleExceptions = {};
try { ruleExceptions = JSON.parse(readFileSync(join(root, 'data', 'rule-exceptions.json'), 'utf8')); } catch { /* none yet */ }
inject('/*__RULE_EXCEPTIONS__*/{}', JSON.stringify(ruleExceptions));
const updated = events.updated ?? new Date().toISOString().slice(0, 10);
html = html.replaceAll('__UPDATED__', updated);

writeFileSync(join(root, 'index.html'), html);
console.log(`Built index.html (${events.sessions.length} weekly sessions, ${events.specialEvents.length} special events, ${events.swimSessions.length} swim sessions; data updated ${events.updated})`);
