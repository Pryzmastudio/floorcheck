// The 55 success criteria of WCAG 2.2, level A and AA, one line each.
//
// Every line gets exactly one status, decided in this order:
//   violations  findings that need no judgement
//   review      items a person must settle
//   absent      nothing on the page the criterion could apply to, with the evidence
//   clean       a check for this criterion ran, had something to look at and found nothing
//   open        no check decided it; the text says what is on the page for a person to look at
//
// "absent" says more than any other line, so it is the strict one: it has to hold
// at every width that was scanned, and it is withheld when a list could not be
// read, when a visible frame could not be looked into, or when the thing exists
// but is hidden. "clean" never means "supports": what a person still has to look
// at is named on every line. Where there is reason to doubt that this was the
// page, or all of it, neither of the two is said: what was found stands, and the
// rest is open.

import { criterion } from './criteria.mjs';
import { ofAll } from './record.mjs';

const list = (a, n = 3) => a.slice(0, n).join(', ') + (a.length > n ? ` and ${a.length - n} more` : '');
const s = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const noMedia = (f) => !f.media.length && !f.mediaFrames.length && !f.objects && !f.players && !f.mediaRequests && !f.mediaHints && !f.sound && !f.blind;
const NO_MEDIA = 'no audio or video element, no player frame, no media file requested, no script playing sound';
const silent = (f) => f.media.length > 0 && !f.mediaHints && f.media.every((m) => m.tag === 'video' && m.silent) && !f.mediaFrames.length && !f.objects && !f.sound && !f.blind;
const recorded = (f) => f.media.length > 0 && !f.mediaHints && f.media.every((m) => typeof m.duration === 'number') && !f.mediaFrames.length && !f.objects && !f.sound && !f.blind;
const media = (more = () => null) => ({
  absent: (f) => (noMedia(f) ? `${NO_MEDIA}${f.mediaLinks ? ` (${s(f.mediaLinks, 'link')} to media elsewhere)` : ''}` : more(f)),
  note: (f) => {
    const n = (tag) => f.media.filter((m) => m.tag === tag).length;
    return [n('video') && `${s(n('video'), 'video')}${f.media.every((m) => m.tag !== 'video' || m.muted) ? ', muted and without controls' : ''}`, n('audio') && s(n('audio'), 'audio element'), f.mediaFrames.length && `player from ${list(f.mediaFrames)}`, f.objects && s(f.objects, 'embedded object'), f.mediaHints && s(f.mediaHints, 'player that is not loaded yet', 'players that are not loaded yet'),
      !f.media.length && !f.mediaFrames.length && (f.sound || f.players) && 'a script that can play sound'].filter(Boolean).join(', ') || null;
  },
});
const noTrack = (f) => (silent(f) ? `${s(f.media.length, 'video')}, none with a sound track` : null);

const noField = { absent: (f) => (!f.fields && !f.blind ? 'no form field on the page' : null) };
const fieldNote = (f) => (f.entry ? `${s(f.entry, 'field')} besides the search` : f.fields ? 'only the site search takes input' : null);
const noEntry = {
  absent: (f) => (f.entry || f.blind ? null : f.fields ? 'the only input on the page is the site search' : 'no form field on the page'),
  note: fieldNote,
};
// The last page of a shop has no field, only "Place order": for 3.3.4 the buttons count as well.
const noCommit = {
  absent: (f) => (!f.entry && !f.commits && !f.blind ? `${f.fields ? 'the only input on the page is the site search' : 'no form field on the page'}, and no form or button that orders, pays, sends or deletes` : null),
  note: (f) => [fieldNote(f), f.commits && s(f.commits, 'form or button that may commit the visitor', 'forms or buttons that may commit the visitor')].filter(Boolean).join(', ') || null,
};
// W3C names one case for 3.3.7 on a page with nothing but a search: the results page should keep the term in the field.
const noRepeat = { absent: (f) => (f.results ? null : noEntry.absent(f)), note: (f) => (f.results && f.fields ? 'a page of search results: is the term still in the field?' : fieldNote(f)) };
const walked = (text, nothing = null, none = () => null) => ({
  probe: (p) => (!p.walk?.complete ? null : p.walk.stops ? text(p.walk) : nothing),
  idle: (p) => (!p.walk ? 'the Tab walk did not run' : !p.walk.complete ? `Tab walked ${s(p.walk.stops, 'stop')} and did not reach everything`
    : p.walk.stops ? none(p.walk) : 'nothing on the page takes the keyboard'),
});
// Stops at which nobody compared anything are no part of a "nothing found".
const joined = (parts) => parts.filter(Boolean).join('; ');
const notCompared = (w) => [
  w.marks?.under && `${w.marks.under} under a layer not judged`,
  w.unseen && `${s(w.unseen, 'hidden control')} with something drawn in ${w.unseen === 1 ? 'its' : 'their'} place, whose mark was not measured`,
  w.inFrames && `${w.inFrames} in embedded pages not looked at`,
  w.players && `${s(w.players, 'player')} not looked at`,
];
const compared = {
  probe: (p) => (p.consistency?.pages?.length ? `compared with ${s(p.consistency.pages.length, 'other page')} of the site` : null),
  idle: () => 'no other page of the site was there to compare with',
};
const noDrag = (f) => f.pointer && !f.pointer.drags && !f.pointer.mayDrag && !f.widgets.length && !f.blind;
const widgetNote = (f) => [f.widgets.length && list(f.widgets), f.pointer?.drags && s(f.pointer.drags, 'swipe or drag handler'), !f.pointer?.drags && f.pointer?.mayDrag && `${s(f.pointer.mayDrag, 'handler')} for pressing down that may start a drag`].filter(Boolean).join(', ') || null;
const sameLanguage = (p) => !!p.content && p.content.words >= 50 && p.content.read === p.content.declared;
const ways = (w) => [w.search && 'site search', w.siteMap && 'site map', w.index && 'A to Z index', w.nav >= 5 && `navigation with links to ${w.nav} pages`].filter(Boolean);

/*
 * absent(f)    the evidence that there is nothing to apply the criterion to, or null
 * probe(p, f)  what the acting checks covered for it, or null when they did not run
 * idle(p)      why its check decided nothing, where the check can say it
 * note(f)      what is on the page that a person will have to look at
 * listens      absent(f) rests on the list of event handlers
 * left         what no machine decided; a function when that depends on what the checks saw
 * axe-core's rules are not named here: they come from its own tags at run time.
 */
const NOTHING = 'nothing on this page';
export const CRITERIA = [
  ['1.1.1', 'whether each text alternative says the same as the picture', {
    probe: (p) => (p.content?.withAlt ? `${s(p.content.withAlt, 'text alternative')} compared with the name of the file and the words next to it` : null),
  }],
  ['1.2.1', 'whether sound without picture, or picture without sound, has a text version', media()],
  ['1.2.2', 'whether captions exist and are right', media(noTrack)],
  ['1.2.3', 'whether what is only shown is also said or written', media(noTrack)],
  ['1.2.4', 'whether any broadcast is live and captioned', media((f) => (recorded(f) ? `${s(f.media.length, 'recording')} of a fixed length, nothing live` : noTrack(f)))],
  ['1.2.5', 'whether videos carry an audio description', media(noTrack)],
  ['1.3.1', 'whether what looks like a list, a table or a group is marked up as one', {
    probe: (p) => (p.content ? `text set like a heading looked for, next to ${s(p.content.headings, 'real one')}` : null),
  }],
  ['1.3.2', 'whether the page still makes sense read in the order of the code', {
    probe: (p, f) => (f?.order?.looked && !f.order.differ.length ? `the order in the code is the order on screen in all ${s(f.order.looked, 'place')} compared` : null),
    note: (f) => (f.order?.differ.length ? `the order on screen is not the order in the code in ${f.order.differ.length} of ${s(f.order.looked, 'place')}: ${list(f.order.differ.map((x) => `\`${x}\``))}` : null),
  }],
  ['1.3.3', 'whether any instruction relies on place, colour, shape or sound alone', {}],
  ['1.3.4', NOTHING, { probe: (p) => (p.orientation ? `the page turned ${p.orientation}` : null) }],
  ['1.3.5', 'whether every field about the visitor names its purpose; the scan only checks the values that are there', noEntry],
  ['1.4.1', 'whether colour is the only sign anywhere: links in text, states, charts, required fields, errors', {}],
  ['1.4.2', 'whether anything plays sound by itself for more than 3 seconds', media(noTrack)],
  ['1.4.3', (p) => `text over pictures, ${p.states ? 'menus and panels that were closed' : 'states on hover and focus'}${p.dark ? '' : ', dark mode'}`, {
    probe: (p) => [p.states?.kinds && `${s(p.states.kinds, 'kind')} of link and button read under the pointer and with focus as well`,
      p.dark && (p.dark.changed ? 'the text read in the dark theme too' : 'no dark theme that follows the setting of the computer')].filter(Boolean).join('; ') || null,
  }],
  ['1.4.4', 'the page at 200% zoom', {}],
  ['1.4.5', 'whether any picture of text could be real text', {
    absent: (f) => (f.pictures === 0 && !f.blind ? 'no picture on the page' : null),
    probe: (p) => (p.pictureText ? `text recognition over ${s(p.pictureText, 'picture')}: ${p.wordy?.length ? `six words or more in ${list(p.wordy.map((w) => `\`${w}\``))}` : 'none holds six words or more'}` : null),
  }],
  ['1.4.10', 'pictures and controls cut off or lying over each other at 320 px', { probe: (p) => (p.narrow ? 'the page laid out 320 px wide, and its text measured at the right and the lower edge of the boxes' : null) }],
  ['1.4.11', 'borders of fields and buttons, icons, charts', walked((w) => w.marks?.measured && `${s(w.marks.kinds, 'kind')} of focus mark measured against the ground`)],
  ['1.4.12', 'menus and panels that were closed', { probe: (p) => (p.textRuns ? `spacing added, ${s(p.textRuns, 'run')} of text measured` : null) }],
  ['1.4.13', 'content shown on focus, and what a script brings up only after a while', {
    probe: (p) => (p.hover?.tried ? `the pointer moved onto ${ofAll(p.hover.tried, p.hover.found, 'place')} where something may come up${
      p.hover.stayedOpen ? `; ${s(p.hover.stayedOpen, 'panel')} stayed open when it left, so whether the keyboard opens the same was not tried` : ''}` : null),
    idle: (p) => p.hover && 'no place found where something comes up under the pointer',
  }],
  ['2.1.1', 'whether everything a mouse can do also works from the keyboard', walked((w) => `Tab walked ${s(w.stops, 'stop')}`)],
  ['2.1.2', 'widgets that were closed during the walk', walked((w) => `Tab walked ${s(w.stops, 'stop')} and came full circle`, 'nothing on the page takes the keyboard, so nothing can hold it')],
  ['2.1.4', 'press letters and symbols with focus on the page: does anything happen?', {
    listens: true,
    absent: (f) => (f.keys === 0 && !f.blind ? 'no key handler on the page as a whole' : null),
    probe: (p, f) => (f?.keys && !f.letters ? `${s(f.keys, 'page-wide key handler')} read, none compares with a letter, digit or symbol in its own code` : null),
    note: (f) => (f.letters ? s(f.letters, 'key handler that compares with a letter, digit or symbol', 'key handlers that compare with a letter, digit or symbol') : null),
  }],
  ['2.2.1', 'whether a session, a form or a step runs out of time; ask the owner', {}],
  ['2.2.2', 'slow carousels, and pictures that move', { probe: (p) => (p.watchedMs ? `the page watched for ${Math.round(p.watchedMs / 1000)} s` : null) }],
  ['2.3.1', 'video, canvas and anything that starts later', { absent: (f, p) => (f.moving === 0 && !f.blind && p.still ? 'nothing on the page moves: no video, canvas, animated picture or running animation, no change while it was watched' : null) }],
  ['2.4.1', 'whether the skip link really moves focus', {}],
  ['2.4.2', 'whether the title describes the page', {}],
  ['2.4.3', 'whether the order makes sense, and where focus goes when a menu or dialog opens', walked((w) => `order of ${s(w.stops, 'Tab stop')} recorded`)],
  ['2.4.4', 'whether each link says where it goes', {}],
  ['2.4.5', 'whether two of the ways reach every page', { probe: (p, f) => { const w = f ? ways(f.ways) : []; return w.length > 1 ? `ways found: ${w.join(', ')}` : null; } }],
  ['2.4.6', 'whether headings and labels say what follows', {}],
  ['2.4.7', (p) => joined([
    p.walk?.marks?.measured ? 'menus and panels that were closed during the walk' : 'whether the focus mark is strong enough to see',
    p.walk?.marks?.under && 'what lay under a layer: close it and press Tab again', p.walk?.inFrames && 'embedded pages',
  ]), walked((w) => (w.compared || w.carets) && joined([
    `${w.compared < w.stops ? `${w.compared} of ` : ''}${s(w.stops, 'stop')} compared with and without focus`,
    w.carets && `${s(w.carets, 'text field')} marked by ${w.carets === 1 ? 'its' : 'their'} caret`, ...notCompared(w),
  ]), null, (w) => joined([`none of ${s(w.stops, 'stop')} compared with and without focus`, ...notCompared(w)]))],
  ['2.4.11', (p) => joined(['layers a visitor opens', p.walk?.inFrames && 'embedded pages']), walked((w) => w.stops > w.inFrames && joined([
    `${s(w.stops - w.inFrames, 'stop')} checked against fixed and sticky layers${w.coversLeft ? `, ${w.coversLeft} of them not settled` : ''}`,
    w.inFrames && `${w.inFrames} in embedded pages not looked at`,
  ]), null, (w) => `${s(w.stops, 'stop')}, all in embedded pages, which were not looked at`)],
  ['2.5.1', 'whether everything a swipe or pinch does can be done with single taps', { listens: true, absent: (f) => (noDrag(f) ? 'no script follows the pointer or a finger, no known map, slider or carousel' : null), note: widgetNote }],
  ['2.5.2', 'press on a control, move off it, release: nothing should happen', { listens: true, absent: (f) => (f.pointer && !f.pointer.downs && !f.blind ? 'no handler reacts to pressing down, so every action waits for release' : null), note: (f) => (f.pointer?.downs ? s(f.pointer.downs, 'handler that reacts to pressing down', 'handlers that react to pressing down') : null) }],
  ['2.5.3', 'buttons that are only a picture with words in it', {
    probe: (p) => (p.labels ? (p.labels.both ? `names compared with the words shown on the controls${p.labels.cleared ? `, ${s(p.labels.cleared, 'card')} named by its title` : ''}` : 'no control carries both visible words and a different spoken name') : null),
  }],
  ['2.5.4', 'whether shaking or tilting does something a button cannot do', { listens: true, absent: (f) => (f.pointer && !f.pointer.motion && !f.blind ? 'no script listens to the motion sensors (devicemotion, deviceorientation)' : null) }],
  ['2.5.7', 'whether everything that can be dragged has buttons too', { listens: true, absent: (f) => (noDrag(f) ? 'no script follows the pointer or a finger, no draggable element, no slider' : null), note: widgetNote }],
  ['2.5.8', 'targets in closed menus', {}],
  ['3.1.1', (p) => (sameLanguage(p) ? NOTHING : 'whether the declared language is the real one'), {
    probe: (p) => (sameLanguage(p) ? `${p.content.words} words read: they are in the declared language, "${p.content.declared}"` : null),
  }],
  ['3.1.2', 'single words and short phrases in another language', {
    probe: (p) => (p.content?.passages ? `${s(p.content.passages, 'passage')} compared with the language declared for them` : null),
  }],
  ['3.2.1', 'changes smaller than a page load', walked((w) => `focus moved through ${s(w.stops, 'stop')} without a page load or a new window`)],
  ['3.2.2', 'change every field: does the page change under it?', { idle: () => 'no list or box found in the code that loads a page when it is changed', absent: (f) => (f.settings ? null : noField.absent(f)), note: (f) => (f.settings ? s(f.settings, 'switch or tab', 'switches or tabs') : null) }],
  ['3.2.3', 'the rest of the site', compared],
  ['3.2.4', 'icons and buttons with the same function on other pages', compared],
  ['3.2.6', 'the rest of the site', compared],
  ['3.3.1', 'send each form empty and with wrong values; the scan submits nothing', { ...noField, note: fieldNote }],
  ['3.3.2', 'whether labels say what to enter and in what form', noField],
  ['3.3.3', 'whether each error says how to fix it; the scan submits nothing', { ...noField, note: fieldNote }],
  ['3.3.4', 'whether a form that commits the visitor to money, law or data can be checked or undone', noCommit],
  ['3.3.7', 'whether a process asks for the same thing twice', noRepeat],
  ['3.3.8', 'whether signing in works with a password manager and without a puzzle', {
    absent: (f) => (!f.codes && !f.puzzles && !f.blind ? `no password field, code field or puzzle on this page${f.signIn.length ? `; signing in happens elsewhere: ${list(f.signIn, 2)}` : ''}` : null),
    note: (f) => [f.codes && s(f.codes, 'password or code field'), f.puzzles && 'a captcha script'].filter(Boolean).join(', ') || null,
  }],
  ['4.1.2', 'custom widgets with a screen reader', {}],
  ['4.1.3', 'send a form, filter a list, add to a basket: is the result announced?', { note: (f) => (f.live ? s(f.live, 'live region') : 'no live region') }],
].map(([sc, left, rules]) => ({ sc, name: criterion(sc).name, level: criterion(sc).level, left, ...rules }));

/** What a person starts from nothing with: neither axe-core nor the scanner has a check for it. */
export const UNCHECKED = new Set(['1.2.3', '1.2.4', '1.2.5', '1.3.2', '1.3.3', '2.3.1', '2.4.5', '2.4.6', '2.5.1', '2.5.2', '2.5.4', '2.5.7',
  '3.3.1', '3.3.3', '3.3.4', '3.3.7', '3.3.8', '4.1.3']);

/** What axe-core had to test for each criterion, out of the four lists it returns. A rule may belong to more than one criterion. */
export const rulesRunOf = (axe) => ['violations', 'incomplete', 'passed', 'inapplicable'].flatMap((outcome) => (axe[outcome] || []).flatMap((r) => (r.tags || [])
  .map((t) => /^wcag(\d)(\d)(\d+)$/.exec(t)).filter(Boolean).map((m) => ({ id: r.id, sc: `${m[1]}.${m[2]}.${m[3]}`, outcome: outcome === 'passed' ? 'passes' : outcome }))));

/** What the acting checks covered, taken from the per-viewport statistics of the scan. */
export function coverageOf(probes) {
  const at = Object.entries(probes || {});
  const ran = (key) => at.map(([, st]) => st[key]).filter((x) => x && !x.error);
  const motion = ran('motion')[0];
  const walks = ran('tabWalk');
  return {
    // Weakest link: one walk that did not come round leaves the question open.
    walk: walks.length ? { inFrames: 0, ...walks[0], complete: walks.every((w) => w.complete && !w.missed), coversLeft: Math.max(...walks.map((w) => w.coversLeft ?? 0)) } : null,
    textRuns: ran('textSpacing')[0]?.textRuns || 0,
    hover: ran('hover').find((h) => h.tried) ?? ran('hover')[0] ?? null,
    states: ran('states')[0] || null,
    dark: ran('darkTheme')[0] || null,
    orientation: ran('orientation').find((o) => o.turned)?.turned || null,
    watchedMs: motion?.watchedMs || 0,
    still: !!motion && motion.changing === 0 && motion.stirred === 0 && motion.animated === 0 && motion.canvases === 0 && motion.videos === 0,
    content: ran('content')[0] || null,
    consistency: ran('consistency')[0] || null,
    narrow: at.some(([vp]) => Number(vp.split('x')[0]) <= 320),
    pictureText: ran('pictureText')[0]?.read || 0,
    wordy: ran('pictureText')[0]?.wordy || [],
    labels: ran('labelInName')[0] || null,
  };
}

/** A look that failed is not a look that found nothing: what kept a line from saying "nothing here", or null. */
function outOfSight(c, facts) {
  if (!c.absent || !facts.length) return null;
  if (facts.some((f) => !f)) return 'at one of the widths the page could not be looked at';
  const blind = Math.max(...facts.map((f) => f.blind));
  if (blind) return `${s(blind, 'frame')} could not be looked into`;
  const f = c.listens ? facts.find((x) => !x.pointer) : null;
  if (!f) return null;
  return f.foreign ? `the scripts of ${s(f.foreign, 'frame')} from another site are out of reach` : 'the event handlers could not be listed';
}

/**
 * findings   the page's findings in their final bucket (violation | incomplete | advisory | ...)
 * rulesRun   [{ id, sc, outcome }] of axe-core, outcome passes | violations | incomplete | inapplicable
 * facts      what is on the page, one entry per width scanned; an entry is null when it could not be read
 * usable     false when there is a doubt about the page itself (page-check.mjs)
 */
export function criteriaTable({ findings, rulesRun = [], facts = [], probes = {}, usable = true }) {
  const seen = facts.filter(Boolean);
  const all = facts.length > 0 && seen.length === facts.length;
  return CRITERIA.map((c) => {
    const row = { sc: c.sc, name: c.name, level: c.level };
    const left = typeof c.left === 'function' ? c.left(probes) : c.left;
    // Where nothing was decided, nothing is done with.
    const unless = (whole) => (left === NOTHING ? whole : left);
    const mine = findings.filter((f) => f.sc === c.sc || f.alsoSc?.includes(c.sc));
    const inBucket = (b) => mine.filter((f) => f.bucket === b);
    const ids = (l) => list([...new Set(l.map((f) => f.id))]);
    const bad = inBucket('violation');
    const ask = inBucket('incomplete');
    if (bad.length) return { ...row, status: 'violations', text: `${s(bad.length, 'violation')}: ${ids(bad)}${ask.length ? `; ${s(ask.length, 'item')} to review: ${ids(ask)}` : ''}`, left };
    if (ask.length) return { ...row, status: 'review', text: `${s(ask.length, 'item')} to review: ${ids(ask)}`, left: unless('what is named here') };
    if (!usable) return { ...row, status: 'open', text: 'nothing is claimed: this may not have been the page, or not all of it (see the top of the report)', left: unless('all of it') };
    const why = c.absent && all ? seen.map((f) => c.absent(f, probes)) : [null];
    if (why.every(Boolean)) return { ...row, status: 'absent', text: [...new Set(why)].join('; at another width: '), left: null };
    const rules = rulesRun.filter((r) => r.sc === c.sc);
    const passed = [...new Set(rules.filter((r) => r.outcome === 'passes').map((r) => r.id))];
    const probe = c.probe ? c.probe(probes, seen[0]) : null;
    const note = c.note ? seen.map(c.note).find(Boolean) : null;
    const unseen = outOfSight(c, facts);
    const did = [passed.length ? `axe-core: ${list(passed, 4)}` : null, probe].filter(Boolean);
    if (did.length) return { ...row, status: 'clean', text: [...did, note, unseen].filter(Boolean).join('; '), left };
    const idle = c.idle?.(probes);
    const nothing = UNCHECKED.has(c.sc) ? 'no check looks at this' : 'its check found nothing to try here';
    const axe = rules.length && (rules.every((r) => r.outcome === 'inapplicable') ? 'axe-core had nothing to test' : 'what axe-core asked was settled by a second look');
    return { ...row, status: 'open', text: [axe, idle, !axe && !idle && !note && !unseen && nothing, note && `on the page: ${note}`, unseen].filter(Boolean).join('; '), left: unless('all of it') };
  });
}

const WORST = ['violations', 'review', 'open', 'clean', 'absent'];

/** One table for several pages: a criterion is only as good as its worst page, and it has "nothing to apply to" only when that is so on every page. */
export function criteriaOfPages(tables) {
  if (tables.length < 2) return tables[0] || null;
  return CRITERIA.map((c, i) => {
    const rows = tables.map((t) => t[i]);
    const status = WORST.find((w) => rows.some((r) => r.status === w));
    const same = rows.filter((r) => r.status === status);
    const texts = [...new Set(same.map((r) => r.text))];
    return {
      sc: c.sc, name: c.name, level: c.level, status,
      text: `${same.length === rows.length ? `all ${rows.length} pages` : `${same.length} of ${rows.length} pages`}: ${list(texts, 2)}`,
      left: [...new Set(same.map((r) => r.left).filter(Boolean))].join('; ') || null,
    };
  });
}

export const STATUS = { violations: 'Violations', review: 'To review', absent: 'Nothing here to apply it to', clean: 'Checked, no failure found', open: 'Not decided by the scan' };

/** The sentence above the table: how many lines ended where, and what the table is not. */
export function criteriaIntro(rows) {
  const n = (status) => rows.filter((r) => r.status === status).length;
  return `${n('violations')} with violations, ${n('review')} with items to review, ${n('clean')} checked with no failure found, ${n('absent')} with nothing on this page to apply them to, ${n('open')} not decided by the scan. `
    + 'The table speaks of the page as it loaded: what opens or loads later was not seen. "Checked, no failure found" is not "Supports": only a person can say that, after the last column is done.';
}

export function criteriaMarkdown(rows) {
  const cell = (t) => String(t ?? '-').replace(/\|/g, '/').replace(/\s+/g, ' ');
  return [
    '### All 55 criteria (A and AA)', '',
    criteriaIntro(rows), '',
    '| Criterion | Level | Result | What the scan saw | Left for a person |', '|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.sc} ${r.name} | ${r.level} | ${STATUS[r.status]} | ${cell(r.text)} | ${cell(r.left)} |`), '',
  ].join('\n');
}
