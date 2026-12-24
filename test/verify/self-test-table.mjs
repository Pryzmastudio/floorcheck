// The table of criteria and the facts under it, tested without a browser. Above
// all: when "nothing here to apply it to" must not be said, because that is the
// one line of the table a reader will not look into again.

import { CRITERIA, UNCHECKED, coverageOf, criteriaMarkdown, criteriaOfPages, criteriaTable } from '../../src/lib/criteria-table.mjs';
import { factsOf } from '../../src/lib/page-facts.mjs';

/* ---------- a page with nothing on it, as the browser hands it over ---------- */

const main = (more = {}) => ({
  media: [], objects: [], mediaFrames: [], mediaLinks: [], mediaHints: 0, fields: [], commits: 0, settings: 0, puzzles: 0, signIn: [],
  draggable: 0, maps: 0, carousels: 0, canvas: 0, live: 0, headings: 0, pictures: 0, running: 0,
  ways: { search: false, siteMap: false, index: false, nav: 0 }, ...more,
});
const page = (more = {}) => factsOf({
  url: 'https://a.example/', main: main(), frames: [], handlers: [], pictures: { moving: [], unread: 0 },
  heard: { players: [], requests: 0, sound: 0 }, order: { looked: 3, differ: [] }, ...more,
});
const onPage = (more) => page({ main: main(more) });
const frame = (more = {}) => ({ url: 'https://x.example/', visible: true, facts: null, ...more });

const PROBES = coverageOf({
  '1280x800': {
    tabWalk: { stops: 9, complete: true }, textSpacing: { textRuns: 5 }, hover: { tried: 2 }, orientation: { skipped: 'wide' },
    motion: { watchedMs: 8500, changing: 0, stirred: 0, animated: 0, canvases: 0, videos: 0 }, consistency: { pages: ['a', 'b'] },
  },
  '390x844': { orientation: { turned: '844x390' }, tabWalk: { stops: 9, complete: true } },
  '320x512': {},
});
const RULES = [{ id: 'document-title', sc: '2.4.2', outcome: 'passes' }, { id: 'video-caption', sc: '1.2.2', outcome: 'inapplicable' }];
const table = (facts, more = {}) => criteriaTable({ findings: [], rulesRun: RULES, facts: Array.isArray(facts) ? facts : [facts], probes: PROBES, ...more });
const lines = (rows) => Object.fromEntries(rows.map((r) => [r.sc, r]));
const absent = (rows) => rows.filter((r) => r.status === 'absent').map((r) => r.sc);

/* ---------- groups of lines that go together ---------- */

const MEDIA = ['1.2.1', '1.2.2', '1.2.3', '1.2.4', '1.2.5', '1.4.2'];
const POINTER = ['2.5.1', '2.5.2', '2.5.4', '2.5.7'];
const DRAG = ['2.5.1', '2.5.7'];
const FORM = ['1.3.5', '3.2.2', '3.3.1', '3.3.2', '3.3.3', '3.3.4', '3.3.7'];
const EMPTY = [...MEDIA.slice(0, 5), '1.3.5', '1.4.2', '1.4.5', '2.1.4', '2.3.1', ...POINTER, '3.2.2', '3.3.1', '3.3.2', '3.3.3', '3.3.4', '3.3.7', '3.3.8'];
const except = (list, ...out) => list.filter((sc) => !out.includes(sc));

const sound = { tag: 'audio', duration: 3, audioBytes: 0, videoBytes: 0 };
const film = (video, heard = {}) => page({
  main: main({ media: [{ tag: 'video', duration: 60, audioBytes: 10, videoBytes: 10, ...video }] }),
  heard: { players: [{ kVideoTracks: '[{}]', kAudioTracks: '[{}]' }], requests: 1, sound: 0, ...heard },
});
const field = (more) => ({ type: 'text', role: null, name: 'x', autocomplete: null, label: '', ...more });
const withField = (more) => onPage({ fields: [field(more)] });
const search = (url) => page({ url, main: main({ fields: [field({ type: 'search', name: 'q' })] }) });
const on = (type, tag, src = 'function () { go(); }', sel) => ({ type, src, el: { tag, sel } });
const listening = (...handlers) => page({ handlers });
const letter = "(e) => { if (e.key === 'n') next(); }";
const escape = "(e) => { if (e.key === 'Escape') close(); }";

// What is on the page, the lines that must no longer say "nothing here", and lines that still may.
const PAGES = [
  // sound and video
  ['sound at one of two widths', [page(), onPage({ media: [sound] })], except(MEDIA, '1.2.4'), FORM],
  ['a player made by a script', page({ heard: { players: [{}], requests: 0, sound: 0 } }), MEDIA],
  ['a player that waits for a click', onPage({ mediaHints: 1 }), MEDIA, FORM],
  ['a silent video next to a player that waits', page({
    main: main({ mediaHints: 1, media: [{ tag: 'video', duration: 60, audioBytes: 0, videoBytes: 10 }] }),
    heard: { players: [{ kVideoTracks: '[{}]', kAudioTracks: '[]' }], requests: 1, sound: 0 },
  }), MEDIA],
  ['a script that can play sound', page({ heard: { players: [], requests: 0, sound: 1 } }), MEDIA],
  ['a media file requested', page({ heard: { players: [], requests: 1, sound: 0 } }), MEDIA],
  ['a player in a frame', page({ main: main({ mediaFrames: ['https://www.youtube.com/embed/x'] }), frames: [frame({ url: 'https://www.youtube.com/embed/x' })] }), MEDIA],
  ['a video with sound', film({}), [...except(MEDIA, '1.2.4'), '2.3.1'], ['1.2.4']],
  ['a video of unknown length', film({ duration: null }), MEDIA],
  ['a video of which no byte is sound', film({ audioBytes: 0 }), ['1.2.1', '2.3.1'], except(MEDIA, '1.2.1')],
  ['a video that has not begun, without a sound track', film({ audioBytes: 0, videoBytes: 0 }, { players: [{ kVideoTracks: '[{}]', kAudioTracks: '[]' }] }), ['1.2.1'], ['1.2.2', '1.4.2']],
  ['a video that has not begun, nothing known', film({ audioBytes: 0, videoBytes: 0 }, { players: [] }), except(MEDIA, '1.2.4')],
  ['a silent video next to a script that can play sound', film({ audioBytes: 0 }, { sound: 1 }), MEDIA],
  // frames
  ['a frame nobody could look into', page({ frames: [frame()] }), [...MEDIA, ...POINTER, ...FORM, '2.1.4', '2.3.1', '3.3.8']],
  ['a frame of no size', page({ frames: [frame({ visible: false })] }), [], [...MEDIA, ...POINTER, '2.1.4']],
  ['a frame of another site', page({ frames: [frame({ facts: main() })] }), [...POINTER, '2.1.4'], [...MEDIA, ...FORM]],
  ['a field inside a frame', page({ frames: [frame({ url: 'https://a.example/f', facts: main({ fields: [field({ name: 'surname' })] }) })] }), FORM, MEDIA],
  ['"Delete account" inside a frame', page({ frames: [frame({ url: 'https://a.example/f', facts: main({ commits: 1 }) })] }), ['3.3.4'], ['3.3.7']],
  // forms
  ['the search of the site', withField({ name: 's' }), ['3.2.2', '3.3.1', '3.3.2', '3.3.3'], ['1.3.5', '3.3.4', '3.3.7', '3.3.8']],
  ['a search known by its label', withField({ label: 'Search the site' }), ['3.3.1'], ['1.3.5', '3.3.7']],
  ['"Place order" and no field', onPage({ commits: 1 }), ['3.3.4'], ['1.3.5', '3.3.1', '3.3.7']],
  ['a button that switches something', onPage({ settings: 2 }), ['3.2.2'], ['3.3.1', '3.3.4']],
  ['a field for the surname', withField({ name: 'surname' }), FORM, ['3.3.8']],
  ...['?q=snow', 'search/node', '?s=snow', 'szukaj?x=1'].map((at) => [`results of a search at /${at}`, search(`https://a.example/${at}`), ['3.3.7'], ['1.3.5', '3.3.4']]),
  ...['?page=2', 'research/', '?q='].map((at) => [`no results of a search at /${at}`, search(`https://a.example/${at}`), [], ['1.3.5', '3.3.4', '3.3.7']]),
  // signing in
  ['a password', withField({ type: 'password' }), ['3.3.8', ...FORM]],
  ['a code sent to the phone', withField({ autocomplete: 'one-time-code' }), ['3.3.8']],
  ['a password on show, by its autocomplete', withField({ autocomplete: 'section-login current-password' }), ['3.3.8']],
  ...['password', 'user[pwd]', 'login-pin', 'haslo', 'contrasena'].map((name) => [`a password on show, named ${name}`, withField({ name }), ['3.3.8']]),
  ...['Password', 'Hasło do konta', 'Contraseña', 'Mot de passe', 'Ваш пароль', 'Verification code'].map((label) => [`a password on show, labelled "${label}"`, withField({ label }), ['3.3.8']]),
  ...[{ name: 'passenger' }, { name: 'shipping' }, { name: 'opinion' }, { label: 'Postal code' }, { label: 'Passport number' }, { name: 'compass' }]
    .map((more) => [`"${Object.values(more)[0]}" is no password`, withField(more), [], ['3.3.8']]),
  ['a captcha', onPage({ puzzles: 1 }), ['3.3.8']],
  // keys
  ['Escape on the document', listening(on('keydown', '#document', escape)), ['2.1.4'], POINTER],
  ['a letter on one field', listening(on('keydown', 'input', letter)), [], ['2.1.4']],
  ['a letter on a box', listening(on('keydown', 'div', letter)), ['2.1.4']],
  ['arrow keys on a box', listening(on('keydown', 'div', "(e) => { if (e.key === 'ArrowDown') next(); }")), [], ['2.1.4']],
  // pointer
  ['scripts that could not be listed', page({ handlers: null }), [...POINTER, '2.1.4'], MEDIA],
  ['a swipe', listening(on('touchstart', 'div', undefined, '#a'), on('touchmove', 'div', undefined, '#a')), [...DRAG, '2.5.2'], ['2.5.4']],
  ['a pointer that is only followed', listening(on('mousemove', '#document')), [], POINTER],
  ['a press and a move on one element', listening(on('mousedown', 'div', undefined, '#a'), on('mousemove', 'div', undefined, '#a')), [...DRAG, '2.5.2']],
  ['a press on a box, its code out of sight', listening(on('mousedown', 'div', 'function (t) { return e._mouseDown(t); }')), [...DRAG, '2.5.2'], ['2.5.4']],
  ['a press on a button', listening(on('pointerdown', 'button', '() => load()')), ['2.5.2'], DRAG],
  ['a press on a button that asks where the pointer is', listening(on('pointerdown', 'button', '(e) => { x = e.clientX; }')), [...DRAG, '2.5.2']],
  ['a press that begins to follow the pointer', listening(on('mousedown', '#document', "(e) => { document.addEventListener('mousemove', go); }")), [...DRAG, '2.5.2']],
  ['a counter of clicks', listening(on('mousedown', '#document', 'function a(g) { c(g.target || g.srcElement || {}); }')), ['2.5.2'], DRAG],
  ['a menu that slides open', listening(on('touchstart', 'a', "() => { $('ul').slideToggle(); }")), ['2.5.2'], DRAG],
  ['a press handed down to boxes', listening({ ...on('mousedown', '#document'), selector: '.card', targets: [{ tag: 'div', sel: 'div.card' }] }), DRAG],
  ['the root of a framework', listening(...['mousedown', 'touchmove', 'keydown', 'deviceorientation'].map((type) => ({ ...on(type, '#document'), root: true }))), [], [...POINTER, '2.1.4']],
  ['dragging only switched off', listening(on('dragstart', 'img', 'function (e) { e.preventDefault(); }')), [], POINTER],
  ['tilting', listening(on('deviceorientation', '#window')), ['2.5.4'], [...DRAG, '2.5.2']],
  ['a map', onPage({ maps: 1 }), DRAG, ['2.5.2']],
  // things that move
  ['a canvas', onPage({ canvas: 1 }), ['2.3.1']],
  ['a picture that moves', page({ pictures: { moving: [{}], unread: 0 } }), ['2.3.1']],
  ['a picture that could not be read', page({ pictures: { moving: [], unread: 1 } }), ['2.3.1']],
  ['pictures that could not be listed', page({ pictures: null }), ['2.3.1']],
];

const twoFrames = [frame({ facts: main() }), frame({ facts: main() })];
// What is on the page, a line of the table, how it ends and what it says.
const SAYS = [
  ['a frame nobody could look into', page({ frames: [frame()] }), '3.3.8', 'open', /^1 frame could not be looked into$/],
  ['frames of another site', page({ frames: twoFrames }), '2.5.7', 'open', /^the scripts of 2 frames from another site are out of reach$/],
  ['scripts that could not be listed', page({ handlers: null }), '2.5.4', 'open', /^the event handlers could not be listed$/],
  ['scripts that could not be listed, for a line that needs none', page({ handlers: null }), '3.3.8', 'absent', /^no password field/],
  ['one width that could not be looked at', [page(), null], '2.5.4', 'open', /^at one of the widths the page could not be looked at$/],
  ['a carousel next to a frame of another site', page({ main: main({ carousels: 1 }), frames: twoFrames.slice(1) }), '2.5.7', 'open', /^on the page: 1 carousel; the scripts of 1 frame from another site/],
  ['different reasons at two widths', [page(), onPage({ media: [sound] })], '1.2.4', 'absent', /at another width: 1 recording/],
  ['a player that waits for a click', onPage({ mediaHints: 1 }), '1.2.2', 'open', /not loaded yet/],
  ['a muted loop', onPage({ media: [{ tag: 'video', duration: null, audioBytes: 0, videoBytes: 0, muted: true }] }), '1.2.2', 'open', /on the page: 1 video, muted and without controls/],
  ['a video with controls', onPage({ media: [{ tag: 'video', duration: null, audioBytes: 0, videoBytes: 0, muted: false }] }), '1.2.2', 'open', /on the page: 1 video(?!, muted)/],
  ['"Place order"', onPage({ commits: 1 }), '3.3.4', 'open', /1 form or button that may commit the visitor$/],
  ['only Escape', listening(on('keydown', '#document', escape)), '2.1.4', 'clean', /^1 page-wide key handler read, none compares with a letter/],
  ...['div', '#document', '#window'].map((tag) => [`a letter on ${tag}`, listening(on('keydown', '#document', escape), on('keydown', tag, letter)), '2.1.4', 'open', /^on the page: 1 key handler that compares with a letter/]),
  ['the same order everywhere', page(), '1.3.2', 'clean', /in all 3 places/],
  ['another order somewhere', page({ order: { looked: 3, differ: ['div.a'] } }), '1.3.2', 'open', /1 of 3 places: `div\.a`/],
  ['nothing to compare the order of', page({ order: { looked: 0, differ: [] } }), '1.3.2', 'open', /^no check looks at this$/],
  ['nothing on the page', page(), '2.4.2', 'clean', /^axe-core: document-title$/],
  ['nothing for axe-core to test', film({}), '1.2.2', 'open', /^axe-core had nothing to test/],
  ['a page that was not looked at', [], '2.5.4', 'open', /^no check looks at this$/],
];

const finding = (sc, bucket, level = 'A', more = {}) => ({ sc, bucket, level, id: 'x', ...more });
// Findings, a line of the table and how it ends.
const DECIDED = [
  ['a violation and an item for review', [finding('2.5.4', 'violation'), finding('2.5.4', 'incomplete')], '2.5.4', 'violations'],
  ['an item for review where nothing would apply', [finding('2.1.4', 'incomplete')], '2.1.4', 'review'],
  ['a best practice', [finding('2.4.4', 'advisory', null)], '2.4.4', 'open'],
  ['a finding that was cleared', [finding('1.4.3', 'cleared')], '1.4.3', 'open'],
  ['a rule of two criteria, the first', [finding('2.4.4', 'violation', 'A', { alsoSc: ['4.1.2'] })], '2.4.4', 'violations'],
  ['a rule of two criteria, the second', [finding('2.4.4', 'violation', 'A', { alsoSc: ['4.1.2'] })], '4.1.2', 'violations'],
];

function checkPages(is) {
  const plain = table(page());
  const withFilm = table(film({}));
  const withBug = table(page(), { findings: [finding('2.4.2', 'violation')] });
  const over = (...tables) => lines(criteriaOfPages(tables));
  is('no page, no table', criteriaOfPages([]), null);
  is('one page keeps its own table', over(plain)['1.2.2'].text, lines(plain)['1.2.2'].text);
  is('nothing to apply to on both pages', over(plain, plain)['1.2.2'].status, 'absent');
  is('nothing to apply to on one of two pages', over(plain, withFilm)['1.2.2'].status, 'open');
  is('a violation on one of three pages', [over(plain, withBug, plain)['2.4.2'].status, over(plain, withBug, plain)['2.4.2'].text], ['violations', '1 of 3 pages: 1 violation: x']);
  is('lines of the table for several pages', Object.keys(over(plain, withFilm)).length, 55);
}

/** `is` compares what came out with what must come out, and keeps count. */
export function checkTable(is) {
  is('criteria, level A, level AA', [LINES('A').length + LINES('AA').length, LINES('A').length, LINES('AA').length], [55, 31, 24]);
  is('lines that say "nothing here" on an empty page', absent(table(page())), EMPTY);
  is('the same without facts', [absent(table([null])), absent(table([]))], [[], []]);
  is('the same when one width could not be read', absent(table([page(), null])), []);
  for (const [what, facts, gone, still = []] of PAGES) {
    const said = absent(table(facts));
    is(`${what}: lines that say "nothing here" and must not`, gone.filter((sc) => said.includes(sc)), []);
    is(`${what}: lines that could say "nothing here" and do not`, still.filter((sc) => !said.includes(sc)), []);
  }
  for (const [what, facts, sc, status, text] of SAYS) {
    const line = lines(table(facts))[sc];
    is(`${what}: ${sc} is ${status} and says "${line.text}"`, line.status === status && text.test(line.text));
  }
  is('something changed while the page was watched', absent(table(page(), { probes: { ...PROBES, still: false } })).includes('2.3.1'), false);

  for (const [what, findings, sc, status] of DECIDED) is(`${what}: ${sc}`, lines(table(page(), { findings }))[sc].status, status);
  const doubted = table(page(), { usable: false, findings: [finding('1.1.1', 'violation'), finding('2.4.4', 'incomplete')] });
  is('a page there is a doubt about: what was found stays, nothing else is claimed', [...new Set(doubted.filter((r) => !['1.1.1', '2.4.4'].includes(r.sc)).map((r) => r.status)), lines(doubted)['1.1.1'].status, lines(doubted)['2.4.4'].status], ['open', 'violations', 'review']);

  const walked = (walk) => lines(table(page(), { probes: coverageOf({ '1280x800': { tabWalk: { stops: 9, complete: true } }, '320x512': { tabWalk: walk } }) }));
  is('a walk that did not come round', walked({ stops: 50, complete: false })['2.1.2'].status, 'open');
  is('a walk that left stops out', walked({ stops: 50, complete: true, missed: 3 })['2.1.2'].status, 'open');
  is('a walk that broke off at one width', walked({ error: 'x' })['2.1.2'].status, 'clean');
  const nothing = lines(table(page(), { probes: coverageOf({ '1280x800': { tabWalk: { stops: 0, complete: true } } }) }));
  is('a page without anything to press', [nothing['2.1.2'].status, nothing['2.4.7'].status], ['clean', 'open']);

  const missed = lines(table(page(), { probes: coverageOf({ '1280x800': { tabWalk: { stops: 50, complete: true, missed: 3 } } }) }));
  is('a walk that left stops out says so, and not that nobody looked', ['1.4.11', '2.1.2', '2.4.3', '2.4.7', '2.4.11', '3.2.1'].map((sc) => missed[sc].text), Array(6).fill('Tab walked 50 stops and did not reach everything'));
  const looked = (st, facts = page()) => lines(table(facts, { probes: coverageOf({ '1280x800': st }) }));
  is('a page without a place for the pointer', [looked({ hover: { tried: 0, found: 0 } })['1.4.13'].status, looked({ hover: { tried: 0, found: 0 } })['1.4.13'].text], ['open', 'no place found where something comes up under the pointer']);
  is('a site with one page', looked({ consistency: { pages: [] } })['3.2.3'].text, 'no other page of the site was there to compare with');
  is('a field that changes nothing', looked({}, withField({}))['3.2.2'].text, 'no list or box found in the code that loads a page when it is changed');
  is('pictures too small to read', looked({}, onPage({ pictures: 2 }))['1.4.5'].text, 'its check found nothing to try here');
  is('stops that were not compared are not claimed', [looked({ tabWalk: { stops: 9, compared: 5, complete: true } }), looked({ tabWalk: { stops: 9, compared: 9, complete: true } })].map((l) => l['2.4.7'].text.split(';')[0]),
    ['5 of 9 stops compared with and without focus', '9 stops compared with and without focus']);
  const stops = (walk) => looked({ tabWalk: { complete: true, compared: 0, ...walk } });
  const says = (sc, walk) => [stops(walk)[sc].status, stops(walk)[sc].text];
  is('stops nobody compared are named with the reason', says('2.4.7', { stops: 30, compared: 9, carets: 2, unseen: 1, inFrames: 15, players: 1, marks: { under: 2 } }), ['clean',
    '9 of 30 stops compared with and without focus; 2 text fields marked by their caret; 2 under a layer not judged; '
    + '1 hidden control with something drawn in its place, whose mark was not measured; 15 in embedded pages not looked at; 1 player not looked at']);
  is('nothing compared is no pass', says('2.4.7', { stops: 10, inFrames: 2, marks: { under: 8 } }), ['open',
    'none of 10 stops compared with and without focus; 8 under a layer not judged; 2 in embedded pages not looked at']);
  is('a page with nothing but text fields', says('2.4.7', { stops: 1, carets: 1 }), ['clean', '0 of 1 stop compared with and without focus; 1 text field marked by its caret']);
  is('stops in embedded pages were not held against the layers', [says('2.4.11', { stops: 19, inFrames: 15 }), says('2.4.11', { stops: 3, inFrames: 3 })],
    [['clean', '4 stops checked against fixed and sticky layers; 15 in embedded pages not looked at'], ['open', '3 stops, all in embedded pages, which were not looked at']]);
  is('what is left for a person at the focus marks', ['2.4.7', '2.4.11'].map((sc) => stops({ stops: 9, compared: 4, inFrames: 3, marks: { measured: 1, under: 2 } })[sc].left),
    ['menus and panels that were closed during the walk; what lay under a layer: close it and press Tab again; embedded pages', 'layers a visitor opens; embedded pages']);
  is('stops under a layer that were not settled are not claimed', walked({ stops: 9, complete: true, coversLeft: 2 })['2.4.11'].text.split(';')[0], '9 stops checked against fixed and sticky layers, 2 of them not settled');
  is('criteria nobody has a check for', UNCHECKED.size, 18);
  is('a line that decided nothing leaves something for a person', [lines(doubted)['1.3.4'].left, looked({})['1.3.4'].left, lines(table(page(), { findings: [finding('1.3.4', 'incomplete', 'AA')] }))['1.3.4'].left, lines(table(page()))['1.3.4'].left],
    ['all of it', 'all of it', 'what is named here', 'nothing on this page']);

  is('every line but "nothing here" says what is left for a person', [table(page()), table(film({})), table([])].every((rows) => rows.every((r) => (r.status === 'absent') === (r.left === null))));
  is('rows of the table in findings.md', criteriaMarkdown(table(page())).split('\n').filter((l) => /^\| \d/.test(l) && l.split('|').length === 7).length, 55);
  checkPages(is);
}

const LINES = (level) => CRITERIA.filter((c) => c.level === level);
