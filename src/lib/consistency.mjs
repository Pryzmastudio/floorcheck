// What repeats from page to page: 3.2.3, 3.2.4 and 3.2.6.
//
// One page cannot show whether navigation is consistent, so a few more pages of
// the same site are opened, taken from the links of its own navigation, and
// read: nothing on them is scanned. Everything here is a flag. Which blocks
// count as "the same navigation" is matched by the addresses they share, and a
// person has the last word on whether a difference matters.
//
// navigation-order-differs (flag, 3.2.3)
//   Two pages share a block of links, and the links they have in common come in
//   a different relative order.
//
// link-name-differs (flag, 3.2.4)
//   In such a block the same address carries a different name on another page.
//
// help-placement-differs (flag, 3.2.6)
//   A way to get help (contact page, phone, e-mail) sits in the header on one
//   page and in the footer on another, or the help links change their order.

import { injectChecks, toFindings, checkError } from './extra-checks.mjs';

const read = (page) => page.evaluate(() => window.__wcagProbes.repeated.read());

const pathOf = (address) => {
  try {
    const u = new URL(address);
    return (u.protocol === 'file:' ? u.pathname.split('/').pop() : u.pathname + u.search) || '/';
  } catch {
    return address;
  }
};

const unique = (list) => [...new Set(list)];
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

/** Pairs of blocks of the same kind that share at least three addresses, and at least half of the smaller one. */
function matchBlocks(base, other) {
  const pairs = [];
  const used = new Set();
  for (const block of base) {
    const mine = new Set(block.links.map((l) => l.href));
    let best = -1;
    let bestShared = 0;
    other.forEach((candidate, i) => {
      if (used.has(i) || candidate.kind !== block.kind) return;
      const shared = unique(candidate.links.map((l) => l.href)).filter((h) => mine.has(h)).length;
      if (shared > bestShared) { best = i; bestShared = shared; }
    });
    if (best < 0) continue;
    const theirs = new Set(other[best].links.map((l) => l.href));
    if (bestShared >= 3 && bestShared >= Math.min(mine.size, theirs.size) * 0.5) {
      used.add(best);
      pairs.push({ here: block, there: other[best], shared: new Set([...mine].filter((h) => theirs.has(h))) });
    }
  }
  return pairs;
}

const orderOf = (block, shared) => unique(block.links.map((l) => l.href).filter((h) => shared.has(h)));
const nameOf = (block, href) => block.links.find((l) => l.href === href)?.name ?? '';

function compare(base, other, notes) {
  const where = pathOf(other.here);
  const pairs = matchBlocks(base.blocks, other.blocks);
  const add = (map, block, note) => {
    const entry = map.get(block.selector) || { selector: block.selector, html: block.html, notes: [] };
    if (!entry.notes.includes(note) && entry.notes.length < 6) entry.notes.push(note);
    map.set(block.selector, entry);
  };

  for (const { here, there, shared } of pairs) {
    const a = orderOf(here, shared);
    const b = orderOf(there, shared);
    const at = a.findIndex((href, i) => href !== b[i]);
    if (at !== -1) {
      add(notes.order, here, `on ${where}, "${nameOf(there, b[at])}" comes where "${nameOf(here, a[at])}" stands here (link ${at + 1} of the ${a.length} both pages share)`);
    }
    for (const href of a) {
      const mine = nameOf(here, href);
      const theirs = nameOf(there, href);
      if (mine && theirs && !sameName(mine, theirs)) {
        add(notes.names, here, `"${mine}" here, "${theirs}" on ${where}, same address ${pathOf(href)}`);
      }
    }
  }

  // Help: every help link of the repeated blocks, with the kind of block that holds it.
  const helpOf = (page) => {
    const out = [];
    for (const block of page.blocks) {
      for (const link of block.links) {
        if (link.help && !out.some((h) => h.href === link.href)) out.push({ href: link.href, name: link.name, block });
      }
    }
    return out;
  };
  const mine = helpOf(base);
  const theirs = helpOf(other);
  const both = mine.filter((h) => theirs.some((t) => t.href === h.href));
  let moved = false;
  for (const h of both) {
    const t = theirs.find((x) => x.href === h.href);
    if (t.block.kind !== h.block.kind) {
      moved = true;
      add(notes.help, h.block, `"${h.name || pathOf(h.href)}" is in the ${h.block.kind} here and in the ${t.block.kind} on ${where}`);
    }
  }
  const orderHere = both.map((h) => h.href);
  const orderThere = theirs.filter((t) => orderHere.includes(t.href)).map((t) => t.href);
  const at = orderHere.findIndex((href, i) => href !== orderThere[i]);
  if (at !== -1 && !moved) {
    const first = both[at];
    add(notes.help, first.block, `the help links come in another order on ${where}: "${theirs.find((t) => t.href === orderThere[at]).name}" comes where "${first.name}" stands here`);
  }
  return pairs.length;
}

export async function runConsistency(context, page, { viewport, url, count, timeout }) {
  const ctx = { viewport, url };
  const started = Date.now();
  const stats = { pages: [], skipped: [], blocksMatched: 0 };
  try {
    await injectChecks(page);
    const base = await read(page);
    if (!base.blocks.length || !base.samples.length) {
      return { findings: [], stats: { ...stats, note: 'no navigation links to follow', ms: Date.now() - started } };
    }

    // Spread over the navigation: the first link and one from the middle, then onwards.
    const order = unique([0, Math.floor(base.samples.length / 2), 1, base.samples.length - 1].filter((i) => i < base.samples.length));
    const notes = { order: new Map(), names: new Map(), help: new Map() };
    for (const index of order) {
      if (stats.pages.length >= count) break;
      const target = base.samples[index];
      const other = await context.newPage();
      try {
        const resp = await other.goto(target, { waitUntil: 'load', timeout });
        const status = resp ? resp.status() : 200;
        const type = resp ? (resp.headers()['content-type'] || 'text/html') : 'text/html';
        if (status >= 400 || !/html/.test(type) || new URL(other.url()).host !== new URL(page.url()).host) {
          stats.skipped.push(pathOf(target));
          continue;
        }
        await other.waitForTimeout(500);
        await injectChecks(other);
        const data = await read(other);
        stats.blocksMatched += compare(base, data, notes);
        stats.pages.push(pathOf(data.here));
      } catch {
        stats.skipped.push(pathOf(target));
      } finally {
        await other.close().catch(() => {});
      }
    }

    const nodes = (map) => [...map.values()].map((e) => ({ selector: e.selector, html: e.html, note: e.notes.join('; ') }));
    const compared = `Compared with ${stats.pages.length} other page(s) of the site: ${stats.pages.join(', ')}.`;
    const checks = [];
    if (notes.order.size) {
      checks.push({
        id: 'navigation-order-differs',
        cls: 'flag',
        sc: '3.2.3',
        level: 'AA',
        wcagVersion: '2.0',
        impact: 'moderate',
        message: 'A block of navigation links comes in a different order on another page.',
        detail: 'Navigation that is repeated on several pages has to keep the same relative order each time, '
          + 'unless the user changes it (WCAG 3.2.3 Consistent Navigation). Blocks were matched by the addresses '
          + `they share; links that exist on one page only do not count. ${compared} `
          + 'Open both pages and look at the block.',
        nodes: nodes(notes.order),
      });
    }
    if (notes.names.size) {
      checks.push({
        id: 'link-name-differs',
        cls: 'flag',
        sc: '3.2.4',
        level: 'AA',
        wcagVersion: '2.0',
        impact: 'moderate',
        message: 'The same link carries a different name on another page.',
        detail: 'Components with the same function have to be identified the same way across a set of pages '
          + '(WCAG 3.2.4 Consistent Identification). In a block that both pages repeat, the links below lead to '
          + `the same address under different names. ${compared} `
          + 'A name that only adds which page is current is fine.',
        nodes: nodes(notes.names),
      });
    }
    if (notes.help.size) {
      checks.push({
        id: 'help-placement-differs',
        cls: 'flag',
        sc: '3.2.6',
        level: 'A',
        wcagVersion: '2.2',
        impact: 'moderate',
        message: 'A way to get help sits in a different place on another page.',
        detail: 'Contact details and other help offered on several pages have to come in the same order relative '
          + `to the rest of the page (WCAG 3.2.6 Consistent Help). ${compared} `
          + 'Taken as help here: links to a phone number or an e-mail address, and links whose name or address '
          + 'says contact, help, support or FAQ.',
        nodes: nodes(notes.help),
      });
    }
    return { findings: toFindings(checks, ctx), stats: { ...stats, ms: Date.now() - started } };
  } catch (err) {
    const first = String(err.message).split('\n')[0];
    return { findings: [checkError(`consistency: ${first}`, ctx)], stats: { ...stats, error: first, ms: Date.now() - started } };
  }
}
