// What the two readable reports say. It is worked out once, here, and written
// twice: findings.md (report-md.mjs) and report.html (report-html.mjs).
//
// The report begins with things to fix, in plain words, for the person who owns
// the site. What a developer needs - the rule, the numbers, the code, every
// element - stands under each of them. findings.json is the record.

import { plainWords } from './words.mjs';
import { thingsIn } from './causes.mjs';
import { bucketOf, isForeign, ofAll, plural } from './record.mjs';
import { criterion } from './criteria.mjs';
import { criteriaOfPages } from './criteria-table.mjs';

const ORIGIN = { axe: 'axe-core', extra: "floorcheck's own check", lint: 'source lint' };

const oneLine = (html, max) => {
  const flat = String(html).replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}...` : flat;
};
const listed = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const unique = (list) => [...new Set(list)];
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function sourceText(sl) {
  if (!sl) return null;
  if (!Array.isArray(sl.candidates)) return `${sl.file}:${sl.line} (${sl.confidence}, via ${sl.via})`;
  return `${sl.candidates.map((c) => `${c.file}:${c.line}`).join(' or ')} (low confidence, via ${sl.via})`;
}

const addressOf = (r) => r.target?.finalUrl || r.url;

/** Pages of one site are told apart by what follows the host. */
function shortNames(results) {
  const urls = results.map((r) => new URL(addressOf(r)));
  const oneSite = unique(urls.map((u) => u.host)).length === 1;
  const names = urls.map((u) => (u.protocol === 'file:' ? u.pathname.split('/').at(-1) : `${oneSite ? '' : u.host}${u.pathname}${u.search}`));
  return new Map(results.map((r, i) => [addressOf(r), names[i]]));
}

/* ---------- things to fix, and things to look at ---------- */

function embeddedText({ address, foreign }) {
  // A `data:` address is the whole document.
  if (!/^(https?|file):/.test(address ?? '')) return 'In an embedded page that this page writes itself.';
  return `In an embedded page${foreign ? ' of another site' : ''} (${oneLine(address, 120)}).`;
}

/**
 * The elements behind an entry, each once: the same link on three pages is one
 * line, and five links with one name on one page are five. An explanation all of
 * them share, `common`, is not repeated.
 */
function elementRows(findings, common = null) {
  const rows = new Map();
  for (const f of findings) {
    const { component } = f.place ?? {};
    // The words that are lost say more than the first ones of the box that cuts them.
    const name = f.sample ?? f.place?.name;
    const html = f.htmlSnippet ? oneLine(f.htmlSnippet, 160) : null;
    // At another width the same element may have another selector. Its code is the same then.
    const another = (r) => r.pages.includes(f.page) && r.selector !== f.selector
      && (r.html !== html || r.widths.some((w) => f.viewports?.includes(w)));
    let key = [name ? `${component}\0${name}` : f.selector, f.verification?.ratio].join('\0');
    while (rows.has(key) && another(rows.get(key))) key += '+';
    const known = rows.get(key);
    if (known) {
      known.pages.push(f.page);
      known.widths.push(...f.viewports);
      known.picture ??= f.picture;
      continue;
    }
    const text = f.source === 'axe' ? f.detail : f.note;
    rows.set(key, {
      selector: f.selector,
      name: name || null,
      source: sourceText(f.sourceLocation),
      html,
      text: [text !== common && text, f.embedded && embeddedText(f.embedded)].filter(Boolean).join(' ') || null,
      picture: f.picture ?? null,
      pages: [f.page],
      widths: [...f.viewports ?? []],
    });
  }
  return [...rows.values()]
    .filter((r) => r.selector || r.html || r.source || r.text)
    .map((r) => ({ ...r, pages: unique(r.pages), widths: unique(r.widths) }));
}

const PARTS = ['cookie panel', 'dialog', 'header', 'menu', 'main part', 'footer'];

function whereText(thing, names, elements) {
  const parts = PARTS.filter((p) => thing.findings.some((f) => f.place?.part === p)).map((p) => `the ${p}`);
  const there = parts.length && `in ${listed(parts)}`;
  const on = [...thing.perPage.keys()].map((address) => names.get(address));
  const pages = on.length === names.size ? `on all ${names.size} pages` : `on ${on.length} of ${names.size} pages (${on.join(', ')})`;
  const name = elements.find((e) => e.name)?.name;
  const example = !name ? '' : thing.places === 1 ? `: "${name}"` : `, for example "${name}"`;
  const amount = `${thing.findings.some((f) => f.cutShort) ? 'at least ' : ''}${plural(thing.places, 'place')}`;
  // Where some stand in no part that has a name, it is said how many do.
  const inOne = thing.findings.filter((f) => !f.place || PARTS.includes(f.place.part));
  const some = there && inOne.length < thing.findings.length && `${new Set(inOne.map((f) => `${f.page}\0${f.selector}`)).size} of them ${there}`;
  return capital([!some && there, names.size > 1 && pages, amount, some].filter(Boolean).join(', ')) + example;
}

const SCOPES = {
  site: 'It is the same on every page, so one change should settle it for the whole site.',
  block: 'More than one page has it, so it is probably one shared block.',
};

/** The code of another site can be exchanged or complained about, not repaired. */
const foreignFix = (host) => `It is in the code of ${host}, which this page only shows. Ask them to repair it, `
  + 'or show it another way: a link, or another maker. It counts for this page all the same.';

function thingModel(thing, names, isVerdict) {
  const { findings } = thing;
  const [f] = findings;
  // Numbers that differ from element to element go to each of them.
  const measured = findings.some((g) => g.verification);
  const detail = measured ? null : f.ruleDetail || f.detail;
  const elements = elementRows(findings, detail);
  return {
    ...plainWords(f, isVerdict),
    ...(isVerdict && isForeign(f) && { fix: foreignFix(new URL(f.embedded.address).host) }),
    id: f.id,
    severity: f.severity,
    places: thing.places,
    where: whereText(thing, names, elements),
    scope: names.size > 1 ? SCOPES[thing.scope] ?? null : null,
    cause: !isVerdict ? null : thing.colours ? `${thing.colours[0]} on ${thing.colours[1]}` : thing.cause,
    criterion: criterion(f.sc),
    alsoFails: (f.alsoSc ?? []).map(criterion).filter(Boolean),
    rule: f.message,
    source: ORIGIN[f.source] || f.source,
    impact: f.impact,
    widths: unique(findings.flatMap((g) => g.viewports)),
    detail,
    helpUrl: f.helpUrl,
    // Who has to decide needs to read what was measured there.
    pictures: elements.filter((e) => e.picture).map((e) => ({ file: e.picture, name: e.name, text: isVerdict ? null : e.text })),
    elements,
  };
}

function thingModels(results, bucket, names) {
  const pages = results.map((r) => ({
    address: addressOf(r),
    findings: r.findings.filter((f) => bucketOf(f) === bucket)
      .map((f) => ({ ...f, page: names.get(addressOf(r)) })),
  }));
  const isVerdict = bucket === 'conformance';
  return thingsIn(pages, isVerdict).map((t) => thingModel(t, names, isVerdict));
}

/** What is read by rule and not repaired one by one: advice, facts, the record of what passed. */
function ruleModels(findings) {
  const groups = new Map();
  for (const f of findings) groups.set(f.id, [...(groups.get(f.id) ?? []), f]);
  return [...groups.values()].sort((a, b) => b.length - a.length).map((group) => ({
    id: group[0].id,
    message: group[0].message,
    count: group.length,
    helpUrl: group[0].helpUrl,
    elements: elementRows(group),
  }));
}

/* ---------- what was looked at ---------- */

/**
 * How far the checks that act on the page got, per viewport. A check that found
 * nothing says little unless the report also says what it looked at.
 */
export function reachModel(probes) {
  const lines = [];
  for (const [viewport, st] of Object.entries(probes || {})) {
    const parts = [];
    const failed = (name, s) => (s && s.error ? `${name} did not run (${s.error})` : null);

    const walk = st.tabWalk;
    if (walk) {
      let reach = 'came full circle';
      if (!walk.complete) {
        reach = walk.heldBy
          ? `focus was held by ${walk.heldBy}, so the page behind it was not walked`
          : `did not come full circle${walk.stopped ? ` (${walk.stopped})` : ''}`;
      }
      if (walk.missed) reach += `, but ${plural(walk.missed, 'visible link or button', 'visible links or buttons')} never held focus`;
      parts.push(failed('Tab walk', walk) || (walk.complete && !walk.stops
        ? 'Tab walk: nothing on the page takes the keyboard' : `Tab walk: ${plural(walk.stops, 'stop')} in ${plural(walk.presses, 'press', 'presses')}, ${reach}`));
      if (walk.inFrames) parts.push(`${plural(walk.inFrames, 'stop')} in embedded pages: no look at the focus marks there, nor at what covers them`);
      if (walk.coversLeft) parts.push(`${plural(walk.coversLeft, 'more stop')} under a layer, not settled: something moved there at every look, or there was no time left`);
      // The quick mode measures them at its first width only.
      if (!walk.error && walk.stops && !walk.marks) parts.push('focus marks: not looked at at this width');
      if (walk.marks) {
        const { kinds, measured, moving, under, menu, left } = walk.marks;
        const open = [
          under && `${plural(under, 'element')} not judged because something lay over ${under === 1 ? 'it' : 'them'}`,
          walk.unseen && `${plural(walk.unseen, 'hidden control')} with something drawn in ${walk.unseen === 1 ? 'its' : 'their'} place not measured`,
          menu && `${plural(menu, 'element')} not measured in menus that close without focus`,
          left && `${plural(left, 'element')} over the limit`,
        ].filter(Boolean);
        if (measured || open.length) parts.push([`focus marks: ${plural(kinds, 'kind')} measured${moving ? ', the page never came to rest' : ''}`, ...open].join(', '));
      }
    }
    const { states } = st;
    if (states) {
      const open = (states.notMeasured || 0) + states.unsettled;
      parts.push(failed('colours under the pointer', states) || `colours under the pointer and with focus: ${plural(states.kinds, 'kind')} of link and button read`
        + `${open ? `, ${open} not settled` : ''}${states.left ? `, ${plural(states.left, 'kind')} over the limit` : ''}${states.stopped ? ` (${states.stopped})` : ''}`);
    }
    const { darkTheme } = st;
    if (darkTheme) parts.push(failed('dark theme', darkTheme) || (darkTheme.changed ? 'dark theme: switched on, its text measured' : 'dark theme: none that follows the setting of the computer'));
    const spacing = st.textSpacing;
    if (spacing) parts.push(failed('text spacing', spacing) || `text spacing: ${spacing.textRuns} runs of text measured, ${spacing.cutOff} cut off`);
    const turn = st.orientation;
    if (turn && !turn.skipped) parts.push(failed('orientation', turn) || `orientation: turned ${turn.turned}`);
    const hover = st.hover;
    if (hover) parts.push(failed('hover', hover) || `hover: pointer moved onto ${ofAll(hover.tried, hover.found, 'place')}, ${hover.revealed} showed a panel`);
    const motion = st.motion;
    if (motion) {
      parts.push(failed('motion', motion) || (motion.watchedMs === null
        ? 'motion: animations and videos read, changes not watched'
        : `motion: page watched for ${(motion.watchedMs / 1000).toFixed(1)} s`));
    }
    const words = st.pictureText;
    if (words) {
      const unread = (words.unread || 0) + (words.overLimit || 0);
      parts.push(failed('words in pictures', words) || words.skipped || `words in pictures: ${plural(words.read, 'picture')} read, ${words.found} with words that stand nowhere else${unread ? `, ${unread} not read` : ''}`);
    }
    const pages = st.consistency;
    if (pages) {
      parts.push(failed('page comparison', pages) || (pages.pages.length
        ? `compared with ${pages.pages.join(', ')}: ${plural(pages.blocksMatched, 'repeated block')} matched`
        : `no other page compared${pages.note ? ` (${pages.note})` : ''}`)
        + (pages.skipped && pages.skipped.length ? `, could not read ${pages.skipped.join(', ')}` : ''));
    }
    if (parts.length) lines.push({ viewport, text: `${parts.join('; ')}.` });
  }
  return lines;
}

function pageModel(r) {
  const t = r.target;
  const count = (bucket) => r.findings.filter((f) => bucketOf(f) === bucket).length;
  return {
    address: addressOf(r),
    violations: count('conformance'),
    review: count('review'),
    doubts: t.doubts.map((d) => `At ${d.viewports.join(', ')}: ${d.text}.`),
    facts: [
      addressOf(r) !== t.requestedUrl && ['Address asked for', t.requestedUrl],
      ['Title', t.title || '(none)'],
      ['Language', t.htmlLang || '(not given)'],
      ['HTTP answer', t.httpStatus ?? 'none'],
      t.guardWarning && ['Scanned all the same', t.guardWarning],
      t.heldBack && ['Held back', Object.entries(t.heldBack).map(([host, n]) => `${plural(n, 'request')} to ${host}`).join(', ')],
      r.screenshots.length && ['Screenshots', r.screenshots.join(', ')],
    ].filter(Boolean),
    reach: reachModel(r.probes),
  };
}

/** What this run left out. Whoever reads "nothing found" has to know where nobody looked. */
export function notRun(run) {
  if (!run.extraChecks) return "everything but axe-core: the scanner's own checks were switched off (`--no-extra-checks`)";
  const full = run.mode === 'full';
  const sizes = run.viewports.map((v) => v.split('x').map(Number));
  const left = [];
  if (!run.probes) left.push('everything that presses Tab, turns the screen, widens the text or moves the pointer (`--no-probes`)');
  if (!full) {
    left.push('what only a full scan (`--mode full`) looks at: descriptions of pictures that say nothing and words in pictures (1.1.1, 1.4.5), links that do not say where they lead (2.4.4), '
      + 'titles that say little (2.4.2), text that only looks like a heading and choices without a question (1.3.1), fields named only by the grey text in them (3.3.2), '
      + 'videos without sound (1.2.1), text that sticks out of its box (1.4.10), passages in another language (3.1.2), single-key shortcuts (2.1.4), '
      + 'an order of the keyboard set by hand (2.4.3), fields that change the page (3.2.2), '
      + `${run.probes ? `things that move (2.2.2), panels under the pointer (1.4.13, 2.1.1), colours under the pointer and with focus (1.4.3), the dark theme (1.4.3), ${sizes.length > 1 ? 'focus marks at the other widths (1.4.11, 2.4.7), ' : ''}` : ''}the table of all criteria`);
  }
  if (!run.samplePages) left.push('comparison with other pages of the site (3.2.3, 3.2.4, 3.2.6)');
  if (!sizes.some(([w]) => w <= 320)) left.push('a window 320 px wide (1.4.10)');
  if (run.probes && !sizes.some(([w, h]) => h > w)) left.push('a screen that is turned (1.3.4)');
  if (!run.contrastRecheck) left.push('the second measurement of contrast (`--no-contrast-recheck`)');
  return left.join('; ') || null;
}

/** What the widths before the break had shown. It is no result, and a pity to throw away. */
function foundBefore({ viewports, findings }) {
  const violations = findings.filter((f) => bucketOf(f) === 'conformance');
  const kinds = unique(violations.map((f) => f.id)).map((id) => {
    const same = violations.filter((f) => f.id === id);
    return `${plainWords(same[0], true).what} (${plural(same.length, 'place')})`;
  });
  const review = findings.filter((f) => bucketOf(f) === 'review').length;
  return `Before that it was looked at ${viewports.join(' and ')}, and this was found there, counted nowhere in this report: `
    + `${kinds.join(' ') || 'no violation.'} ${review ? `${plural(review, 'item')} to look at. ` : ''}The record has them under "before".`;
}

/* ---------- the whole report ---------- */

export function reportModel(report, { advisory }) {
  const { manifest, results } = report;
  const { run } = manifest;
  const scanned = results.filter((r) => r.ok && !r.lintOnly);
  const names = shortNames(scanned);
  const fix = thingModels(scanned, 'conformance', names);
  const look = thingModels(scanned, 'review', names);
  const amount = (list) => (list.length
    ? `${plural(list.length, 'thing')}, in ${plural(list.reduce((sum, t) => sum + t.places, 0), 'place')}` : 'nothing found');
  const hosts = unique(scanned.map((r) => new URL(addressOf(r)).host)).filter(Boolean);
  const inBucket = (bucket) => scanned.flatMap((r) => r.findings.filter((f) => bucketOf(f) === bucket));
  const adviceListed = advisory || run.mode === 'full';
  const leftOut = notRun(run);
  return {
    title: `${hosts.join(', ') || 'Accessibility scan'}: ${scanned.length ? `${plural(fix.length, 'thing')} to fix` : 'not scanned'}`,
    lead: scanned.length ? [
      `${plural(scanned.length, 'page')}, looked at ${listed(run.viewports.map((v) => v.split('x')[0]))} pixels wide.`,
      `**To fix:** ${amount(fix)}. **To look at by hand:** ${amount(look)}.`,
      ...(leftOut ? [`**Not run:** ${leftOut}.`] : []),
    ] : [],
    notScanned: results.filter((r) => !r.ok).map((r) => ({ address: r.url, why: r.error, refused: r.notScanned === true, before: r.before ? foundBefore(r.before) : null })),
    fix,
    look,
    cleared: ruleModels(inBucket('cleared')),
    context: ruleModels(inBucket('context')),
    advice: adviceListed ? ruleModels(inBucket('advisory')) : [],
    adviceHeld: adviceListed ? 0 : scanned.reduce((sum, r) => sum + r.advisoryTotal, 0),
    lint: results.filter((r) => r.lintOnly).map((r) => ({ config: r.lintConfigHint, rules: ruleModels(r.findings) })),
    pages: scanned.map(pageModel),
    criteria: criteriaOfPages(scanned.map((r) => r.criteria).filter(Boolean)),
    manifest: [
      ['Mode', run.mode],
      leftOut && ['Not run', leftOut.replaceAll('`', '')],
      ['floorcheck', manifest.version],
      ['axe-core', manifest.engine.axeCore],
      ['Browser', `${manifest.browser.version} (tier: ${manifest.browser.tier}, headless: ${manifest.browser.headless})`],
      ['Node / platform', `${run.node} / ${run.platform}`],
      ['Viewports', run.viewports.join(', ')],
      ['Conformance tags', run.conformanceTags.join(', ')],
      ['Started', run.startedAt],
      ['Finished', run.finishedAt ?? 'no, it was stopped before the end'],
      run.project && ['Project (source mapping)', run.project],
      run.lint && ['jsx-a11y pass', run.lint],
    ].filter(Boolean),
  };
}

/**
 * What both reports say in the same words. `code` and **strong** are markup here.
 * What stands in brackets and begins with code is for whoever runs the scanner:
 * findings.md has it, and report.html, which goes to the owner of the site, does not.
 */
export const TEXT = {
  method: 'A program finds a small part of the barriers on a page. This one has checks for some failures of '
    + 'some of the 55 criteria of WCAG 2.2 A and AA and decides none of them completely; a full scan (`--mode full`) lists for each what was looked '
    + 'at and what is left. The rest needs a person. A clean scan is **not** a conformance claim.',
  doubt: '**Check this first.** The page may have looked different to the scanner than it does to visitors.',
  fix: 'Failures of WCAG A and AA. Only what stands here may be called a failure.',
  look: 'The scan could not decide these. Each may be a failure or nothing at all. **Never** report one as a failure without looking.',
  cleared: 'Text whose contrast axe-core reported or could not decide. Measured again from the styles and from the picture, each passes. Kept for the record, **not** to be reported.',
  context: 'Facts about the page that change how the results read. Not failures.',
  advice: 'Good practice and AAA. Useful, but **not** failures of WCAG A or AA, and never part of a conformance table.',
  lint: 'Code that tends to cause a barrier, found in the source: not a verified failure of the page, and counted separately. '
    + 'A rule that fails the build is better than a scan that comes back. Turn on the full `jsx-a11y` set:',
  reach: 'What the checks that press Tab, move the pointer, turn the screen and widen the text got to see. Where they found nothing, this is what they looked at.',
  next: 'Before anybody says that the pages meet WCAG, a person has to go through them by hand, with the keyboard and with a screen reader. '
    + 'W3C has a short list to begin with: https://www.w3.org/WAI/test-evaluate/easy-checks/',
};
export const heldText = (n) => `${plural(n, 'piece')} of advice not listed after a quick scan (\`--advisory\` lists them).`;
export const notScannedText = (n) => [`${n.why}. This is no result, not a pass.`, n.before].filter(Boolean).join(' ');

/** V3.2.1 is the version the EU has cited; it holds WCAG 2.1. */
const clauseText = (c) => (c.enClause ? `EN 301 549 V3.2.1, ${c.enClause.replace('EN-', '')}` : `no clause in EN 301 549 V3.2.1, new in WCAG ${c.since}`);
const criterionText = (c) => (c ? `WCAG ${c.num} ${c.name} (${c.level}, since ${c.since}) · ${clauseText(c)}` : 'none');

/** What a developer needs to know about an entry, as rows. */
export const factsOf = (t) => [
  ['Rule', `${t.id}: ${t.rule}`],
  ['Criterion', criterionText(t.criterion)],
  t.alsoFails.length && ['Counts for', t.alsoFails.map(criterionText).join('; ')],
  t.cause && ['Cause', t.cause],
  ['Found by', `${t.source}${t.impact ? `, impact "${t.impact}"` : ''}${t.severity ? `, priority ${t.severity}` : ''}`],
  ['Seen at', t.widths.join(', ')],
  t.detail && ['Details', t.detail],
].filter(Boolean);
