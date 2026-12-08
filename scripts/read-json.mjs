// Read a JSON file, falling back only when it does not exist. A corrupt
// file fails loudly instead of being silently overwritten with the fallback.
import { readFileSync } from 'node:fs';

export function readJsonOrDefault(filePath, fallback) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    if (err?.code === 'ENOENT') return fallback;
    throw new Error(`Cannot read ${filePath}: ${err.message}`);
  }
}
