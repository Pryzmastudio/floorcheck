// report.html: the same report as findings.md, for reading, with the pictures in place.
//
// One file that opens from disk: no script, no font and no address outside the
// output folder. The pictures stay next to it in shots/, so the folder is
// sent as a whole. It is a page about accessibility, so it has to pass the scan
// it reports; the self-test holds it to that.

import { open } from 'node:fs/promises';
import path from 'node:path';

import { plural, printable, writeWhole } from './record.mjs';
import { STATUS, criteriaIntro } from './criteria-table.mjs';
import { TEXT, factsOf, heldText, notScannedText } from './report.mjs';

const esc = (v) => printable(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Sentences of our own, where `code` and **strong** are markup. Never for text that comes from a page. */
const rich = (v) => esc(v).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
/** The same without what is only for the person who runs the scanner. */
export const forOwner = (v) => rich(v.replace(/ \(`[^)]*\)/g, ''));
const isLink = (v) => /^https?:\/\/\S+$/i.test(v);
const link = (href, text) => (isLink(href) ? `<a href="${esc(href)}">${esc(text)}</a>` : esc(text));

const CSS = `
:root { color-scheme: light dark; --paper: #fcfcfa; --ink: #1c1e21; --quiet: #484d52; --rule: #d5d7d3; --tint: #f1f2ee;
  --bad: #a80f45; --ask: #7d4b00; --link: #0b51a1; }
@media (prefers-color-scheme: dark) { :root { --paper: #17191c; --ink: #e9eae7; --quiet: #b7bcc1; --rule: #3a3e43; --tint: #212428;
  --bad: #ff8fb0; --ask: #f0b45c; --link: #90bdf6; } }
* { box-sizing: border-box; }
body { margin: 0 auto; padding: 2.5rem 1.25rem 5rem; max-width: 50rem; background: var(--paper); color: var(--ink);
  font: 1.0625rem/1.65 system-ui, -apple-system, "Segoe UI", Verdana, sans-serif; }
h1 { font-size: 2rem; line-height: 1.2; margin: 0 0 1.25rem; overflow-wrap: anywhere; }
h2 { font-size: 1.5rem; line-height: 1.3; margin: 4.5rem 0 .75rem; }
h3 { font-size: 1.25rem; line-height: 1.4; margin: 0 0 .5rem; overflow-wrap: anywhere; }
p { margin: .6rem 0; }
a { color: var(--link); text-underline-offset: .15em; }
a:focus-visible, summary:focus-visible, pre:focus-visible { outline: 3px solid var(--link); outline-offset: 3px; }
code { font: .9em/1.5 ui-monospace, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
pre { background: var(--tint); padding: 1rem; overflow-x: auto; }
.quiet { color: var(--quiet); }
.bad { color: var(--bad); } .ask { color: var(--ask); }
.short { margin: 1rem 0 0; padding: 0 0 0 1.75rem; } .short li { padding: .35rem 0 .35rem .35rem; }
.entry { border-top: 1px solid var(--rule); padding: 2rem 0 1.5rem; }
figure { margin: 1.25rem 0; } figcaption { color: var(--quiet); margin-top: .35rem; overflow-wrap: anywhere; }
img { display: block; max-width: 100%; height: auto; border: 1px solid var(--rule); background: #fff; }
dl { display: grid; grid-template-columns: minmax(7rem, max-content) 1fr; gap: .35rem 1.25rem; margin: 1rem 0; }
dt { color: var(--quiet); } dd, li { overflow-wrap: anywhere; } dd { margin: 0; }
.elements { list-style: none; margin: 1rem 0 0; padding: 0; }
.elements li { padding: .75rem 1rem; margin: 0 0 .6rem; background: var(--tint); }
.elements p { margin: .3rem 0 0; }
summary { cursor: pointer; padding: .4rem 0; } summary h2 { display: inline; }
.more { margin: 4rem 0 0; } .more + .more { margin-top: 1.5rem; }
table { border-collapse: collapse; margin: 1rem 0; } th, td { text-align: left; vertical-align: top; padding: .6rem 1rem .6rem 0; border-top: 1px solid var(--rule); overflow-wrap: anywhere; }
tbody th { font-weight: 600; min-width: 9rem; } td + td { min-width: 12rem; }
@media (max-width: 34rem) { thead { position: absolute; clip-path: inset(50%); } tbody tr { display: block; border-top: 1px solid var(--rule); padding: .8rem 0; } tbody th, td { display: block; border: 0; padding: .1rem 0; }
  dl { grid-template-columns: 1fr; gap: 0; } dd { margin-bottom: .6rem; } }
@media print { body { max-width: none; font-size: 10pt; } .entry { break-inside: avoid; } details::details-content { content-visibility: visible; } }
`;

const dl = (rows) => `<dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${isLink(v) ? link(v, v) : esc(v)}</dd>`).join('')}</dl>`;
const folded = (title, body) => `<details class="more"><summary><h2>${esc(title)}</h2></summary>\n${body}</details>`;

/** Width and height as the file has them, so that the text does not jump while pictures load. */
async function sizeOf(file) {
  const handle = await open(file);
  try {
    const { buffer } = await handle.read(Buffer.alloc(24), 0, 24, 0);
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  } finally {
    await handle.close();
  }
}

async function pictureHtml({ file, name, text }, outDir) {
  const { width, height } = await sizeOf(path.join(outDir, file));
  const src = esc(file.split('/').map(encodeURIComponent).join('/'));
  const what = name ? `"${name}"` : 'the place';
  return `<figure><img src="${src}" width="${width}" height="${height}" alt="Part of the page with ${esc(what)} outlined">`
    + `<figcaption>${[name && `"${esc(name)}"`, text && esc(text)].filter(Boolean).join(': ')}</figcaption></figure>`;
}

function elementHtml(e, widths) {
  const lines = [`<code>${esc(e.selector ?? '(no selector)')}</code>`];
  if (e.name) lines.push(`<p>"${esc(e.name)}"</p>`);
  if (e.source) lines.push(`<p>In the source: <code>${esc(e.source)}</code></p>`);
  if (e.html) lines.push(`<p class="quiet"><code>${esc(e.html)}</code></p>`);
  if (e.text) lines.push(`<p>${esc(e.text)}</p>`);
  const at = [...e.pages.filter(Boolean), ...(e.widths.length < widths.length ? e.widths : [])];
  if (at.length) lines.push(`<p class="quiet">${esc(at.join(', '))}</p>`);
  return `<li>${lines.join('\n')}</li>`;
}
const elementsHtml = (elements, widths = []) => (elements.length ? `<ul class="elements">${elements.map((e) => elementHtml(e, widths)).join('\n')}</ul>` : '');

/* ---------- things to fix, and things to look at ---------- */

async function thingHtml(t, id, i, outDir) {
  const pictures = await Promise.all(t.pictures.map((p) => pictureHtml(p, outDir)));
  return [
    `<section class="entry" id="${id}-${i + 1}">`,
    `<h3>${i + 1}. ${esc(t.what)}</h3>`,
    t.who ? `<p>${esc(t.who)}</p>` : '',
    t.fix ? `<p><strong>What to do:</strong> ${esc(t.fix)}</p>` : '',
    t.failsWhen ? `<p><strong>How to decide:</strong> ${esc(t.failsWhen)}</p>` : '',
    `<p class="quiet">${esc(t.where)}.${t.scope ? ` ${esc(t.scope)}` : ''}</p>`,
    ...pictures,
    `<details><summary>For the developer: ${plural(t.elements.length, 'element')}</summary>`,
    dl(factsOf(t)),
    t.helpUrl ? `<p>${link(t.helpUrl, `More about ${t.id}`)}</p>` : '',
    elementsHtml(t.elements, t.widths),
    '</details></section>',
  ].filter(Boolean).join('\n');
}

async function thingsHtml(title, note, things, { id, tone, outDir }) {
  const head = `<h2${things.length ? ` class="${tone}"` : ''}>${esc(title)}${things.length ? `: ${things.length}` : ''}</h2>`;
  if (!things.length) return `${head}\n<p>None found.</p>`;
  return [
    head,
    `<p>${forOwner(note)}</p>`,
    `<ol class="short">${things.map((t, i) => `<li><a href="#${id}-${i + 1}">${esc(t.what)}</a><br><span class="quiet">${esc(t.where)}</span></li>`).join('\n')}</ol>`,
    ...await Promise.all(things.map((t, i) => thingHtml(t, id, i, outDir))),
  ].filter(Boolean).join('\n');
}

/* ---------- the rest, folded away ---------- */

function rulesHtml(title, note, rules, extra = '') {
  if (!rules.length) return '';
  return folded(title, [`<p>${forOwner(note)}</p>`, extra, ...rules.map((r) => [
    '<div class="entry">',
    `<h3>${esc(r.message)}</h3>`,
    `<p class="quiet"><code>${esc(r.id)}</code> · ${plural(r.count, 'element')}</p>`,
    r.helpUrl ? `<p>${link(r.helpUrl, `More about ${r.id}`)}</p>` : '',
    elementsHtml(r.elements),
    '</div>',
  ].filter(Boolean).join('\n'))].join('\n'));
}

const criteriaHtml = (rows) => `<p>${esc(criteriaIntro(rows))}</p>
<table class="criteria"><thead><tr><th scope="col">Criterion</th><th scope="col">Result</th><th scope="col">What the scan saw, and what is left for a person</th></tr></thead><tbody>
${rows.map((r) => `<tr><th scope="row">${r.sc} ${esc(r.name)} (${r.level})</th><td${{ violations: ' class="bad"', review: ' class="ask"' }[r.status] || ''}>${esc(STATUS[r.status])}</td>`
    + `<td>${rich(r.text)}${r.left ? `<br><span class="quiet">Left: ${rich(r.left)}</span>` : ''}</td></tr>`).join('\n')}
</tbody></table>`;

function pageHtml(p) {
  return [
    `<div class="entry"><h3>${link(p.address, p.address)}</h3>`,
    dl([...p.facts, ['Violations', p.violations], ['To look at', p.review]]),
    p.reach.length ? `<ul>${p.reach.map((l) => `<li>${esc(l.viewport)}: ${esc(l.text)}</li>`).join('')}</ul>` : '',
    '</div>',
  ].join('\n');
}

export async function emitHtml(outDir, model) {
  const manyPages = model.pages.length > 1;
  const doubts = model.pages.flatMap((p) => p.doubts.map((d) => `${manyPages ? `${p.address} ` : ''}${d}`));
  const body = [
    `<h1>${esc(model.title)}</h1>`,
    ...model.lead.map((l) => `<p>${forOwner(l)}</p>`),
    ...model.notScanned.map((n) => `<p><strong class="bad">Not scanned:</strong> ${esc(n.address)}: ${esc(notScannedText(n))}</p>`),
    doubts.length ? `<p class="ask">${forOwner(TEXT.doubt)}</p><ul>${doubts.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : '',
    `<p class="quiet">${forOwner(TEXT.method)}</p>`,
    ...(model.pages.length ? [
      await thingsHtml('To fix', TEXT.fix, model.fix, { id: 'fix', tone: 'bad', outDir }),
      await thingsHtml('To look at by hand', TEXT.look, model.look, { id: 'look', tone: 'ask', outDir }),
    ] : []),
    '<h2>Next step</h2>',
    `<p>${forOwner(TEXT.next)}</p>`,
    rulesHtml('Context', TEXT.context, model.context),
    rulesHtml('Measured again and passed', TEXT.cleared, model.cleared),
    model.adviceHeld ? `<p>${forOwner(heldText(model.adviceHeld))}</p>` : rulesHtml('Advice', TEXT.advice, model.advice),
    ...model.lint.map((l) => rulesHtml('In the source', TEXT.lint, l.rules, l.config ? `<pre tabindex="0"><code>${esc(l.config)}</code></pre>` : '')),
    model.criteria ? folded('All 55 criteria, one by one', criteriaHtml(model.criteria)) : '',
    model.pages.length ? folded('What was looked at', [`<p>${forOwner(TEXT.reach)}</p>`, ...model.pages.map(pageHtml)].join('\n')) : '',
    folded('How this was run', dl(model.manifest)),
  ];
  await writeWhole(outDir, 'report.html', `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(model.title)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
${body.filter(Boolean).join('\n')}
</main>
</body>
</html>
`);
}
