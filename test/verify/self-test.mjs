// The long self-test: what floorcheck reports on its own test pages, compared
// with a baseline that was observed on a real run. `npm run verify` starts it.
//
// test/pages/*.html are pages with known defects next to their correct twins. The
// baseline names every rule that fired, the elements it fired on and the widths
// it was seen at, so a check that moved from the broken element to its correct
// twin does not pass unnoticed. It also holds what a report says about each
// rule (criterion, EN clause, class, severity), how the notes of the own checks are
// worded, and how far every acting check got: a check that stopped looking and a
// page without faults read the same.
//
// Next to the baseline there are three kinds of questions with answers known in
// advance: rules that are plain functions (self-test-rules.mjs), what a server can
// send (self-test-answers.mjs), and whether a finding names its element rightly.

import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { causeOf } from '../../src/lib/causes.mjs';
import { bucketOf, recordProblems } from '../../src/lib/record.mjs';
import { asText } from '../../src/lib/report-md.mjs';
import { checkAnswers, shareOut } from './self-test-answers.mjs';
import { checkRules } from './self-test-rules.mjs';

export const FIXTURE_DIR = fileURLToPath(new URL('../pages', import.meta.url));
const EXPECTED_PATH = path.join(FIXTURE_DIR, 'expected.json');
/** The folder differs from machine to machine, so it must not get into the baseline. */
const FIXTURE_HREF = pathToFileURL(`${FIXTURE_DIR}${path.sep}`).href;

/**
 * Every fixture is scanned in full. These once more the way it is done before a deploy, which leaves out some of the
 * work and takes other turns in the code: together they make every own check fire that runs then.
 */
const QUICK = [
  'content-fail', 'content-page-fail', 'contrast-limits', 'embedded-pdf-links', 'evidence', 'focus-context-change',
  'focus-loop', 'focus-mark-beside-a-banner', 'focus-mark-faint', 'focus-removed', 'focus-under-glass',
  'keyboard-gate', 'keyboard-moving-page', 'keyboard-trap-first-stop', 'mouse-only', 'negative-control',
  'orientation-locked-rotate', 'orientation-message', 'overlay-installed', 'overlay-mentioned', 'reflow-cut',
  'reflow-outside-cut', 'text-spacing-clipped',
];
const GATES = [
  // Without a key being pressed another check looks after the focus.
  ['negative-control.html', 'without probes', { mode: 'full', probes: false, viewports: '1280x800' }],
  ...QUICK.map((name) => [`${name}.html`, 'in quick mode', {}]),
];
const EVIDENCE_FIXTURE = 'evidence.html';
/** Links without a box of their own: the picture shows what they hold, or the card they lie in. Two of a kind get one. */
const PICTURED = {
  'controls-out-of-reach.html': ['main#main > a.bare:nth-of-type(1)', 'p:nth-of-type(1) > a.bare'],
  'keyboard-link-without-a-box.html': ['a#h', 'a#b', 'a#e'],
};

export async function allFixtureUrls() {
  const names = (await readdir(FIXTURE_DIR)).filter((n) => n.endsWith('.html')).sort();
  return names.map((n) => pathToFileURL(path.join(FIXTURE_DIR, n)).href);
}

/** The fixture file a URL points at, or null when it is not one of ours. */
export function fixtureName(url) {
  try {
    const base = path.basename(fileURLToPath(url));
    return base.endsWith('.html') && existsSync(path.join(FIXTURE_DIR, base)) ? base : null;
  } catch {
    return null;
  }
}

/* ---------- what a page produced, in the form the baseline keeps ---------- */

const s = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sorted = (obj, value) => Object.fromEntries(Object.keys(obj).sort().map((k) => [k, value(obj[k])]));
const at = (what, viewports) => `${what} @ ${(viewports || []).join(', ')}`;

/**
 * How far each acting check got. Times, counts of key presses and what happened to move are left out: they depend on the machine.
 * So does how many stops are held against the one before them.
 */
const REACH = {
  motion: (m) => `watched${m.watchedMs === null ? ' for no change' : ''}: ${s(m.animated, 'endless animation')}, ${s(m.canvases, 'moving canvas', 'moving canvases')}, ${s(m.videos, 'playing video')}`,
  textSpacing: (t) => `${s(t.textRuns, 'run')} of text, ${t.cutOff} cut off`,
  tabWalk: (w) => `${Math.min(w.stops, w.tabStops)} of ${s(w.tabStops, 'stop')}, ${w.complete ? 'full circle' : `not round (${w.heldBy ?? w.stopped ?? 'no reason given'})`}`
    + (w.coversLeft ? `, ${w.coversLeft} under a layer not settled` : '')
    + ['compared', 'carets', 'unseen', 'inFrames', 'players'].filter((k) => w[k]).map((k) => `, ${k} ${w[k]}`).join('')
    + (w.marks ? `, focus marks ${w.marks.kinds ? 'measured' : 'not measured'}${w.marks.under ? `, ${w.marks.under} not judged under something` : ''}${w.marks.left ? `, ${w.marks.left} over the limit` : ''}${w.marks.menuLinks ? `, ${w.marks.menuLinks} in a menu that closes` : ''}` : ''),
  darkTheme: (d) => (d.changed ? `another one in the dark, ${s(d.asked, 'text')} asked again` : 'none that follows the computer'),
  states: (c) => `${s(c.kinds, 'kind')} of link and button in both states, ${c.measured} measured, ${c.unsettled} open`,
  hover: (h) => `${h.tried} of ${s(h.found, 'place')} tried, ${h.revealed} showed something, ${h.pointerOnly} for the pointer only`,
  orientation: (o) => (o.skipped ? `not turned: ${o.skipped}` : `turned from ${o.turned}, ${o.locked} locked, ${o.replaced} replaced`),
  pictureText: (p) => `${s(p.shown, 'picture')}: ${p.read} read, ${p.tooSmall} too small, ${p.vector} drawn, ${p.unread} not to be read`,
  labelInName: (l) => `${l.differ} differ, ${l.cleared} cleared${l.both ? '' : ', nothing to compare'}`,
  facts: (f) => `${f.handlers === undefined ? 'handlers not read' : s(f.handlers, 'handler')}${f.mouseOnly ? `, mouse only: ${f.mouseOnly.asked} asked, ${f.mouseOnly.unread ? 'not settled' : `${f.mouseOnly.proven} proven, ${f.mouseOnly.linked} linked`}` : ''}`
    + (f.hoverKeys ? `, on a key: ${f.hoverKeys.asked} asked, ${f.hoverKeys.opens} open, ${f.hoverKeys.listens} listen` : ''),
  heldBack: (h) => `no dialog: ${h.noDialog.join(', ') || 'none taken for one'}`,
  content: ({ moved, ...c }) => Object.entries(c).map(([what, n]) => `${what} ${n}`).join(', '),
  consistency: (c) => `compared with ${c.pages.join(', ') || 'no page'}${c.skipped.length ? `, not with ${c.skipped.join(', ')}` : ''}, ${s(c.blocksMatched, 'block')} alike`,
};

/**
 * What one fixture produced: per source and bucket every rule with the elements
 * it named, what the rules give as the cause, the verdict of every contrast
 * re-check, the doubts about the page and the reach of the acting checks. Buckets come from bucketOf, so there is exactly
 * one definition of "which bucket is this in".
 */
function observe(result) {
  const seen = {};
  const contrast = [];
  const causes = new Set();
  for (const f of result.findings) {
    if (causeOf(f)) causes.add(`${f.id}: ${plainly(causeOf(f))}`);
    const rules = (seen[f.source] ||= {})[bucketOf(f)] ||= {};
    (rules[f.id] ||= new Set()).add(at(f.selector ?? 'the page', f.viewports));
    if (f.cutShort) rules[f.id].add(at(/The first \d+ of \d+ are listed/.exec(f.ruleDetail)[0], f.viewports));
    if (f.verification) {
      const { outcome, ratio } = f.verification;
      contrast.push(at(`${f.selector} => ${outcome}${typeof ratio === 'number' ? ` ${ratio.toFixed(2)}` : ''}`, f.viewports));
    }
  }
  const reach = new Map();
  for (const [viewport, stats] of Object.entries(result.probes ?? {})) {
    for (const [name, say] of Object.entries(REACH)) {
      if (!stats[name] || stats[name].error) continue;
      const text = `${name}: ${say(stats[name])}`;
      reach.set(text, [...(reach.get(text) ?? []), viewport]);
    }
  }
  // On the pages made for the table of criteria: which lines say "nothing here to apply it to".
  const absent = /^criteria-/.test(fixtureName(result.url) || '') && result.criteria?.filter((r) => r.status === 'absent').map((r) => r.sc);
  return {
    expected: sorted(seen, (buckets) => sorted(buckets, (rules) => sorted(rules, (set) => [...set].sort()))),
    ...(causes.size && { causes: [...causes].sort() }),
    ...(contrast.length && { contrast: contrast.sort() }),
    ...(absent && { absent }),
    // How many letters are transparent changes with the slide that is on.
    ...(result.target.doubts.length && { doubts: result.target.doubts.map((d) => at(d.text.replaceAll(FIXTURE_HREF, '').replace(/ \(\d+ of \d+ characters\)/, ''), d.viewports)).sort() }),
    ...(reach.size && { reach: [...reach].map(([text, viewports]) => at(text, viewports)).sort() }),
  };
}

/** Words in pictures are read on a Mac only. */
const readHere = (reach = []) => (process.platform === 'darwin' ? reach : reach.filter((line) => !line.startsWith('pictureText:')));

/** What a report says about a finding besides its words. A wrong criterion is as bad as a missing finding. */
const standing = (f) => [
  f.sc ?? 'no criterion', ...(f.alsoSc ?? []), f.level && `level ${f.level}`, f.wcagVersion && `WCAG ${f.wcagVersion}`,
  f.enClauses?.length ? f.enClauses.join(' ') : 'no EN clause', f.class, f.severity ?? 'no severity', f.impact ?? 'no impact',
].filter(Boolean).join(', ');

/** Without what was measured, quotes or names. */
const plainly = (text) => text.replaceAll(FIXTURE_HREF, '')
  .replace(/"[^"]*"/g, '"..."').replace(/#[\da-f]{3,8}\b/gi, '#').replace(/-?\d+(\.\d+)?/g, '0');
/** How a note is worded. A finding that gives the wrong reason is no better than a missing one. */
const wording = (f) => (f.source === 'extra' && f.note ? plainly(f.note) : null);

/** What the findings of each rule have to say of themselves, all of them together. */
function perRule(results, read) {
  const rules = {};
  for (const f of results.flatMap((r) => r.findings)) {
    const text = read(f);
    if (text) (rules[`${f.source}/${bucketOf(f)}/${f.id}`] ||= new Set()).add(text);
  }
  return sorted(rules, (set) => [...set].sort());
}

/** What no baseline may take in: a check that broke off, and a finding that explains nothing. */
function broken(name, result) {
  const out = result.findings.filter((f) => f.id === 'extra-check-error').map((f) => `${name}: an own check broke off: ${f.detail}`);
  for (const [viewport, stats] of Object.entries(result.probes ?? {})) {
    for (const [check, st] of Object.entries(stats)) if (st?.error) out.push(`${name}: ${check} broke off at ${viewport}: ${st.error}`);
  }
  const mute = [...new Set(result.findings.filter((f) => !f.message || !f.detail).map((f) => f.id))];
  if (mute.length) out.push(`${name}: findings that explain nothing: ${mute.join(', ')}`);
  return out;
}

/* ---------- comparing with the baseline ---------- */

function diffSets(label, want = [], got = [], missingHint, extraHint) {
  const missing = want.filter((x) => !got.includes(x));
  const extra = got.filter((x) => !want.includes(x));
  const out = [];
  if (missing.length) out.push(`${label} MISSING: ${missing.join(' | ')} - ${missingHint}`);
  if (extra.length) out.push(`${label} UNEXPECTED: ${extra.join(' | ')} - ${extraHint}`);
  return out;
}

const keysOf = (...objects) => [...new Set(objects.flatMap((o) => Object.keys(o || {})))].sort();

function diffFixture(name, want, got) {
  const problems = [];
  for (const source of keysOf(want.expected, got.expected)) {
    for (const bucket of keysOf(want.expected?.[source], got.expected[source])) {
      const w = want.expected?.[source]?.[bucket] || {};
      const g = got.expected[source]?.[bucket] || {};
      const label = `${name}: ${source}/${bucket}`;
      problems.push(...diffSets(label, Object.keys(w), Object.keys(g),
        'injection or a rule silently stopped working', 'a filter leaked or a new rule appeared'));
      for (const rule of Object.keys(w).filter((r) => r in g)) {
        problems.push(...diffSets(`${label}/${rule}`, w[rule], g[rule],
          'the rule still fires, but no longer on this element or at this width', 'the rule fires where it did not before'));
      }
    }
  }
  problems.push(...diffSets(`${name}: nothing to apply to`, want.absent, got.absent,
    'something is now seen on the page that is not there', 'something on the page is no longer seen'));
  problems.push(...diffSets(`${name}: causes`, want.causes, got.causes,
    'the report no longer names this as the cause', 'the report names another cause than before'));
  problems.push(...diffSets(`${name}: contrast re-check`, want.contrast, got.contrast,
    'the re-check no longer reaches this verdict', 'the re-check reached a verdict the baseline does not have'));
  problems.push(...diffSets(`${name}: doubts`, want.doubts, got.doubts,
    'the page is no longer doubted', 'the page is doubted, and was not before'));
  problems.push(...diffSets(`${name}: reach`, readHere(want.reach), readHere(got.reach),
    'an acting check no longer gets this far', 'an acting check gets to another place than before'));
  return problems;
}

/** Rules seen on both sides; one that is on one side only shows up at its fixture. */
const diffRules = (what, want, got, whole) => Object.keys(got).filter((rule) => want?.[rule]).flatMap((rule) => diffSets(
  `${rule}: ${what}`, whole ? want[rule] : want[rule].filter((x) => got[rule].includes(x)), got[rule],
  'no finding says this any more', 'findings now say something else about it',
));
const diffAllRules = (want, got, whole) => [
  ...diffRules('what it stands for', want?.rules, got.rules, whole),
  ...diffRules('its notes', want?.notes, got.notes, whole),
];

const ruleNames = (fixtures) => new Set(Object.values(fixtures).flatMap((f) => Object.values(f.expected ?? {}))
  .flatMap((buckets) => Object.values(buckets)).flatMap((rules) => Object.keys(rules)));

/* ---------- evidence ---------- */

/* Serialized into the page. Shares no code with the scanner on purpose. */
function whatIsThere(selector) {
  let found;
  try {
    found = selector.split(' >>> ').reduce((roots, part) => roots.flatMap((root) => [...(root.shadowRoot ?? root).querySelectorAll(part)]), [document]);
  } catch {
    return { found: 'not a selector' };
  }
  if (found.length !== 1) return { found: `finds ${found.length} elements` };
  const steps = [];
  for (let n = found[0]; n; n = n.parentNode ?? n.host) steps.push(n.parentNode ? [...n.parentNode.childNodes].indexOf(n) : '^');
  return { place: steps.join('/'), code: found[0].outerHTML };
}

/**
 * Every own finding has to name an element that its selector finds again, and
 * that one alone, has to show its code, and may name it once only.
 */
async function checkEvidence(result, browser) {
  const plain = (code) => code.replace(/_gl=\w+/g, '_gl=').replace(/\s+/g, ' ').slice(0, 60);
  const own = result.findings.filter((f) => f.source === 'extra' && f.selector);
  const problems = [];
  const named = new Set();
  for (const viewport of new Set(own.map((f) => f.viewports[0]))) {
    const [width, height] = viewport.split('x').map(Number);
    const page = await browser.newPage({ viewport: { width, height } });
    try {
      await page.goto(result.url);
      for (const f of own.filter((x) => x.viewports[0] === viewport)) {
        const label = `evidence: ${f.id} at ${viewport}, ${f.selector}`;
        const { found, place, code } = await page.evaluate(whatIsThere, f.selector);
        if (found) { problems.push(`${label}: ${found}`); continue; }
        if (!plain(code).startsWith(plain(f.htmlSnippet ?? ''))) problems.push(`${label}: shows ${plain(f.htmlSnippet ?? '')}, the page has ${plain(code)}`);
        const once = `${f.id} ${bucketOf(f)} ${place}`;
        if (named.has(once)) problems.push(`${label}: the same element is named more than once`);
        named.add(once);
      }
    } finally {
      await page.close();
    }
  }
  if (!own.length) problems.push('evidence: no own finding to look at');
  return problems;
}

const withoutPicture = (name, { findings }) => (PICTURED[name] ?? []).filter((place) => !findings.some((f) => f.selector === place && f.picture))
  .map((place) => `${name}: ${place} has no picture`);

/* ---------- the two reports ---------- */

const LISTED_AS = { conformance: 'To fix', review: 'To look at by hand', advisory: 'Advice', context: 'Context', cleared: 'Measured again and passed' };

/** What each entry of a report says, under "part of the report, rule". */
function entriesOf(parts, titleOf, entries, ruleOf) {
  const said = new Map();
  for (const part of parts) {
    for (const entry of part.split(entries).slice(1)) {
      const key = `${titleOf(part)} ${ruleOf(entry)}`;
      said.set(key, `${said.get(key) ?? ''}${entry}`);
    }
  }
  return said;
}

/** Everything that was found stands in both reports, in its part and under its rule, by its name and its address. Of several with one name in one place, one address is enough. */
async function checkReports(results, outDir) {
  const [md, html] = await Promise.all(['findings.md', 'report.html'].map((f) => readFile(path.join(outDir, f), 'utf8')));
  const esc = (v) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const reports = [
    ['findings.md', entriesOf(md.split(/^## /m), (p) => p.split('\n')[0], /^### /m, (e) => /^- \*\*Rule:\*\* ([\w-]+):/m.exec(e)?.[1] ?? /^`([\w-]+)`/.exec(e)?.[1]), asText],
    ['report.html', entriesOf(html.split(/(?=<h2)/), (p) => /^<h2[^>]*>([^<:]+)/.exec(p)?.[1], /(?=<(?:section|div) class="entry")/, (e) => /<dt>Rule<\/dt><dd>([\w-]+):/.exec(e)?.[1] ?? /<code>([\w-]+)<\/code> \u00b7/.exec(e)?.[1]), esc],
  ];
  const problems = new Set();
  const alike = new Map();
  for (const f of results.flatMap((r) => r.findings)) {
    const key = `${LISTED_AS[bucketOf(f)]} ${f.id}`;
    const name = f.sample || f.place?.name || null;
    const same = `${key} ${name ? `"${name}"` : f.selector}`;
    alike.set(same, { key, name, selectors: [...(alike.get(same)?.selectors ?? []), f.selector ?? ''] });
  }
  for (const { key, name, selectors } of alike.values()) {
    for (const [file, entries, write] of reports) {
      const entry = entries.get(key);
      if (!entry) problems.add(`${file}: "${key}" is not in it`);
      else if (name && !entry.includes(`"${write(name)}"`)) problems.add(`${file}: "${key}" does not name "${name}"`);
      else if (!selectors.some((selector) => entry.includes(write(selector)))) problems.add(`${file}: "${key}" does not say where ${name ? `"${name}"` : 'it'} is: ${selectors[0]}`);
    }
  }
  for (const r of results) {
    for (const bucket of ['conformance', 'review']) {
      const n = r.findings.filter((f) => bucketOf(f) === bucket).length;
      const row = `| ${bucket === 'review' ? 'To look at' : 'Violations'} | ${n} |`;
      const page = md.split(`\n### ${r.target.finalUrl || r.url}\n`)[1]?.split('\n### ')[0] ?? '';
      if (!page.includes(row)) problems.add(`findings.md: ${fixtureName(r.url)}: the page does not say ${row}`);
    }
  }
  return [...problems];
}

/* ---------- the run ---------- */

const listed = (problems) => problems.map((p) => `  - ${p}`).join('\n');

/**
 * `results` are the scans of the fixture pages; `scanners` have a browser each and
 * scan one more address; `axe` is the axe-core module. Returns the exit code.
 */
export async function runSelfTest({ results, scanners, outDir, axe, whole, update, say }) {
  const axeCore = axe.version;
  const observed = {};
  const failed = [];
  const scanned = [];
  const take = (name, r) => {
    if (!r.ok) { failed.push(`${name}: was not scanned (${r.error})`); return; }
    failed.push(...broken(name, r));
    observed[name] = observe(r);
    scanned.push(r);
  };
  for (const r of results) take(fixtureName(r.url), r);
  const gates = GATES.filter(([fixture]) => fixture in observed);
  const again = await shareOut(gates, scanners, ({ scan }, [fixture, , how]) => scan(pathToFileURL(path.join(FIXTURE_DIR, fixture)).href, how)
    .catch((err) => ({ ok: false, error: err.message })));
  gates.forEach(([fixture, way], i) => take(`${fixture} ${way}`, again[i]));

  let baseline = null;
  try {
    baseline = JSON.parse(await readFile(EXPECTED_PATH, 'utf8'));
  } catch (err) {
    if (!update) {
      say(`self-test FAILED: cannot read ${EXPECTED_PATH} (${err.message})`);
      return 2;
    }
  }
  const known = baseline?.fixtures || {};
  const said = { rules: perRule(scanned, standing), notes: perRule(scanned, wording) };

  const evidence = results.find((r) => r.ok && fixtureName(r.url) === EVIDENCE_FIXTURE);
  const asked = await checkRules({ axe, results: scanned, whole });
  const answers = whole ? await checkAnswers(scanners) : { asked: 0, problems: [] };
  const problems = [...failed, ...asked.problems, ...answers.problems, ...(evidence ? await checkEvidence(evidence, scanners[0].browser) : []),
    ...results.filter((r) => r.ok).flatMap((r) => withoutPicture(fixtureName(r.url), r))];

  if (update) {
    if (problems.length) {
      say(`baseline NOT written:\n${listed(problems)}`);
      return 2;
    }
    // A new baseline makes whatever the scanner does now the norm, so what changes is
    // said, and a rule that is gone altogether has to be let go of by name.
    const changes = Object.entries(observed).flatMap(([name, got]) => (known[name] ? diffFixture(name, known[name], got) : [`${name}: is new`]));
    changes.push(...diffAllRules(baseline, said, whole));
    if (whole) changes.push(...Object.keys(known).filter((name) => !(name in observed)).map((name) => `${name}: is gone`));
    say(changes.length ? `changes against the baseline so far:\n${listed(changes)}` : 'nothing changes against the baseline so far');
    const merged = whole ? observed : { ...known, ...observed };
    const now = ruleNames(merged);
    const lost = [...ruleNames(known)].filter((id) => !now.has(id));
    if (lost.length && !process.env.FLOORCHECK_ACCEPT_LOST) {
      say(`baseline NOT written: ${lost.join(', ')} fired before and fires on no fixture now. Repair the check, or, when the rule is gone on purpose, run again with FLOORCHECK_ACCEPT_LOST=1.`);
      return 2;
    }
    const both = (a, b) => Object.fromEntries(keysOf(a, b).map((k) => [k, [...new Set([...(a?.[k] ?? []), ...(b[k] ?? [])])].sort()]));
    await writeFile(EXPECTED_PATH, `${JSON.stringify({
      note: 'Written by "npm run verify -- --update" from a real scan of every page in this folder in full mode, and of some of them in quick mode as well. Write it again after any axe-core update, and read the changes it prints before keeping it.',
      axeCore,
      generatedAt: new Date().toISOString(),
      ...(whole ? said : { rules: both(baseline?.rules, said.rules), notes: both(baseline?.notes, said.notes) }),
      fixtures: sorted(merged, (x) => x),
    }, null, 2)}\n`);
    say(`wrote ${EXPECTED_PATH} (${Object.keys(merged).length} fixtures)`);
    return 0;
  }

  // The written record, read back: its `bucket` must be the section each finding is reported in.
  try {
    problems.push(...recordProblems(JSON.parse(await readFile(path.join(outDir, 'findings.json'), 'utf8'))));
  } catch (err) {
    problems.push(`findings.json could not be read back (${err.message})`);
  }
  problems.push(...await checkReports(results.filter((r) => r.ok), outDir).catch((err) => [`the reports could not be read back (${err.message})`]));
  if (baseline.axeCore !== axeCore) {
    problems.push(`axe-core changed: baseline ${baseline.axeCore}, running ${axeCore} - read what differs, then run again with --update`);
  }
  if (!Object.keys(known).length) problems.push('the baseline lists no fixtures');
  if (whole) {
    for (const name of Object.keys(known)) {
      if (!(name in observed) && !failed.some((p) => p.startsWith(`${name}:`))) {
        problems.push(`${name}: in the baseline but not in test/pages/ - restore the file or run again with --update`);
      }
    }
  }
  for (const [name, got] of Object.entries(observed)) {
    if (known[name]) problems.push(...diffFixture(name, known[name], got));
    else problems.push(`${name}: no baseline entry - run again with --update and read the changes`);
  }
  problems.push(...diffAllRules(baseline, said, whole));
  if (problems.length) {
    say(`\nself-test FAILED:\n${listed(problems)}`);
    return 1;
  }
  say(`self-test PASSED: ${Object.keys(observed).length} fixture(s) match the baseline, ${asked.asked} rules hold`
    + `${whole ? `, ${answers.asked} server answers judged right` : ''} (axe-core ${axeCore})`);
  return 0;
}
