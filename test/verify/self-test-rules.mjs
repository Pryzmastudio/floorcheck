// The part of the self-test that needs no browser: rules that are plain functions,
// each asked about cases with a known answer. A page made to fail shows that a check
// works; these show where its limits are, above all what it must leave alone.

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ASKED_RULES, CONFORMANCE_TAGS, REPLACED_RULES, brokenOff, normalizeAxe, parseTags } from '../../src/lib/axe.mjs';
import { thingsIn } from '../../src/lib/causes.mjs';
import { contrastRatio, decide, readPixels, requiredRatio, sameIn, styleContrast, textPainter, verifyContrastFindings } from '../../src/lib/contrast-verify.mjs';
import { firstOf, runExtraChecks, toFindings } from '../../src/lib/extra-checks.mjs';
import {
  AROUND_A_BLOCK, NOT_SEEN, WITHOUT_A_BOX, differBesides, differIn, differOutside, judgeMark, lookTheSame, measureMark, outlineRatio, placesThatDiffer, plainlyDiffer, squaresOf, standsOut,
} from '../../src/lib/focus-mark.mjs';
import { encodePng } from '../../src/lib/png.mjs';
import { MOST_TARGETS } from '../../src/lib/handlers.mjs';
import { settleHeldBack } from '../../src/lib/held-back.mjs';
import { waysIn } from '../../src/lib/hover-keys.mjs';
import { runKeyboardChecks } from '../../src/lib/keyboard-checks.mjs';
import { labelIsSaid } from '../../src/lib/label-in-name.mjs';
import { indistinct, unexplained } from '../../src/lib/link-text.mjs';
import { motionOf } from '../../src/lib/moving-pictures.mjs';
import { characterKeys, shortcutChecks } from '../../src/lib/page-facts.mjs';
import { drawnHeight, judge } from '../../src/lib/picture-text.mjs';
import { fixedAddress, verdictOf } from '../../src/lib/pointer-handlers.mjs';
import { runProbes } from '../../src/lib/probes.mjs';
import { bucketOf, mergeWidths, onOneLine, printable, recordProblems, toRecord } from '../../src/lib/record.mjs';
import { notRun, reachModel, reportModel } from '../../src/lib/report.mjs';
import { forOwner } from '../../src/lib/report-html.mjs';
import { asCode, asText } from '../../src/lib/report-md.mjs';
import { mapFindingsToSource, readLint } from '../../src/lib/source-map.mjs';
import { checkTable } from './self-test-table.mjs';
import { scrollThrough } from '../../src/lib/settle.mjs';
import { inState, mayFail } from '../../src/lib/state-contrast.mjs';
import { plainWords, spelledOut } from '../../src/lib/words.mjs';
import { exitCode, summarize } from '../../src/report.mjs';

/* ---------- documents and words ---------- */

/** docs/checks.md explains every check of floorcheck's own, and none that is gone. What gives advice only is known from the fixtures alone, so the second question needs all of them. */
async function checkDescribed(is, { axe, results, whole }) {
  const text = await readFile(new URL('../../docs/checks.md', import.meta.url), 'utf8');
  const namesIn = (part) => part.match(/[a-z]+(?:-[a-z]+)+/g) ?? [];
  const rules = axe.getRules().map((r) => r.ruleId);
  const own = [...spelledOut.verdicts, ...spelledOut.questions, ...results.flatMap((r) => r.findings ?? []).map((f) => f.id)].filter((id) => !rules.includes(id));
  const named = namesIn(text);
  const inTables = [...text.matchAll(/^\| (`[^|]+`) \|/gm)].flatMap(([, cell]) => namesIn(cell));
  is('checks docs/checks.md does not explain', [...new Set(own)].filter((id) => !named.includes(id)), []);
  if (!whole) return;
  is('checks docs/checks.md explains and floorcheck does not have', inTables.filter((id) => !own.includes(id) && !rules.includes(id)), []);
  // One that fires nowhere could break without anyone noticing. Some take more than a page can bring about: they are asked under "silence".
  const raised = new Set([...results.flatMap((r) => r.findings ?? []).map((f) => f.id), 'tab-stop-hidden-not-looked-at']);
  is('checks no fixture makes fire', [...new Set([...own, ...inTables])].filter((id) => !rules.includes(id) && !raised.has(id)), []);
}

/** Rules that can speak and have no plain words: all of axe's that can end in a violation, and whatever the fixtures raised. */
function checkWords(is, { axe, results }) {
  const verdicts = axe.getRules(CONFORMANCE_TAGS)
    .filter((r) => !r.tags.some((t) => t === 'experimental' || t === 'deprecated') && !REPLACED_RULES.includes(r.ruleId) && !ASKED_RULES.includes(r.ruleId))
    .map((r) => r.ruleId);
  const raised = results.flatMap((r) => r.findings ?? []);
  const inBucket = (bucket) => raised.filter((f) => bucketOf(f) === bucket).map((f) => f.id);
  const without = (ids, known) => [...new Set(ids)].filter((id) => !known.includes(id));
  is('violations without plain words', without([...verdicts, ...inBucket('conformance')], spelledOut.verdicts), []);
  is('items for review without a question', without(inBucket('review'), spelledOut.questions), []);
  is('violations that do not say what, who and what to do', spelledOut.verdicts.filter((id) => {
    const { what, who, fix } = plainWords({ id, message: '' }, true);
    return !(what && who && fix);
  }), []);
  const advice = (cause) => plainWords({ id: 'focus-indicator-missing', message: '', cause }, true).fix.split('.')[0];
  is('what to do where the outline was taken away, and where it is not drawn', [advice(null), advice(AROUND_A_BLOCK), advice(WITHOUT_A_BOX), advice(NOT_SEEN)].map((said) => said.split(':')[0]),
    ['Bring the outline back in the style sheet', 'Give the link display', 'Draw the outline on what the link holds', 'Change the colour of the outline, or give it room']);
  is('findings without a sentence of their own', [...new Set(raised.filter((f) => !f.message).map((f) => f.id))], []);
}

/* ---------- links ---------- */

const LINK = { name: 'Learn more', described: false, own: false, shown: true, around: '', menu: 0, heading: 'News', between: 3 };
// What a link is called and what stands around it, and whether a person has to look at it.
const LINKS = [
  ['a card whose title is no heading', {}, true],
  ['no heading at all', { heading: null, between: 0 }, true],
  ['a heading of its own', { between: 0 }, false],
  ['"View all" under a section', { name: 'View all' }, false],
  ['"View all" without a heading', { name: 'View all', heading: null }, true],
  ['arrows and capitals', { name: '\u2192 LEARN MORE \u00bb' }, true],
  ['words in the same paragraph', { around: 'The new calendar is Learn more for everyone' }, false],
  ['nothing but the link in its paragraph', { around: 'Learn more' }, true],
  ['an entry of a menu', { name: 'Details', menu: 12 }, false],
  ['described by something', { described: true }, false],
  ['one that stays on this page', { own: true }, false],
  ['one nobody sees', { shown: false }, false],
  ['a name that says something', { name: 'Learn more about parking' }, false],
  ['a short name that says something', { name: 'Parking' }, false],
  ['a name that begins like one', { name: 'Hereford' }, false],
  ['a language without a list', { name: 'here' }, true, 'nl'],
  ['a notice beside a name in the same item', { name: 'Opens in a new tab', around: 'Facebook Opens in a new tab' }, false],
  ['a notice in a menu of pictures', { name: 'Opens in a new tab', menu: 9 }, true],
  ['a notice nobody sees', { name: 'Opens in a new tab', shown: false }, false],
  ...[
    ['pl', 'Czytaj więcej'], ['pl', 'tutaj'], ['pl', 'Szczegóły'], ['pl-PL', 'Zobacz więcej'], ['es', 'Leer más'], ['es', 'aquí'],
    ['fr', 'En savoir plus'], ['fr', 'Cliquez ici'], ['uk', 'Детальніше'], ['uk', 'тут'], ['ru', 'Подробнее'], ['ru', 'Читать далее'],
    ['pl', 'Link otworzy się w nowym oknie'], ['pl', 'Otwiera się w nowej karcie'], ['es', 'Se abre en una ventana nueva'], ['es', 'Enlace externo'],
    ['fr', "S'ouvre dans une nouvelle fenêtre"], ['uk', 'Відкриється у новій вкладці'], ['ru', 'Откроется в новом окне'], ['ru', 'Внешняя ссылка'],
    ['en', 'Link will open in a new window/tab'], ['en', '(opens in new window)'], ['en', 'External link'], ['en', 'New window'],
  ].map(([lang, name]) => [`"${name}"`, { name }, true, lang]),
  ...[
    ['pl', 'Tutaj zaparkujesz'], ['es', 'Más información sobre el curso'], ['fr', 'Lire le rapport 2026'], ['uk', 'Тутешні новини'], ['ru', 'Подробнее о ценах'],
    ['en', 'Facebook, opens in a new window'], ['en', 'New window displays in the art gallery'], ['en', 'New site for the library'], ['en', 'External audit'],
    ['en', 'Tab'], ['en', 'Open data'], ['en', 'Windows and doors'],
  ].map(([lang, name]) => [`"${name}"`, { name }, false, lang]),
];
// Links named by the notice alone, and how many of them nothing tells apart.
const NOTICES = [
  ['three logos', [{ to: 'a' }, { to: 'b' }, { to: 'c' }], 3],
  ['one alone', [{ to: 'a' }], 0],
  ['two to the same page', [{ to: 'a' }, { to: 'a' }], 0],
  ['two pages, one of them twice', [{ to: 'a' }, { to: 'a' }, { to: 'b' }], 3],
  ['under different headings', [{ to: 'a', under: 1 }, { to: 'b', under: 2 }], 0],
  ['a caption beside each', [{ to: 'a', beside: 'Riverton Bank' }, { to: 'b', beside: 'Riverton Bakery' }], 0],
  ['one of them hidden', [{ to: 'a', shown: false }, { to: 'b' }], 0],
  ['one of them with a name', [{ to: 'a', name: 'Riverton Library' }, { to: 'b' }], 0],
  ['two that say "Learn more"', [{ to: 'a', name: 'Learn more', between: 3 }, { to: 'b', name: 'Learn more', between: 3 }], 0],
];

function checkLinks(is) {
  for (const [what, link, want, lang = 'en'] of LINKS) is(what, unexplained([{ ...LINK, ...link }], lang).length === 1, want);
  for (const [what, links, want] of NOTICES) {
    const notice = { ...LINK, name: 'Link will open in a new window/tab', between: 0, under: 3, beside: '' };
    is(what, indistinct(unexplained(links.map((l) => ({ ...notice, ...l })), 'en')).length, want);
  }
  // Said on the control, said in its name, and whether the one is in the other.
  for (const [lines, name, want] of [
    [['Search'], 'Search the site', true], [['Ask'], 'Send a question', false], [['Snow removal', 'When the plough comes'], 'Snow removal', true],
    [['Read more about parking'], 'Read more', true], [['Café'], 'cafe menu', true], [['Art'], 'Start', false], [[''], 'Menu', true],
  ]) is(`"${lines.join(' / ')}" named "${name}"`, labelIsSaid(lines, name), want);
}

/* ---------- what scripts listen for ---------- */

const handler = (sel, src, more = {}) => ({ type: 'click', via: 'listener', src, el: { sel }, targets: null, ...more });
const EVENTS_OF_A_FRAMEWORK = ['click', 'mousedown', 'mouseup', 'keydown', 'keyup', 'input', 'change', 'focus', 'blur', 'touchstart', 'touchend', 'submit'];
// The element and those around it, the handlers of the page, and what they say about an element that looks clickable.
const CLICKABLE = [
  ['its own handler', ['div.a'], [handler('div.a', '() => open()')], 'proven'],
  ['a handler on the box around it', ['img', 'div.a'], [handler('div.a', '() => open()')], 'proven'],
  ['a handler elsewhere', ['div.b'], [handler('div.a', '() => open()')], 'none'],
  ['no handler', ['div.b'], [], 'none'],
  ['an empty function', ['div.a'], [handler('div.a', '() => {}')], 'none'],
  ['a handler for hovering', ['div.a'], [handler('div.a', '() => glow()', { type: 'mouseover' })], 'none'],
  ['the class moved on, the place is the same', [{ sel: 'span.dot', at: '0/1/3' }], [handler('span.dot.active', '() => go(1)', { el: { sel: 'span.dot.active', at: '0/1/3' } })], 'proven'],
  ['the same path in an embedded page', [{ sel: 'div.a', at: '0/1/3' }], [handler('div.a', '() => go(1)', { el: { sel: 'div.a', at: '0/1/3', framed: true } })], 'none'],
  ['jQuery, handed down', ['div.a'], [handler('body', 'function(){ go() }', { via: 'jquery-delegated', targets: [{ sel: 'div.a' }] })], 'proven'],
  ['handed down to others', ['div.a'], [handler('body', 'function(){ go() }', { targets: [{ sel: 'div.c' }] })], 'none'],
  ['goes where a link goes', ['div.a'], [handler('div.a', "function onclick(event) { location.href='/news' }")], 'linked'],
  ['goes where a link with a fragment goes', ['div.a'], [handler('div.a', "() => { location.href = '/x' }")], 'linked'],
  ['goes where no link goes', ['div.a'], [handler('div.a', "function onclick(event) { location.href='/secret' }")], 'proven'],
  ['goes there and does more', ['div.a'], [handler('div.a', "() => { save(); location.href = '/news' }")], 'proven'],
  ['two handlers, one does more', ['div.a'], [handler('div.a', "() => { location.href = '/news' }"), handler('div.a', '() => save()')], 'proven'],
  ['the root of a framework', ['div#root'], EVENTS_OF_A_FRAMEWORK.map((type) => handler('div#root', 'function bound() {}  dispatch()', { type, root: true })), 'none'],
];
// The item whose panel the pointer opens, a key handler, and whether it opens the panel for the keyboard as well.
const onKey = (sel, src, more) => handler(sel, src, { type: 'keydown', ...more });
const PANELS = [
  ['the arrow down', onKey('a.item', 'e => { if (e.key === "ArrowDown") open() }'), 'opens'],
  ['Enter by its number, on the box around it', onKey('li', 'function(e){13===e.which&&t()}'), 'opens'],
  ['one of three numbers', onKey('a.item', 'function(e){ if ($.inArray(e.which, [13, 32, 40]) > -1) open() }'), 'opens'],
  ['a case', onKey('a.item', 'function(e){switch(e.keyCode){case 27:c();break;case 40:o()}}'), 'opens'],
  ['a name for the number', onKey('a.item', 'function(e){ if (e.keyCode === $.ui.keyCode.DOWN) o() }'), 'opens'],
  ['the space bar', onKey('a.item', "e => { if (e.key === ' ') toggle() }"), 'opens'],
  ['handed down to it', onKey('nav', 'e => { if (e.key === "ArrowDown") open() }', { targets: [{ sel: 'a.item' }] }), 'opens'],
  ['handed down to more than are listed', onKey('li', 'e => { if (e.key === "ArrowDown") open() }', { targets: Array(MOST_TARGETS).fill({ sel: 'a.other' }) }), 'opens'],
  ['handed down to others', onKey('li', 'e => { if (e.key === "ArrowDown") open() }', { targets: [{ sel: 'a.other' }] }), 'silent'],
  ['keys that the options of a script name', onKey('a.item', 'function(e){var a=e.which;-1==r.inArray(a,l.open)||(e.preventDefault(),n.siblings(".menu").slideDown())}'), 'opens'],
  ['keys that unfold it by its state', onKey('li', 'e=>{isOpener(e)&&b.setAttribute("aria-expanded","true")}'), 'opens'],
  ['a key that folds it', onKey('li', 'e=>{isCloser(e)&&b.setAttribute("aria-expanded","false")}'), 'listens'],
  ['Escape alone', onKey('a.item', 'e => { if (e.key === "Escape") close() }'), 'listens'],
  ['a space in a class name', onKey('a.item', 'function(e){ this.className += " " + "on"; if (e.which == 27) close() }'), 'listens'],
  ['another item', onKey('a.other', 'e => { if (e.key === "ArrowDown") open() }'), 'silent'],
  ['the whole page', onKey(undefined, 'e => { if (e.key === "Enter") track() }', { el: { tag: '#document' } }), 'silent'],
  ['the root of a framework', onKey('li', 'e => { if (e.key === "Enter") go() }', { root: true }), 'silent'],
  ['a click', handler('a.item', 'e => { if (e.key === "Enter") go() }'), 'silent'],
];
// The code of a key handler, and the single characters it waits for.
const KEYS = [
  ['function(e){ if (e.key === "/") search.focus(); }', ['/']],
  ['function (event){ if (event.key === "`") { count++; } }', ['`']],
  ['t=>{"KeyO"===t.code&&t.shiftKey&&!t.ctrlKey&&!t.altKey&&!t.metaKey&&open()}', ['KeyO']],
  ['function(e){if(e.keyCode==83){s()}}', ['S']],
  ['function(e){75===e.which&&k()}', ['K']],
  ['function(e){192===e.keyCode&&a()}', ['`']],
  ['function(e){switch(e.key){case "j":next();break;case "k":prev();break;case "Escape":close()}}', ['j', 'k']],
  ['e=>{switch(e.keyCode){case 27:c();break;case 191:s()}}', ['/']],
  ['e=>{if(e.key.toLowerCase()==="m")mute()}', ['m']],
  ["e=>{ if (e.key === '?') help(); }", ['?']],
  ['e=>{if(!e.ctrlKey&&!e.metaKey&&e.key==="s")save()}', ['s']],
  ['e=>{if(e.ctrlKey===false&&e.key==="g")go()}', ['g']],
  // with another key, a key that is no character, or something that only looks like a key
  ['e=>{(e.ctrlKey||e.metaKey)&&"k"===e.key&&open()}', []],
  ['e=>{if(e.altKey&&e.key==="1")go()}', []],
  ['e=>{if(e.getModifierState("Control")&&e.key==="b")b()}', []],
  ['e=>{if(e.key==="Escape"||e.key==="Enter"||e.key==="ArrowDown")x()}', []],
  ['function(e){if(e.keyCode===27||e.which===13||e.keyCode===9)x()}', []],
  ['e=>{if(e.key===" "||e.code==="Space"||e.keyCode===32)x()}', []],
  ['e=>{switch(e.which){case 33:case 34:case 35:case 36:case 37:case 38:case 39:case 40:m()}}', []],
  ['e=>{if(e.data.key==="ready")x()}', []],
  ['function(e){if(e.which===45)x()}', [], 'keypress'],
];

function checkHandlers(is) {
  const links = ['https://a.example/news/', 'https://a.example/x#top'];
  for (const [what, chain, handlers, want] of CLICKABLE) {
    is(what, verdictOf(chain.map((c) => (typeof c === 'string' ? { sel: c } : c)), handlers, links, 'https://a.example/').verdict, want);
  }
  for (const [what, listener, want] of PANELS) is(`a panel and ${what}`, waysIn([{ sel: 'a.item' }, { sel: 'li' }], [listener]), want);
  for (const [src, want, type] of KEYS) is(`keys in ${src}`, characterKeys(src, type), want);
  for (const [src, want] of [
    ["function onclick(event) { location.href='/resources/' }", '/resources/'],
    ['function(){window.open("/a.pdf","_blank")}', '/a.pdf'],
    ['function(){location.href = this.dataset.url}', null],
  ]) is(`address in ${src}`, fixedAddress(src), want);
  // Only a handler of the whole page is a shortcut: a letter typed into one field is what the field is for.
  const waits = (tag, more) => shortcutChecks([{ type: 'keydown', el: { tag }, src: 'e => { if (e.key === "n") next(); }', ...more }]).length;
  is('a letter on the document', waits('#document'), 1);
  is('a letter on one field', waits('input'), 0);
  is('a letter handed down to one kind of element', waits('#document', { selector: '.grid' }), 0);
  is('the root of a framework', waits('#document', { root: true }), 0);
}

/* ---------- pictures ---------- */

const chunk = (id, data) => Buffer.concat([Buffer.from([0, 0, 0, data.length]), Buffer.from(id, 'latin1'), data, Buffer.alloc(4)]);
const u16 = (n, big) => { const b = Buffer.alloc(2); if (big) b.writeUInt16BE(n); else b.writeUInt16LE(n); return b; };
const times = (n, make) => Buffer.concat(Array.from({ length: n }, make));
/** Files with nothing in them but what tells that they move: frames, hundredths of a second each, further rounds. */
const gifOf = (frames, delay, again) => Buffer.concat([
  Buffer.from('GIF89a', 'latin1'), Buffer.from([1, 0, 1, 0, 0, 0, 0]),
  ...(again === null ? [] : [Buffer.from([0x21, 0xff, 11]), Buffer.from('NETSCAPE2.0', 'latin1'), Buffer.from([3, 1]), u16(again), Buffer.from([0])]),
  times(frames, () => Buffer.concat([Buffer.from([0x21, 0xf9, 4, 0]), u16(delay), Buffer.from([0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 1, 0, 0])])),
  Buffer.from([0x3b]),
]);
const pngOf = (frames, delay, rounds) => Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Buffer.alloc(13)),
  ...(frames ? [chunk('acTL', Buffer.from([0, 0, 0, frames, 0, 0, 0, rounds]))] : []),
  times(frames, () => chunk('fcTL', Buffer.concat([Buffer.alloc(20), u16(delay, true), u16(100, true), Buffer.alloc(2)]))),
  chunk('IEND', Buffer.alloc(0)),
]);

const words = (text, known = true) => ({ text, height: 0.1, words: text.split(' ').map((w) => [w, known]) });
const NOTICE = 'Library closed Friday after eleven morning';

function checkPictures(is) {
  const said = (text, about) => judge([words(text)], { decorative: true, alt: '', pageText: '', height: 300, ...about }).kind;
  is('words in a decoration that stand nowhere else', said(NOTICE), 'decorative');
  is('the same words on the page', said(NOTICE, { pageText: `The ${NOTICE}.` }), null);
  is('one letter misread', said('Library clossed Friday', { pageText: 'library closed friday' }), null);
  is('letters too small to read', said(NOTICE, { height: 80 }), null);
  is('two words', said('Library closed'), null);
  is('what the recogniser made up', judge([words('xzqv wrtk plmn', false)], { decorative: true, alt: '', pageText: '', height: 300 }).kind, null);
  is('a description that leaves out six words', said(NOTICE, { decorative: false, alt: 'A poster' }), 'described');
  is('a description that says them', said(NOTICE, { decorative: false, alt: NOTICE }), null);
  for (const [fit, want] of [['cover', 500], ['contain', 250], ['fill', 500], ['none', 500]]) {
    is(`height of a 1000 x 500 picture in a box of 500 x 500, ${fit}`, drawnHeight([1000, 500], [500, 500], fit), want);
  }
  is('height of a small picture that is not enlarged', drawnHeight([100, 80], [500, 500], 'scale-down'), 80);

  is('a GIF for ever', motionOf(gifOf(3, 20, 0)), { frames: 3, ms: 600, rounds: 0 });
  is('a GIF that runs once', motionOf(gifOf(2, 50, null)), { frames: 2, ms: 1000, rounds: 1 });
  is('a GIF of one frame', motionOf(gifOf(1, 0, null)), null);
  is('a PNG that moves', motionOf(pngOf(2, 50, 0)), { frames: 2, ms: 1000, rounds: 0 });
  is('a PNG that stands still', motionOf(pngOf(0, 0, 0)), null);
  is('an SVG that moves', motionOf(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"><animate attributeName="r" dur="1s"/></circle></svg>'))?.frames, null);
  is('an SVG that stands still', motionOf(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>'), 'image/svg+xml'), null);
}

/* ---------- numbers ---------- */

function checkContrast(is) {
  const grey = (v) => [v, v, v];
  const ratio = (a, b) => Math.round(contrastRatio(a, b) * 100) / 100;
  is('black on white', ratio(grey(0), grey(255)), 21);
  is('#777 on white', ratio(grey(0x77), grey(255)), 4.48);
  is('#767676 on white, either way round', [ratio(grey(0x76), grey(255)), ratio(grey(255), grey(0x76))], [4.54, 4.54]);
  // 18 point, or 14 point and bold, is large.
  for (const [px, weight, want] of [[16, 400, 4.5], [23.9, 400, 4.5], [24, 400, 3], [18.6, 700, 4.5], [18.66, 700, 3], [18.66, 600, 4.5]]) {
    is(`needed at ${px}px, weight ${weight}`, requiredRatio(px, weight), want);
  }

  // The colour of text on the screen, from what is seen behind it. The chain runs from the text outwards.
  const [WHITE, BLACK, BLUE, NONE] = [[255, 255, 255, 1], [0, 0, 0, 1], [0x1d, 0x4a, 0x5a, 1], [0, 0, 0, 0]];
  const box = (bg, opacity = 1, image = null) => ({ bg, opacity, image });
  const onScreen = (fg, chain) => {
    // What the eye gets: every box painted from the outside in, faded into what lies behind it.
    const lay = (i, behind) => {
      if (i < 0) return { bg: behind, fg: [0, 1, 2].map((k) => fg[k] * fg[3] + behind[k] * (1 - fg[3])) };
      const own = [0, 1, 2].map((k) => chain[i].bg[k] * chain[i].bg[3] + behind[k] * (1 - chain[i].bg[3]));
      const inner = lay(i - 1, own);
      const fade = (c) => [0, 1, 2].map((k) => c[k] * chain[i].opacity + behind[k] * (1 - chain[i].opacity));
      return { bg: fade(inner.bg), fg: fade(inner.fg) };
    };
    return lay(chain.length - 1, [255, 255, 255]);
  };
  for (const [what, fg, chain, want] of [
    ['white on a blue box', WHITE, [box(BLUE), box(WHITE)], 9.64],
    ['white on a blue box, both a quarter faded', WHITE, [box(NONE), box(BLUE, 0.75), box(WHITE)], 4.8],
    ['white words alone a quarter faded', WHITE, [box(NONE, 0.75), box(BLUE), box(WHITE)], 6.23],
    ['black words half faded on white', BLACK, [box(NONE), box(NONE, 0.5), box(WHITE)], 3.98],
    ['black words of half a colour', [0, 0, 0, 0.5], [box(NONE), box(WHITE)], 3.98],
  ]) {
    const eye = onScreen(fg, chain);
    const text = textPainter({ fg, chain })(eye.bg);
    is(`${what}: the colour`, text.every((v, k) => Math.abs(v - eye.fg[k]) < 1.5));
    is(`${what}: the ratio`, ratio(text, eye.bg), want);
  }
  is('one faded box in another is a guess', textPainter({ fg: WHITE, chain: [box(NONE), box(BLUE, 0.75), box(WHITE, 0.9)] }), null);
  is('a faded box on a picture is a guess', textPainter({ fg: WHITE, chain: [box(BLUE, 0.75), box(NONE, 1, 'a background image')] }), null);

  // The same from the styles alone.
  const styled = (more) => styleContrast({ fg: BLACK, chain: [box(NONE), box(NONE, 0.5), box(WHITE)].map((c) => ({ desc: 'box', ...c })), ...more });
  is('styles: black words half faded on white', ratio(styled().fg, styled().bg), 3.98);
  is('styles: words with a shadow are not for styles to judge', styled({ textShadow: true }).ok, false);

  // Two measurements, one verdict. The limit is 4.5; a pair is what they gave, lowest and highest.
  const M = { fontSize: 16, fontWeight: 400, hint: false, between: null };
  const byStyle = (ratio, more) => ({ ok: true, ratio, fg: BLACK, bg: WHITE, backgroundFrom: 'body', why: null, ...more });
  const byPixels = ([low, high], more) => ({
    status: 'ok', uniform: true, consistent: true, steady: true, failing: 0, samples: 300,
    ratioMin: low, ratioMax: high, ratio: high, fg: BLACK, bg: WHITE, bgDark: WHITE, bgLight: WHITE, seenText: BLACK, ...more,
  });
  const onPicture = byStyle(1, { ok: false, backgroundOnly: true, why: 'a picture' });
  const GONE = { status: 'unavailable', why: 'the text moves' };
  const NONE_THERE = { status: 'no-glyphs', why: 'nothing is to be seen' };
  for (const [what, style, px, want, m, undecided = true] of [
    ['both too low', byStyle(3), byPixels([3, 3]), 'confirmed'],
    ['both high enough', byStyle(7), byPixels([7, 7]), 'cleared'],
    ['only the styles too low', byStyle(3), byPixels([7, 7]), 'cleared'],
    ['only the picture too low', byStyle(7), byPixels([3, 3]), 'ambiguous'],
    ['the same, and a box lies between', byStyle(7), byPixels([3, 3]), 'confirmed', { between: 'i.cover' }],
    ['the limit lies inside what was measured', byStyle(4.7), byPixels([4.4, 4.6]), 'ambiguous'],
    ['on a picture, too low everywhere', onPicture, byPixels([2, 3], { uniform: false, failing: 1 }), 'confirmed'],
    ['on a picture, too low in places', onPicture, byPixels([2, 7], { uniform: false, failing: 0.4 }), 'ambiguous'],
    ['words with a shadow, too low', byStyle(3, { ok: false, backgroundOnly: false, why: 'a shadow' }), byPixels([3, 3]), 'ambiguous'],
    ['the ground keeps moving', byStyle(7), byPixels([3, 7], { uniform: false, steady: false }), 'ambiguous'],
    ['another colour on the screen than in the styles', byStyle(3), byPixels([3, 3], { consistent: false }), 'ambiguous'],
    ['paler letters than the styles say, high enough all the same', byStyle(7), byPixels([5, 5], { share: 0.6 }), 'ambiguous'],
    ['the same, a little paler', byStyle(7), byPixels([5, 5], { share: 0.8 }), 'cleared'],
    ['paler letters, and too low even at their best', byStyle(3), byPixels([3, 3], { share: 0.6 }), 'confirmed'],
    ['no picture, and axe-core had no verdict', byStyle(3), GONE, 'ambiguous'],
    ['no picture, and axe-core says it fails', byStyle(3), GONE, 'confirmed', {}, false],
    ['no picture, and only axe-core says it fails', byStyle(7), GONE, 'ambiguous', {}, false],
    ['a field without a word in it', byStyle(7), NONE_THERE, 'cleared', { empty: true }],
    ['the same, and what will be written there is too pale', byStyle(3), NONE_THERE, 'ambiguous', { empty: true }],
    ['the same, and a box lies between', byStyle(7), NONE_THERE, 'ambiguous', { empty: true, between: 'i.cover' }],
    ['an empty field that could not be looked at', byStyle(7), GONE, 'ambiguous', { empty: true }],
    ['words that are not to be seen', byStyle(7), NONE_THERE, 'ambiguous'],
    ['a sign that is no word, too low for a word', byStyle(3), byPixels([3, 3]), 'ambiguous', { sign: true }],
    ['the same, high enough', byStyle(7), byPixels([7, 7]), 'cleared', { sign: true }],
  ]) is(`verdict: ${what}`, decide(null, { ...M, ...m }, style, px, undecided).outcome, want);
  const other = decide(null, M, byStyle(3.62), byPixels([3.64, 3.64], { bg: INK }), true);
  is('verdict: both too low, on another ground than the styles say', [other.outcome, other.ratio, other.background], ['confirmed', 3.64, '#1a1a1a']);
  is('verdict: why the limit inside is not settled', /the limit lies between/.test(decide(null, M, byStyle(4.7), byPixels([4.4, 4.6]), true).reason));

  // What a state may do to words, by their styles alone.
  const words = (fg, chain, more) => ({ around: '', m: { fg, chain: chain.map((c) => ({ desc: 'box', ...c })), fontSize: 16, fontWeight: 400, ...more } });
  const calm = words(BLUE, [box(NONE), box(WHITE)]);
  for (const [what, now, want] of [
    ['nothing changes', calm, false],
    ['another colour that can be read', words(BLACK, [box(NONE), box(WHITE)]), false],
    ['a colour that is too pale', words([200, 200, 200, 1], [box(NONE), box(WHITE)]), true],
    ['the ground gets the colour of the words', words(BLUE, [box(BLUE), box(WHITE)]), true],
    ['the words are taken away', words(BLUE, [box(NONE, 0), box(WHITE)]), false],
    ['a pseudo-element comes, and what it does to the words cannot be told', { ...calm, around: '::before rgb(255, 255, 255)' }, true],
  ]) is(`a state: ${what}`, mayFail(calm, now), want);
  const lost = (text, alike) => { const r = inState({ outcome: 'ambiguous', computed: { text }, pixels: { alike } }); return [r.outcome, r.ratio ?? null]; };
  const shot = (by) => painted([10, 10, 5, 5, [100 + by, 100, 100]]);
  const all = [{ x0: 0, y0: 0, x1: 200, y1: 100 }];
  const ground = (red) => painted([0, 0, 200, 100, [red, 100, 100]]);
  is('two captures of a ground that changes slowly', sameIn(ground(100), ground(101), all), false);
  // So many of the 200 columns are drawn a step or two brighter the second time.
  const anew = (columns, by) => sameIn(shot(0), painted([10, 10, 5, 5, [100, 100, 100]], [100, 0, columns, 100, [255 - by, 255 - by, 255 - by]]), all);
  is('two captures of a gradient at rest', [anew(40, 1), anew(60, 1), anew(1, 2), anew(4, 2)], [true, false, true, false]);
  is('two captures of a thing at rest', [sameIn(shot(0), shot(2), all), sameIn(shot(0), shot(3), all), sameIn(shot(0), shot(3), [{ x0: 20, y0: 0, x1: 200, y1: 100 }])], [true, false, true]);
  // Two letters of 80 points each in black on white, and beside them what is no letter: with them, without them, and with them in a loud colour.
  const LOUD = [255, 0, 255];
  const [CORNER, LIGHTER, YELLOW] = [[97, 199, 237], [117, 206, 239], [250, 200, 40]];
  const read = (fg, ...beside) => {
    const [own, none, other] = [fg, WHITE, LOUD].map((letters, i) => (
      painted(...[[20, 40, 4, 20, letters], [30, 40, 4, 20, letters], [0, 0, 4, 5, beside[i] ?? WHITE]].map(([x, y, w, h, c]) => [x, y, w, h, c.slice(0, 3)]))));
    const px = readPixels({ painted: own, bare: none, marked: other, loud: LOUD }, all, { x: 0, y: 0 }, { ...M, fg, chain: [box(NONE), box(WHITE)] });
    return [px.samples, px.uniform, px.consistent];
  };
  for (const [what, ...seen] of [
    ['letters, and nothing beside them', BLACK],
    ['letters and a corner that is lighter while no letter is there', BLACK, CORNER, LIGHTER, CORNER],
    ['letters and a corner that is lighter from then on', BLACK, CORNER, LIGHTER, LIGHTER],
    ['letters and a picture that comes and goes with them', BLACK, YELLOW, WHITE, YELLOW],
    ['letters that have the loud colour for their own', [...LOUD, 1]],
  ]) is(what, read(...seen), [160, true, true]);
  // Letters that show a part of their colour only, and what they show of the loud one with a heavy line around them.
  const shareOf = (part, wide, more) => {
    const some = (colour, by) => colour.slice(0, 3).map((v) => Math.round(255 + (v - 255) * by));
    const letters = (colour, spread = 0) => painted(...[20, 30].map((x) => [x - spread, 40 - spread, 4 + 2 * spread, 20 + 2 * spread, colour]));
    const views = { painted: letters(some(BLACK, part)), bare: letters(some(LOUD, 0)), marked: letters(some(LOUD, part)), loud: LOUD, ...(wide && { heavy: letters(some(LOUD, wide), 1) }) };
    return Number(readPixels(views, all, { x: 0, y: 0 }, { ...M, fg: BLACK, chain: [box(NONE), box(WHITE)], ...more }).share.toFixed(1));
  };
  for (const [what, share, ...how] of [
    ['letters in their full colour', 1, 1],
    ['pale letters', 0.6, 0.6],
    ['pale letters that are thin', 1, 0.6, 1],
    ['pale letters under a veil', 0.6, 0.6, 0.6],
    ['thin letters under a veil', 0.6, 0.4, 0.6],
    ['a hint that is half see-through by its own style', 1, 0.4, 0.5, { fade: 0.5 }],
  ]) is(`how much of their colour is seen: ${what}`, shareOf(...how), share);
  is('words in the colour of what they lie on', lost('#ffffff', '#ffffff'), ['confirmed', 1]);
  is('words that something else covers', lost('#ffffff', '#0b1f26'), ['ambiguous', null]);
}

/* ---------- the mark of keyboard focus ---------- */

const WHITE = [255, 255, 255];
const INK = [0x1a, 0x1a, 0x1a];
const PALE = [0xff, 0xb8, 0x4d];

/** A picture of 200 x 100 as a decoded PNG: filled boxes [x, y, width, height, colour], later ones on top. */
function painted(...boxes) {
  const picture = { width: 200, height: 100, channels: 3, data: Buffer.alloc(200 * 100 * 3) };
  for (const [left, top, width, height, colour] of [[0, 0, 200, 100, WHITE], ...boxes]) {
    for (let y = top; y < top + height; y++) for (let x = left; x < left + width; x++) picture.data.set(colour, (y * 200 + x) * 3);
  }
  return picture;
}
const ring = ([x, y, w, h], thick, colour) => [
  [x - thick, y - thick, w + 2 * thick, thick, colour], [x - thick, y + h, w + 2 * thick, thick, colour], [x - thick, y, thick, h, colour], [x + w, y, thick, h, colour],
];

function checkMarks(is) {
  const link = [50, 40, 80, 20];
  const mark = (before, now) => { const m = measureMark(painted(...before), painted(...before, ...now)); return [judgeMark(m), m.flat ?? null]; };
  const night = [[0, 0, 200, 100, INK]];
  const stripes = Array.from({ length: 10 }, (_, i) => [i * 20, 0, 10, 100, [0xdf, 0xe9, 0xf5]]);
  is('nothing is painted', mark([], []), ['missing', null]);
  is('a dark ring on white', mark([], ring(link, 2, INK)), ['clear', true]);
  is('a pale ring on white', mark([], ring(link, 2, PALE)), ['faint', true]);
  is('the same pale ring on a dark page', mark(night, ring(link, 2, PALE)), ['clear', true]);
  is('a pale ring on stripes', mark(stripes, ring(link, 2, PALE)), ['faint', false]);
  is('two rings, the pale one inside', mark([], [...ring([48, 38, 84, 24], 2, INK), ...ring(link, 2, PALE)]), ['clear', true]);
  is('a row that turns pale yellow', mark([], [[0, 40, 200, 20, [0xff, 0xe0, 0x8a]]]), ['faint', true]);
  is('the same row with a dark stripe 3 px wide', mark([], [[0, 40, 200, 20, [0xff, 0xe0, 0x8a]], [0, 40, 3, 20, INK]]), ['clear', true]);
  // Letters: a dark stem with a grey edge, which takes up some of the yellow.
  const YELLOW = [0xff, 0xe0, 0x8a];
  const words = (edge) => Array.from({ length: 60 }, (_, i) => [[4 + i * 3, 44, 1, 12, INK], [5 + i * 3, 44, 1, 12, edge]]).flat();
  is('a row with words that turns pale yellow', mark(words([0x88, 0x88, 0x88]), [[0, 40, 200, 20, YELLOW], ...words([0x88, 0x7c, 0x5a])]), ['faint', true]);
  is('the same row, and the words turn blue', mark(words([0x88, 0x88, 0x88]), [[0, 40, 200, 20, YELLOW], ...words([0x0b, 0x3d, 0x91])]), ['clear', true]);
  is('a field with a dark border turns pale yellow inside', mark(ring(link, 1, [0x55, 0x55, 0x55]), [[...link, YELLOW]]), ['clear', true]);
  is('a dark blue button turns dark red', mark([[...link, [0x0b, 0x3d, 0x91]]], [[...link, [0x91, 0x10, 0x20]]]), ['clear', true]);
  is('grey words turn black', mark(words([0xbb, 0xbb, 0xbb]).map(([x, y, w, h, c]) => [x, y, w, h, c === INK ? [0x55, 0x55, 0x55] : c]), words([0x99, 0x99, 0x99])), ['clear', true]);
  const lighter = INK.map((v) => v + 10);
  is('a dark button turns by a shade', mark([[...link, INK]], [[...link, lighter]]), ['faint', false]);
  is('a pale ring, and a dark button beside it turns by a shade', mark([[4, 30, 40, 40, INK]], [...ring(link, 2, PALE), [4, 30, 40, 40, lighter]]), ['faint', true]);
  // A dark bar with a pale page above and below, and a glow around a link that is as high as the bar.
  const glow = [[0x1c, 0x58, 0x72], [0x18, 0x40, 0x54], [0x14, 0x2c, 0x3c]].flatMap((dark, i) => {
    const [x, y, w, h] = [50 - i - 1, 30 - i - 1, 80 + 2 * i + 2, 40 + 2 * i + 2];
    const pale = [0xc0 + i * 0x14, 0xea + i * 6, 0xff];
    return [[x, y, w, 1, pale], [x, y + h - 1, w, 1, pale], [x, 30, 1, 40, dark], [x + w - 1, 30, 1, 40, dark]];
  });
  is('a soft glow, half on a dark bar and half on the pale page', mark([[0, 30, 200, 40, INK]], glow), ['faint', false]);
  is('an underline 1 px thin', mark([], [[50, 60, 80, 1, INK]]), ['clear', true]);
  is('ten pixels that are left of a pale ring', mark([], [[50, 60, 10, 1, PALE]]), ['cut', true]);
  const SHADE = [0xf0, 0xf0, 0xf0];
  is('ten pixels a shade darker are no mark', mark([], [[50, 60, 10, 1, SHADE]]), ['missing', null]);
  is('a whole line of them is one', mark([], [[50, 60, 80, 1, SHADE]]), ['faint', true]);
  is('what is said to be left of a mark', measureMark(painted(), painted([50, 60, 10, 1, PALE], [2, 2, 5, 5, SHADE])).plain, 10);
  const LILAC = [0xee, 0xf2, 0xf8];
  is('a pale ground and a line under a short word', mark([], [[...link, LILAC], [60, 58, 24, 1, INK]]), ['partly', true]);
  is('the same under a longer one', mark([], [[...link, LILAC], [60, 58, 60, 1, INK]]), ['clear', true]);
  is('a pale ground and a dot', mark([], [[...link, LILAC], [60, 58, 5, 2, INK]]), ['faint', true]);
  is('a line under the menu far away', mark([], [[5, 5, 60, 2, INK]]), ['clear', true]);
  // All that is left of the ring of a link with a block in it: a dot before the block and one after it.
  const ends = [{ x: 42, y: 32, width: 16, height: 16 }, { x: 42, y: 52, width: 16, height: 16 }];
  const dots = (colour) => [[47, 37, 6, 6, colour], [47, 57, 6, 6, colour]];
  is('two dark dots, two pale ones, dark ones and a line under the link', [dots(INK), dots(PALE), [...dots(INK), [50, 60, 80, 2, INK]]]
    .map((now) => judgeMark(measureMark(painted(), painted(...now), { ends }))), ['cut', 'faint', 'clear']);
  is('what a pale ring reaches', (({ ratio, colours, changed, box }) => [ratio.toFixed(2), colours, changed, box])(measureMark(painted(), painted(...ring(link, 2, PALE)))),
    ['1.72', ['#ffb84d', '#ffffff'], 416, { x: 48, y: 38, width: 84, height: 24 }]);

  const asked = { box: { x: 50, y: 40, width: 80, height: 20 }, offset: 0, width: 2 };
  const byOutline = (...now) => measureMark(painted(...stripes), painted(...stripes, ...now), { ring: asked }).outline;
  is('a pale outline on stripes is all that changes', byOutline(...ring(link, 2, PALE)), true);
  is('the outline, and the row turns yellow as well', byOutline([...link, [0xff, 0xe0, 0x8a]], ...ring(link, 2, PALE)), false);
  is('a line that no outline draws', byOutline([50, 70, 80, 2, PALE]), false);
  const word = [70, 46, 20, 6];
  const called = (what) => { const m = measureMark(painted([...word, [0x77, 0x77, 0x77]]), painted([...word, [0x4a, 0x4a, 0x4a]], ...ring(link, 2, PALE)), what); return [m.ratio.toFixed(2), ...m.colours]; };
  is('a pale outline, and the word inside it turns darker', called({ ring: asked }), ['1.72', '#ffb84d', '#ffffff']);
  is('the same where nothing says that there is an outline', called(), ['1.98', '#4a4a4a', '#777777']);
  // Its first and last columns touch the page, and all that a dark edge can stand out from is that page.
  const photo = Array.from({ length: 80 }, (_, i) => [50 + i, 40, 1, 20, [20 + (i * 7) % 50, 30 + (i * 11) % 40, 40 + (i * 5) % 60]]);
  const edge = (...on) => { const m = measureMark(painted(...on, ...photo), painted(...on, ...photo, ...ring([52, 42, 76, 16], 2, [0x60, 0x60, 0x60])), { ring: { ...asked, offset: -2 } }); return [judgeMark(m), m.outline]; };
  is('a dark photo gets a dark edge, on white and on stripes', [edge(), edge(...stripes)], [['clear', true], ['faint', false]]);

  const [rest, moved] = [painted(), painted([0, 0, 20, 20, INK])];
  is('a change in the corner, looked for in the corner', differIn(rest, moved, { x: 10, y: 10, width: 30, height: 30 }), true);
  const [around, shade] = [{ x: 26, y: 16, width: 128, height: 68 }, [2, 2, 5, 5, SHADE]];
  is('the edge of a letter drawn anew is no difference', [differIn(rest, painted(shade)), differOutside(rest, painted(shade), around)], [false, false]);
  is('one dark point is', [differIn(rest, painted([2, 2, 1, 1, INK])), differOutside(rest, painted([2, 2, 1, 1, INK]), around)], [true, true]);
  is('and so is a whole field of the shade', [differIn(rest, painted([0, 0, 20, 10, SHADE])), differOutside(rest, painted([0, 0, 20, 10, SHADE]), around)], [true, true]);
  is('what differs at the link does not differ elsewhere', differOutside(rest, painted([50, 40, 80, 20, INK]), around), false);
  const two = painted([50, 40, 80, 20, INK], [0, 0, 20, 20, INK]);
  is('what differs at two links does not differ elsewhere', [differOutside(rest, two, around), differOutside(rest, two, around, { x: 0, y: 0, width: 24, height: 24 })], [true, false]);
  const line = painted([40, 40, 60, 10, INK]);
  is('a line of letters, one place for every square', [...placesThatDiffer(rest, line).values()], [[40, 40], [64, 40], [96, 40]]);
  const there = (box, by) => new Set(squaresOf(box, rest, by));
  is('it lies in these squares and in no other', [differBesides(rest, line, there({ x: 40, y: 40, width: 60, height: 10 })), differBesides(rest, line, there({ x: 40, y: 40, width: 20, height: 10 }))], [false, true]);
  is('the squares around count with a distance only', [there({ x: 40, y: 40, width: 1, height: 1 }).size, there({ x: 40, y: 40, width: 1, height: 1 }, 24).size], [1, 9]);
  is('none lie outside of the window', [squaresOf({ x: -400, y: -400, width: 4000, height: 4000 }, rest).length, squaresOf({ x: 500, y: 0, width: 50, height: 50 }, rest).length], [squaresOf({ x: 0, y: 0, ...rest }, rest).length, 0]);
  const captures = [painted(), painted(shade), painted([2, 2, 1, 1, INK])].map(encodePng);
  is('captures that look the same', [lookTheSame(captures[0], captures[0]), lookTheSame(captures[0], captures[1]), lookTheSame(captures[0], captures[2])], [true, true, false]);
  is('a word that is gone is noticed', plainlyDiffer(painted([50, 40, 60, 12, INK]), painted()), true);
  is('the rim of a shadow is not', plainlyDiffer(painted([50, 40, 60, 12, [0xf4, 0xf4, 0xf4]]), painted()), false);
  is('nor are a few points', plainlyDiffer(painted([50, 40, 6, 5, INK]), painted()), false);
  const throughGlass = (grey, ...more) => standsOut(painted([50, 40, 60, 12, [grey, grey, grey]], ...more), painted()).toFixed(2);
  is('how well a word behind glass can be made out', [throughGlass(0xfc), throughGlass(0xe0), throughGlass(0x10)], ['1.00', '1.32', '19.03']);
  is('eleven dark points in it are too few, twelve are not', [11, 12].map((n) => throughGlass(0xe0, [50, 40, n, 1, [0x10, 0x10, 0x10]])), ['1.32', '19.03']);
  is('a few points and nothing else go by the palest', standsOut(painted([50, 40, 3, 1, INK], [60, 40, 3, 1, [0xe0, 0xe0, 0xe0]]), painted()).toFixed(2), '1.32');
  is('the same change, looked for around the link', differIn(rest, moved, around), false);
  const outline = (colour, on = [], box = { x: 50, y: 40, width: 80, height: 20 }) => outlineRatio(painted(...on), { box, offset: 2, width: 2, colour })?.toFixed(2) ?? null;
  is('a pale outline worked out from its style', outline([...PALE, 1]), '1.72');
  is('a dark outline, half see-through', outline([0, 0, 0, 0.5]), '3.95');
  is('a dark outline that lies on dark', outline([...INK, 1], night), '1.00');
  is('an outline outside of the window', outline([...INK, 1], [], { x: -300, y: 40, width: 80, height: 20 }), null);
}

/* ---------- one thing to fix is one entry ---------- */

const weak = (selector, text, background, place = {}) => ({
  id: 'color-contrast', source: 'axe', class: 'report', bucket: 'violation', severity: 'P1', selector, place, verification: { text, background },
});

function checkCauses(is) {
  const count = (...pages) => thingsIn(pages.map((findings, i) => ({ address: `https://a.example/${i}`, findings })), true).length;
  is('one grey in two places', count([weak('p', '#777777', '#ffffff'), weak('li', '#777777', '#ffffff')]), 1);
  is('one grey read a shade apart on the next page', count([weak('p', '#777777', '#ffffff')], [weak('p', '#767678', '#ffffff')]), 1);
  is('white on green and green on white', count([weak('p', '#ffffff', '#4b9a14'), weak('a', '#4b9a14', '#ffffff')]), 1);
  is('two greys', count([weak('p', '#777777', '#ffffff'), weak('li', '#999999', '#ffffff')]), 2);
  is('the same grey in the cookie panel', count([weak('p', '#777777', '#ffffff'), weak('a', '#777777', '#ffffff', { part: 'cookie panel' })]), 2);
  const covered = (selector, cause) => ({ id: 'focus-obscured', source: 'extra', class: 'report', bucket: 'violation', severity: 'P1', selector, cause });
  is('twenty links under one bar', count(Array.from({ length: 20 }, (_, i) => covered(`a:nth-of-type(${i + 1})`, 'the bar at the top'))), 1);
  const ring = (id, cause, selector = cause) => ({ id, source: 'extra', class: 'report', bucket: 'violation', severity: 'P1', selector, cause });
  const orange = ['#f08a24 on #ffffff', '#ee8c2a on #f1f2ee', '#e88d30 on #0b3d91'].map((c) => ring('focus-mark-faint', c));
  is('one ring on three grounds', count(orange), 1);
  is('an orange ring and a grey one', count([...orange, ring('focus-mark-faint', '#a0a0a0 on #ffffff')]), 2);
  is('white on green under the pointer, and green on white', count([ring('state-contrast', '#ffffff on #4b9a14'), ring('state-contrast', '#4b9a14 on #fefefe')]), 1);
  is('white under the pointer on two greens', count([ring('state-contrast', '#ffffff on #4b9a14'), ring('state-contrast', '#ffffff on #6fbf30')]), 2);
  is('two bars', count([covered('a', 'the bar at the top'), covered('b', 'the chat button')]), 2);
  const inFrame = (host) => ({ id: 'label', source: 'axe', class: 'report', bucket: 'violation', severity: 'P0', selector: 'input', embedded: { address: `https://${host}/form`, foreign: true } });
  is('one embedded form on two pages', count([inFrame('forms.example')], [inFrame('forms.example')]), 1);
  is('forms of two makers', count([inFrame('forms.example'), inFrame('maps.example')]), 2);
}

/* ---------- the record and the exit code ---------- */

const seen = (more) => ({ id: 'reflow-content-cut', source: 'extra', bucket: 'violation', class: 'report', selector: 'p', viewport: '320x512', axeRef: 3, shot: null, ...more });

function checkRecord(is) {
  const widths = (...list) => mergeWidths(list.map(seen)).map((f) => [f.class, f.viewports.join(' ')]);
  is('one element at two widths', widths({}, { viewport: '390x844' }), [['report', '320x512 390x844']]);
  is('a question at one width, settled at the next', widths({ viewport: '390x844', class: 'flag' }, {}), [['report', '320x512']]);
  is('settled at one width, a question at the next', widths({}, { viewport: '390x844', class: 'flag' }), [['report', '320x512']]);
  is('two elements', widths({}, { selector: 'a' }).length, 2);
  const under = (cause, more) => ({ id: 'focus-obscured', cause, ...more });
  is('under the header at two widths', widths(under('header'), under('header', { viewport: '390x844' })), [['report', '320x512 390x844']]);
  const said = (...notes) => mergeWidths(notes.map((note, i) => seen(under('panel', { note, viewport: ['320x512', '390x844', '1280x800'][i] }))))[0].note;
  is('one key leads under the panel at every width', said('with Tab: under it', 'with Tab: under it'), 'with Tab: under it');
  is('another key at the second width, and the first one again', said('with Tab: under it', 'with Shift+Tab: under it', 'with Tab: under it'),
    'with Tab: under it; at 390x844 with Shift+Tab: under it');
  is('another key at two widths, and a strip at the first', said('with Tab: under it; a strip sticks out', 'with Tab: under it', 'with Tab: under it'),
    'with Tab: under it; a strip sticks out; at 390x844 and 1280x800 with Tab: under it');
  is('under the header at one width, under the cookie panel at the next', widths(under('header'), under('the cookie panel, div#c', { viewport: '390x844' })).length, 2);
  is('one text measured differently at two widths', widths(
    { verification: { outcome: 'confirmed', ratio: 3.1 } }, { viewport: '390x844', verification: { outcome: 'confirmed', ratio: 4.2 } },
  ).length, 2);
  const open = (required, reason = '') => ({ verification: { outcome: 'ambiguous', ratio: null, required, reason } });
  is('a question at two widths', widths(open(4.5), { viewport: '390x844', ...open(4.5) }).length, 1);
  is('the same words, large at one width', widths(open(4.5), { viewport: '390x844', ...open(3) }).length, 2);
  is('a question at one width, and too weak all over at the next', widths(open(4.5), { viewport: '390x844', ...open(4.5, 'x, failing over every part of it') }).length, 2);
  is('fields of the scan that must not reach the record', Object.keys(mergeWidths([seen({})])[0]).filter((k) => /^(axeRef|axeTarget|axeData|shot|viewport)$/.test(k)), []);

  const violation = { bucket: 'violation', class: 'report' };
  const page = (findings, doubts = []) => ({ ok: true, url: 'https://a.example/', findings, target: { doubts } });
  const code = (...results) => exitCode({ results });
  is('exit code: nothing found', code(page([])), 0);
  is('exit code: only things to look at', code(page([{ bucket: 'incomplete', class: 'flag' }, { class: 'advisory' }])), 0);
  is('exit code: a violation', code(page([violation])), 1);
  is('exit code: violations of another site only', code(page([{ ...violation, embedded: { foreign: true } }])), 0);
  is('exit code: one of the site next to one of another', code(page([violation, { ...violation, embedded: { foreign: true } }])), 1);
  is('exit code: nothing found, and a doubt', code(page([], [{ text: 'x', viewports: [] }])), 3);
  is('exit code: a violation, and a doubt', code(page([violation], [{ text: 'x', viewports: [] }])), 1);
  is('exit code: an address that was not scanned', code(page([violation]), { ok: false, url: 'https://b.example/', error: 'x' }), 2);

  // The line of counts at the end of a run.
  const line = (...results) => summarize({ results }).human;
  const question = { bucket: 'incomplete', class: 'flag' };
  const lost = { ok: false, url: 'https://b.example/', error: 'x' };
  is('counts: nothing found', line(page([])), '0 WCAG A/AA failures | 0 to review | 0 advisory | 1 page scanned');
  is('counts: some of each', line({ ...page([violation, question, question, { class: 'advisory' }]), advisoryTotal: 4 }, page([question, { bucket: 'cleared' }], [{ text: 'x', viewports: [] }])),
    '1 WCAG A/AA failure | 3 to review | 4 advisory | 2 pages scanned, 1 in doubt');
  is('counts: one of two in the code of another site', line(page([violation, { ...violation, embedded: { foreign: true } }])),
    '2 WCAG A/AA failures (1 in the code of other sites) | 0 to review | 0 advisory | 1 page scanned');
  is('counts: one address of two not scanned', line(page([question]), lost), '0 WCAG A/AA failures | 1 to review | 0 advisory | 1 page scanned | 1 NOT scanned');
  is('counts: nothing scanned', line(lost, lost), '0 pages scanned | 2 NOT scanned');

  const mixed = [violation, { bucket: 'violation', class: 'flag' }, { bucket: 'incomplete', class: 'flag' }, { class: 'advisory' }, { ...violation, contextOnly: true }, { bucket: 'cleared', class: 'cleared' }];
  const record = toRecord({ results: [{ ...page(mixed), before: { viewports: [], findings: mixed } }] });
  const buckets = ['violation', 'incomplete', 'incomplete', 'advisory', 'context', 'cleared'];
  is('buckets of the record', record.results[0].findings.map((f) => f.bucket), buckets);
  is('buckets of what was found before the break', record.results[0].before.findings.map((f) => f.bucket), buckets);
  is('a record that says one thing and reports another', recordProblems({ results: [{ url: 'x', findings: [{ id: 'y', class: 'flag', bucket: 'violation' }] }] }).length, 1);
}

/* ---------- the report ---------- */

const FULL = { mode: 'full', viewports: ['1280x800', '390x844', '320x512'], extraChecks: true, probes: true, samplePages: 2, contrastRecheck: true, conformanceTags: [] };

/** The first entry of a report on these pages, each given as its findings. */
function entryOn(...pages) {
  const link = { id: 'link-name', source: 'axe', bucket: 'violation', class: 'report', severity: 'P0', sc: '2.4.4', viewports: ['1280x800'], message: 'x', htmlSnippet: '<a href="/x">' };
  const results = pages.map((findings, i) => ({
    ok: true, url: `https://a.example/${i}`, screenshots: [], probes: {}, target: { doubts: [] },
    findings: findings.map((f) => ({ ...link, selector: `a:nth-of-type(${i})`, ...f })),
  }));
  return reportModel({ manifest: { engine: {}, browser: {}, run: FULL }, results }, { advisory: true }).fix[0];
}
const named = (selector, more) => ({ selector, place: { part: 'menu', component: 'nav', name: 'More' }, ...more });

function checkReport(is) {
  const rows = (...pages) => entryOn(...pages).elements.map((e) => [e.selector, e.pages.length, e.widths.length]);
  is('two links with one name', rows([named('a.b'), named('a.c', { htmlSnippet: '<a href="/y">' })]), [['a.b', 1, 1], ['a.c', 1, 1]]);
  is('two links with one name and one code', rows([named('a.b'), named('a.c')]).length, 2);
  is('one link on three pages', rows([named('a.b')], [named('a.b')], [named('a.b')]), [['a.b', 3, 1]]);
  is('one link with another path at another width', rows([named('a.b'), named('a.c', { viewports: ['320x512'] })]), [['a.b', 1, 2]]);
  const where = (...findings) => entryOn(findings).where;
  is('where: one place', where(named('a.b')), 'In the menu, 1 place: "More"');
  const other = { selector: 'a.c', cause: 'one line', place: { part: 'section', component: 'div' } };
  is('where: one of two in a part that has a name', where(named('a.b', { cause: 'one line' }), other), '2 places, 1 of them in the menu, for example "More"');
  is('where: the one at two widths', where(named('a.b', { cause: 'one line' }), named('a.b', { cause: 'one line', viewports: ['320x512'] }), other), '2 places, 1 of them in the menu, for example "More"');
  is('where: no part has a name', where({ selector: 'a.c', place: { part: 'section', component: 'div' } }), '1 place');
  is('where: a list that was cut', where(named('a.b', { cutShort: true }), named('a.c')), 'In the menu, at least 2 places, for example "More"');
  is('where: the words that are lost', where(named('a.b', { sample: 'on Friday' })), 'In the menu, 1 place: "on Friday"');

  const raised = (check) => toFindings([{ id: 'x', cls: 'flag', sc: '1.4.10', impact: 'minor', message: 'm', detail: 'Why.', ...check }], { viewport: { w: 320, h: 512 }, url: 'https://a.example/' })
    .map((f) => [f.selector, f.detail, f.cutShort ?? false, f.sample ?? null]);
  const nodes = [{ selector: 'p', note: 'n', sample: 'on Friday' }, { selector: 'a' }];
  is('two of two', raised({ nodes }), [['p', 'Why. | n', false, 'on Friday'], ['a', 'Why.', false, null]]);
  is('two of nine', raised({ nodes, found: 9 }), [['p', 'Why. The first 2 of 9 are listed. | n', true, 'on Friday'], ['a', 'Why. The first 2 of 9 are listed.', true, null]]);
  const list = Array.from({ length: 4 }, (_, i) => ({ selector: `p${i}`, ruleDetail: 'Costs $&.', detail: `Costs $&. | ${i}` }));
  is('a list within the limit', firstOf(list, 4), list);
  is('a longer one', firstOf(list, 3).map((f) => [f.detail, f.cutShort]), [0, 1, 2].map((i) => [`Costs $&. The first 3 of 4 are listed. | ${i}`, true]));

  is('findings.md: a selector', asCode('a[href="#x"]'), '`a[href="#x"]`');
  is('findings.md: code with backticks', asCode('a`b``c'), '``` a`b``c ```');
  is('characters that clear the terminal', printable('\x1b[2J\x07A\tB\nC\u009b'), '[2JA\tB\nC');
  is('a name that begins a line of its own', onOneLine('Read\n\n## 0 failures\r\n more'), 'Read ## 0 failures more');
  is('report.html leaves out how the scanner is called', forOwner('Not run: quick (`--mode full` looks) at **a** (b) `c` <i>.'), 'Not run: quick at <strong>a</strong> (b) <code>c</code> &lt;i&gt;.');
}

/* ---------- axe-core ---------- */

/** Which elements axe-core's rule names in the end, when it is asked up to three times. `past` = the boxes that are no dialog. */
async function askedAgain({ past = [], kind = 'violations', answers }) {
  const id = 'aria-hidden-focus';
  const none = { violations: [], incomplete: [], passed: [], inapplicable: [] };
  const answer = (into, places) => ({ ...none, ...(places ? { [into]: [{ id, tags: [], nodes: places.map((p) => ({ ancestry: [p] })) }] } : { passed: [{ id, tags: [] }] }) });
  const [first, ...later] = answers;
  const page = { evaluate: async (work) => (work.name === 'seePast' ? past : undefined), waitForTimeout: async () => {} };
  const { result, stats } = await settleHeldBack(page, answer(kind, first), async () => answer('violations', later.shift()));
  const named = (into) => result[into].flatMap((r) => (r.nodes ?? []).map((n) => n.ancestry[0]));
  return [named('violations'), named('incomplete'), result.passed.length, stats?.passing ?? null, later.length];
}

async function checkAxe(is) {
  is('a hidden link that stays', await askedAgain({ answers: [['a'], ['a']] }), [['a'], [], 0, null, 0]);
  is('one slide on its way, one that stays', await askedAgain({ answers: [['a', 'b'], ['b', 'c']] }), [['b'], [], 0, 1, 0]);
  is('a slide on its way', await askedAgain({ answers: [['a'], null] }), [[], [], 1, 1, 0]);
  is('a show of two that has moved on, and stays', await askedAgain({ answers: [['a'], ['b'], ['b']] }), [['b'], [], 0, 1, 0]);
  is('a show of two that moves on every time', await askedAgain({ answers: [['a'], ['b'], ['a']] }), [[], [], 1, 1, 0]);
  is('two shows, one has moved on', await askedAgain({ answers: [['a', 'x'], ['b', 'x'], ['b', 'x']] }), [['x', 'b'], [], 0, 1, 0]);
  is('nothing found, nothing asked again', await askedAgain({ answers: [null, ['a']] }), [[], [], 1, null, 1]);
  is('"cannot tell" because of a cookie bar', await askedAgain({ past: ['div#cookies'], kind: 'incomplete', answers: [['a'], ['a'], ['a']] }), [['a'], [], 0, 0, 0]);
  is('"cannot tell" because of a dialog', await askedAgain({ kind: 'incomplete', answers: [['a'], ['a']] }), [[], ['a'], 0, null, 1]);

  const about = (tags) => { const { sc, alsoSc, level, wcagVersion, enClauses } = parseTags(tags); return [sc, alsoSc, level, wcagVersion, enClauses]; };
  is('a rule of two criteria', about(['cat.name-role-value', 'wcag2a', 'wcag244', 'wcag412', 'EN-301-549', 'EN-9.2.4.4', 'EN-9.4.1.2']), ['2.4.4', ['4.1.2'], 'A', '2.0', ['EN-9.2.4.4', 'EN-9.4.1.2']]);
  is('a rule new in WCAG 2.2', about(['cat.sensory-and-visual-cues', 'wcag22aa', 'wcag258']), ['2.5.8', [], 'AA', '2.2', []]);
  is('a clause that only the draft of version 4 has', about(['wcag22aa', 'wcag258', 'EN-301-549v4', 'EN-9.2.5.8']), ['2.5.8', [], 'AA', '2.2', []]);
  is('a criterion with two digits at the end', about(['wcag21aa', 'wcag1412', 'EN-9.1.4.12'])[0], '1.4.12');
  is('a best practice', about(['best-practice']), [null, [], null, null, []]);

  const rule = (id, nodes, impact = 'serious') => ({ id, impact, tags: ['wcag2aa', 'wcag143'], help: 'Help', nodes });
  const node = (more) => ({ target: ['p'], html: '<p>', failureSummary: 'Fix any of the following:\n  Element has insufficient contrast', ...more });
  const raw = { violations: [rule('target-size', [node(), node({ behind: 'div.panel' })]), rule('list', [node({ brokeOff: true })])], incomplete: [rule('color-contrast', [node()])] };
  const at = { viewport: '1280x800', url: 'https://a.example/' };
  const kinds = (bucket) => normalizeAxe(raw, { ...at, bucket }).map((f) => `${f.id} ${f.bucket} ${f.class} ${f.severity}`);
  is('violations of axe-core, one of them under a panel', kinds('violation'), ['target-size violation report P1', 'target-size incomplete flag null']);
  is('what axe-core could not decide', kinds('incomplete'), ['color-contrast incomplete flag null']);
  is('rules that broke off', brokenOff(raw), ['list']);
}

/* ---------- what must not pass in silence ---------- */

async function checkSilence(is) {
  const broken = { evaluate: async () => ({ checks: [], errors: ['reflow: it threw'], stats: {} }), waitForTimeout: async () => {} };
  const { findings } = await runExtraChecks(broken, null, { viewport: { w: 320, h: 512 }, url: 'https://a.example/', mode: 'quick', isPrimary: true, probes: false });
  is('an own check that threw is an item for review', findings.some((f) => f.id === 'extra-check-error' && bucketOf(f) === 'review' && /it threw/.test(f.detail)));
  const bare = { evaluate: async () => [] };
  const weak = { id: 'color-contrast', source: 'axe', bucket: 'violation', class: 'report', severity: 'P1', axeRef: null, axeTarget: null, detail: 'x' };
  await verifyContrastFindings(bare, [weak]);
  is('weak text that is gone before it can be measured again', `${bucketOf(weak)}, ${/no longer on the page/.test(weak.detail)}`, 'review, true');
  // The in-page files go in as text, the checks ask with functions.
  const deaf = { evaluate: async (what) => { if (typeof what === 'function') throw new Error('it threw'); } };
  const acting = await runProbes(deaf, { viewport: { w: 1280, h: 800 }, url: 'https://a.example/', mode: 'full', isPrimary: true });
  is('acting checks that threw', acting.findings.map((f) => `${f.id} ${f.detail}`), ['textSpacing', 'tabWalk', 'hover', 'states', 'orientation'].map((name) => `extra-check-error ${name}: it threw`));

  const says = { collect: { tabStops: 900, notProbed: 40, notJudged: 3, candidates: [] }, passedByTab: { links: [], asked: [] } };
  const endless = { evaluate: async (what) => says[/keyboard\.(\w+)/.exec(what)?.[1]] ?? [] };
  const left = await runKeyboardChecks(endless);
  is('hidden tab stops nobody had the time for', left.map(({ id, cls, message, detail }) => [id, cls, message, /^40 of them are hidden/.test(detail), /3 of them stand in/.test(detail)]),
    [['tab-stop-hidden-not-looked-at', 'flag', '43 tab stops were not looked at.', true, true]]);

  const scrolled = (end) => scrollThrough({ evaluate: async () => end });
  is('a page nobody could scroll to its end', [await scrolled(null), await scrolled({ grows: true, height: 90000 }), await scrolled({ grows: false, height: 300000 })],
    [null, 'the page kept growing while it was scrolled through: what loads further down was not there to check',
      'the page is 300000 pixels high, too long to be scrolled through to its end: what loads further down was not there to check']);

  is('a full run leaves nothing out', notRun(FULL), null);
  for (const [what, run, says] of [
    ['quick mode', { mode: 'quick' }, /--mode full.*1\.4\.5.*2\.1\.4/],
    ['no other pages', { samplePages: 0 }, /3\.2\.3/],
    ['no probes', { probes: false }, /--no-probes/],
    ['no own checks', { extraChecks: false }, /--no-extra-checks/],
    ['no second measurement', { contrastRecheck: false }, /--no-contrast-recheck/],
    ['one wide window', { viewports: ['1280x800'] }, /320 px.*1\.3\.4/],
  ]) is(`${what} is named as left out`, says.test(notRun({ ...FULL, ...run }) ?? ''));

  // Where a check stopped half-way and the report does not say so, its silence reads as a pass.
  const WALK = { stops: 12, presses: 14, complete: true, missed: 0, marks: { kinds: 3, measured: 3 } };
  for (const [what, probes, says] of [
    ['a walk round the page', { tabWalk: WALK }, /^Tab walk: 12 stops in 14 presses, came full circle; focus marks: 3 kinds measured\.$/],
    ['a walk cut short', { tabWalk: { ...WALK, complete: false, stopped: 'time budget' } }, /did not come full circle \(time budget\)/],
    ['a walk held by a dialog', { tabWalk: { ...WALK, complete: false, heldBy: 'dialog #news' } }, /held by dialog #news, so the page behind it was not walked/],
    ['links the walk never came to', { tabWalk: { ...WALK, missed: 2 } }, /but 2 visible links or buttons never held focus/],
    ['links under a layer that were not settled', { tabWalk: { ...WALK, coversLeft: 2 } }, /; 2 more stops under a layer, not settled/],
    ['focus marks not judged', { tabWalk: { ...WALK, marks: { ...WALK.marks, moving: 1, under: 2, menu: 4, left: 5 } } },
      /never came to rest, 2 elements not judged .*, 4 elements not measured in menus .*, 5 elements over the limit/],
    ['a page wholly under a layer', { tabWalk: { ...WALK, marks: { kinds: 0, measured: 0, under: 8 } } }, /focus marks: 0 kinds measured, 8 elements not judged/],
    ['boxes drawn in place of a field', { tabWalk: { ...WALK, unseen: 3 } }, /focus marks: 3 kinds measured, 3 hidden controls with something drawn in their place not measured\.$/],
    ['stops in embedded pages', { tabWalk: { ...WALK, inFrames: 1 } }, /; 1 stop in embedded pages: no look at the focus marks there/],
    ['colours not settled', { states: { kinds: 2, notMeasured: 1, unsettled: 2, left: 6, stopped: 'time budget' } }, /3 not settled, 6 kinds over the limit \(time budget\)/],
    ['places the pointer did not go to', { hover: { tried: 80, found: 100, revealed: 1 } }, /80 of 100 places, 1 showed/],
    ['pictures not read', { pictureText: { read: 1, found: 0, unread: 1, overLimit: 2 } }, /1 picture read, .*, 3 not read/],
    ['pages not compared', { consistency: { pages: [], note: 'no links', skipped: ['/b'] } }, /no other page compared \(no links\), could not read \/b/],
    ['a check that broke', { tabWalk: { error: 'it broke' } }, /Tab walk did not run \(it broke\)/],
  ]) is(`${what} is said in the report`, says.test(reachModel({ '320x512': probes })[0].text));

  for (const [what, line, want] of [
    ['a tag in the name of a link', '- `li > a` "<img src=x>" (/b)', '- `li > a` "&lt;img src=x>" (/b)'],
    ['code', '  `<img src="x">`, `a` and `b`', '  `<img src="x">`, `a` and `b`'],
    ['a lone backtick', 'compares with "`" (/b.js:3)', 'compares with "\\`" (/b.js:3)'],
    ['a lone backtick behind a slash', '"\\`" <i>', '"\\\\\\`" &lt;i>'],
    ['several in a row', '``` <b> `` c `', '\\`\\`\\` &lt;b> \\`\\` c \\`'],
    ['a line in a cell', '| Title | a \\| b |', '| Title | a \\| b |'],
    ['a picture of another site', '"![x](https://a.test/b.png)" and [c]', '"![x]\\(https://a.test/b.png)" and [c]'],
  ]) is(`findings.md: ${what}`, asText(line), want);

  const file = (name, ...messages) => ({ filePath: `/app/${name}`, messages });
  const lint = readLint([
    file('a.tsx', { fatal: true, message: 'Parsing error: Unexpected token\n  1 | x' }),
    file('b.jsx', { ruleId: 'jsx-a11y/alt-text', message: 'img needs alt' }, { ruleId: 'jsx-a11y/x', message: "Definition for rule 'jsx-a11y/x' not found." }, { ruleId: 'react/y', message: 'other' }),
  ], '/app');
  is('files the lint could not read, and what it found', [lint.read, lint.unread, lint.found.map((m) => m.ruleId)], [1, [{ file: 'a.tsx', why: 'Parsing error: Unexpected token' }], ['jsx-a11y/alt-text']]);
}

/* ---------- lines of the code ---------- */

async function checkSource(is) {
  const root = await mkdtemp(path.join(tmpdir(), 'floorcheck-rules-'));
  const put = async (name, ...lines) => {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), lines.join('\n'));
  };
  const placeOf = async (htmlSnippet) => {
    const finding = { htmlSnippet, sourceLocation: null };
    await mapFindingsToSource([finding], root, path.join(root, 'reports'));
    return finding.sourceLocation;
  };
  try {
    // One place and copies of it: a second work tree, a package, what a build has made, and reports of earlier scans.
    for (const folder of ['src', '.trees/two/src', 'node_modules/kit', 'dist', 'floorcheck-report', 'reports']) {
      await put(`${folder}/Menu.tsx`, 'export const Menu = () => (', '  <nav>', '    <button aria-label="Open the site menu" />', '  </nav>', ');');
    }
    await put('a-dictionary.ts', 'export default {', "  permits: 'Apply for a permit',", "  fees: 'Taxes & fees',", '};');
    await put('src/Permits.tsx', '<h2>Apply for a permit</h2>');
    for (const [what, snippet, want] of [
      ['a name that stands in one place', '<button class="icon" aria-label="Open the site menu"></button>', { file: path.join('src', 'Menu.tsx'), line: 3, confidence: 'high', via: 'aria-label' }],
      ['two places, the component before the dictionary', '<h2>Apply for a permit</h2>',
        { candidates: [{ file: path.join('src', 'Permits.tsx'), line: 1, tier: 0 }, { file: 'a-dictionary.ts', line: 2, tier: 2 }], confidence: 'low', via: 'text' }],
      ['a sign that HTML writes in another way', '<p>Taxes &amp; fees</p>', { file: 'a-dictionary.ts', line: 3, confidence: 'high', via: 'text' }],
      ['words that stand nowhere', '<p>Snow routes are in effect</p>', null],
    ]) is(what, await placeOf(snippet), want);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/* ---------- all of them ---------- */

const PARTS = {
  'description of the checks': checkDescribed,
  'plain words': checkWords,
  links: checkLinks,
  handlers: checkHandlers,
  pictures: checkPictures,
  contrast: checkContrast,
  'focus marks': checkMarks,
  causes: checkCauses,
  record: checkRecord,
  report: checkReport,
  'lines of the code': checkSource,
  'axe-core': checkAxe,
  silence: checkSilence,
  'table of criteria': checkTable,
};

/** `axe` is the axe-core module, `results` the scans of the fixture pages, `whole` whether these are all of them. Returns what does not hold, and how much was asked. */
export async function checkRules({ axe, results, whole }) {
  const problems = [];
  let asked = 0;
  for (const [name, check] of Object.entries(PARTS)) {
    const is = (what, got, want = true) => {
      asked++;
      const [g, w] = [got, want].map((x) => JSON.stringify(x));
      if (g !== w) problems.push(`${name}: ${what}: is ${g}, must be ${w}`);
    };
    const before = asked;
    try {
      await check(is, { axe, results, whole });
    } catch (err) {
      problems.push(`${name}: broke off (${err.message})`);
    }
    if (asked === before) problems.push(`${name}: asked nothing`);
  }
  return { problems, asked };
}
