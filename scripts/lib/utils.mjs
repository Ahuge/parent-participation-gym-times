// Generic helpers shared by the scraper and its tests. No project data
// lives here, and nothing in this module touches the filesystem —
// fetchText is the only function that does I/O, over the network.
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Run fn over items with at most `limit` in flight; results come back in
// input order. A failed job rejects the whole run.
export async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

// Fetch a URL as text (or raw bytes for PDFs), retrying network/timeout
// errors and HTTP 429/5xx with 1s/2s backoff. 403/404 and other client
// errors are final, and a redirect onto google.com is a bot block, not a
// success — Capilano does this, so it is reported as blocked and the last
// verified dates are kept.
export async function fetchText(url, timeoutMs = 20000, retries = 2) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'user-agent': 'parent-participation-gym-times daily scraper (personal family calendar; +https://github.com/Ahuge/parent-participation-gym-times)', accept: 'text/html,application/pdf,*/*' },
      });
      // 429 and 5xx are worth one more try; 403/404 and other client errors
      // are final (a retry would only repeat the block).
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status}`);
        if (attempt < retries) { await sleep(1000 * (attempt + 1)); continue; }
        throw lastErr;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const finalUrl = res.url;
      if (/google\.com/.test(new URL(finalUrl).hostname)) throw new Error(`blocked: redirected to ${finalUrl}`);
      const contentType = res.headers.get('content-type') ?? '';
      const buffer = Buffer.from(await res.arrayBuffer());
      // PDFs are binary: keep the raw bytes for hashing instead of a lossy
      // UTF-8 decode. HTML/XML/text decode as UTF-8.
      return { status: res.status, text: contentType.includes('pdf') ? '' : buffer.toString('utf8'), buffer, contentType };
    } catch (err) {
      if (err.message.startsWith('blocked:') || /^HTTP [34]/.test(err.message)) throw err;
      lastErr = err;
      if (attempt < retries) { await sleep(1000 * (attempt + 1)); continue; }
      throw lastErr;
    }
  }
}
