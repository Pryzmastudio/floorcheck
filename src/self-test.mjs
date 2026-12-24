// Scans a few pages whose problems were planted, and one that has none, and
// compares what is found with what should be. If the browser or a rule ever stops
// working, real sites would all come back clean with no other sign of trouble.
//
// This is the short check for whoever runs the tool. The long one, with every
// limit of every check, is test/verify in the repository.

import { readFile, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';

import { bucketOf } from './report.mjs';
import { scan } from './scan.mjs';

const FIXTURES = new URL('../test/fixtures/', import.meta.url);
const EXPECTED = new URL('expected.json', FIXTURES);
const PAGES = ['negative-control.html', 'keyboard.html', 'contrast.html', 'layout.html', 'clean.html'];

/** The rules that fired on a page, by who found them and by what a finding counts as. */
function rulesOn(result) {
  const rules = {};
  for (const f of result.findings) ((rules[f.source] ??= {})[bucketOf(f)] ??= new Set()).add(f.id);
  return Object.fromEntries(Object.entries(rules).sort().map(([source, buckets]) => [
    source, Object.fromEntries(Object.entries(buckets).sort().map(([bucket, ids]) => [bucket, [...ids].sort()])),
  ]));
}

const keysOf = (...objects) => [...new Set(objects.flatMap((o) => Object.keys(o ?? {})))];

function compare(page, want, got) {
  const problems = [];
  for (const source of keysOf(want, got)) {
    for (const bucket of keysOf(want?.[source], got[source])) {
      const wanted = want?.[source]?.[bucket] ?? [];
      const found = got[source]?.[bucket] ?? [];
      const missing = wanted.filter((id) => !found.includes(id));
      const extra = found.filter((id) => !wanted.includes(id));
      if (missing.length) problems.push(`${page}, ${source}/${bucket} missing: ${missing.join(', ')} (a check stopped working)`);
      if (extra.length) problems.push(`${page}, ${source}/${bucket} unexpected: ${extra.join(', ')} (a false alarm, or a new rule)`);
    }
  }
  return problems;
}

/** @returns {Promise<{ok: boolean, problems: string[], axeCore: string, updated?: true}>} */
export async function selfTest({ update = false } = {}) {
  const report = await scan(PAGES.map((name) => new URL(name, FIXTURES).href), {
    mode: 'full', samplePages: 0, concurrency: Math.max(1, Math.min(PAGES.length, Math.floor(availableParallelism() / 2))),
  });
  const axeCore = report.manifest.engine.axeCore;
  const problems = report.results.flatMap((r, i) => (r.ok ? r.target.doubts.map((d) => `${PAGES[i]} is in doubt: ${d.text}`) : [`${PAGES[i]} was not scanned: ${r.error}`]));
  const found = Object.fromEntries(report.results.map((r, i) => [PAGES[i], r.ok ? rulesOn(r) : {}]));

  if (update) {
    if (problems.length) return { ok: false, problems, axeCore };
    await writeFile(EXPECTED, `${JSON.stringify({
      note: 'Written by "floorcheck --self-test --update-expected" from a real scan of the pages in this folder.', axeCore, pages: found,
    }, null, 2)}\n`);
    return { ok: true, problems, axeCore, updated: true };
  }

  const expected = JSON.parse(await readFile(EXPECTED, 'utf8'));
  if (expected.axeCore !== axeCore) {
    problems.push(`axe-core is ${axeCore}, and ${expected.axeCore} was expected: read what differs below before trusting a scan`);
  }
  for (const [i, name] of PAGES.entries()) {
    if (report.results[i].ok) problems.push(...compare(name, expected.pages[name], found[name]));
  }
  return { ok: problems.length === 0, problems, axeCore };
}
