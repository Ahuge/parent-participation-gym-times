// Build the static site from data/events.json + site/template.html.
// Usage: node scripts/build.mjs
// Writes index.html at the repo root (GitHub Pages serves it).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonOrDefault } from './read-json.mjs';
import { validateData } from './validate-data.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const events = readJsonOrDefault(join(root, 'data', 'events.json'), null);
if (!events) throw new Error('data/events.json is missing');
const { errors, warnings } = validateData(root);
for (const w of warnings) console.log(`warning: ${w}`);
if (errors.length) throw new Error(`data validation failed:\n${errors.map((e) => ` - ${e}`).join('\n')}`);
let html = readFileSync(join(root, 'site', 'template.html'), 'utf8');

// JSON injected into an inline <script>: escape "<" so a scraped "</script>"
// can never break out of the tag, and use a function replacer so "$&" and
// friends in the data are never interpreted as replacement tokens.
const safeJsonForScript = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c');
const inject = (token, value) => {
  if (!html.includes(token)) throw new Error(`template is missing placeholder ${token}`);
  html = html.replace(token, () => value);
};

inject('/*__SESSIONS__*/[]', safeJsonForScript(events.sessions));
inject('/*__SWIM_SESSIONS__*/[]', safeJsonForScript(events.swimSessions));
inject('/*__SPECIAL_EVENTS__*/[]', safeJsonForScript(events.specialEvents));
inject('/*__SPECIAL_URLS__*/{}', safeJsonForScript(events.specialUrls));
inject('/*__GYM_URLS__*/{}', safeJsonForScript(events.gymUrls));
const standingRules = readJsonOrDefault(join(root, 'data', 'standing-rules.json'), null);
if (!standingRules) throw new Error('data/standing-rules.json is missing');
inject('/*__STANDING_RULES__*/[]', safeJsonForScript(standingRules.rules));
// The shared rule evaluator is dependency-free; strip its export and inline it.
const rulesEvalSrc = readFileSync(join(root, 'scripts', 'rules.mjs'), 'utf8').replace(/^export /gm, '');
inject('/*__RULES_EVAL__*/', () => rulesEvalSrc);
const ruleExceptions = readJsonOrDefault(join(root, 'data', 'rule-exceptions.json'), {});
inject('/*__RULE_EXCEPTIONS__*/{}', safeJsonForScript(ruleExceptions));
const updated = events.updated ?? new Date().toISOString().slice(0, 10);
html = html.replaceAll('__UPDATED__', updated);

writeFileSync(join(root, 'index.html'), html);
console.log(`Built index.html (${events.sessions.length} weekly sessions, ${events.specialEvents.length} special events, ${events.swimSessions.length} swim sessions; data updated ${events.updated})`);
