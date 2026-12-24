// What is on the page, and what its scripts listen to.
//
// Two uses. The table of criteria needs to know whether there is anything a
// criterion could apply to: no audio or video, no form field, no motion sensor.
// And one check comes out of the event handlers themselves:
//
// character-key-shortcut (flag, 2.1.4)
//   A key handler on the page as a whole whose own code compares the key with a
//   letter, a digit or a symbol, with no Ctrl, Alt or Meta asked for. Someone who
//   dictates, or whose hand hits the wrong key, sets it off. A flag because the
//   page may offer a way to turn the shortcut off or change it, and because code
//   further on may still ignore the key.
//
// Everything here is passive. Handlers are listed through the debugging protocol,
// media players and sound are reported by the browser, picture bytes come out of
// its cache. A list that could not be read is never treated as an empty list:
// whatever rests on it stays unknown.

import { readFile } from 'node:fs/promises';

import { toFindings, checkError } from './extra-checks.mjs';
import { collectHandlers } from './handlers.mjs';
import { movingPictures } from './moving-pictures.mjs';
import { inPdfViewer } from './pdf.mjs';

let source = null;
const FRAME_TIMEOUT_MS = 4000;
const MAX_FRAMES = 25;

/** Before the page opens: from here on the browser reports every player, every sound context and every media request. */
export async function armFacts(context, page) {
  const cdp = await context.newCDPSession(page);
  const players = new Map();
  const requests = new Set();
  const heard = { players, requests, sound: 0 };
  cdp.on('Media.playersCreated', (e) => { for (const x of e.players) players.set(typeof x === 'string' ? x : x.playerId, {}); });
  cdp.on('Media.playerPropertiesChanged', (e) => {
    const p = players.get(e.playerId) || {};
    for (const q of e.properties) if (/^k(Audio|Video)Tracks$/.test(q.name)) p[q.name] = q.value;
    players.set(e.playerId, p);
  });
  cdp.on('WebAudio.contextCreated', () => { heard.sound++; });
  await cdp.send('Media.enable').catch(() => {});
  await cdp.send('WebAudio.enable').catch(() => {});
  page.on('request', (r) => { if (r.resourceType() === 'media') requests.add(r.url()); });
  page.on('response', (r) => { if (/^(audio|video)\/|mpegurl|dash\+xml/i.test(r.headers()['content-type'] || '')) requests.add(r.url()); });
  return { cdp, heard };
}

/* ---- key handlers ---------------------------------------------------------------------------------------------- */

const PRINTABLE_CODE = /^(Key[A-Z]|Digit\d|Numpad\w+|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|IntlBackslash)$/;
const OEM = { 186: ';', 187: '=', 188: ',', 189: '-', 190: '.', 191: '/', 192: '`', 219: '[', 220: '\\', 221: ']', 222: "'" };
const nameOf = (n) => (n >= 48 && n <= 90 ? String.fromCharCode(n) : n >= 96 && n <= 105 ? `numpad ${n - 96}` : OEM[n] || null);

/**
 * The characters a key handler compares with; [] when it asks for Ctrl, Alt or
 * Meta, or compares with none. Plain text matching on purpose: it finds the
 * literal comparison or stays silent, and never guesses what a function called
 * from the handler does.
 */
export function characterKeys(src, type = 'keydown') {
  // A modifier that is asked for (not one that is ruled out) makes it an ordinary combination.
  for (const m of src.matchAll(/(!\s*)?\(?\s*[\w$.?[\]]*\.(ctrlKey|metaKey|altKey)\b(\s*(?:={2,3}|!={1,2})\s*(?:false|!1|0))?/g)) if (!m[1] && !m[3]) return [];
  if (/getModifierState\(\s*["'`](Control|Alt|Meta)/.test(src)) return [];
  const out = new Set();
  const lit = (c) => { if (c.length === 1 && c.trim()) out.add(c); };
  const code = (c) => { if (PRINTABLE_CODE.test(c)) out.add(c); };
  const num = (n) => { const c = nameOf(Number(n)); if (c) out.add(c); };
  for (const m of src.matchAll(/\.key(?:\s*\.\s*to(?:Lower|Upper)Case\(\))?\s*={2,3}\s*(?:"([^"\\])"|'([^'\\])'|`([^`\\])`)/g)) lit(m[1] || m[2] || m[3]);
  for (const m of src.matchAll(/(?:"([^"\\])"|'([^'\\])'|`([^`\\])`)\s*={2,3}\s*[\w$.?[\]]*\.key\b/g)) lit(m[1] || m[2] || m[3]);
  for (const m of src.matchAll(/\.code\s*={2,3}\s*["'`](\w+)["'`]/g)) code(m[1]);
  for (const m of src.matchAll(/["'`](\w+)["'`]\s*={2,3}\s*[\w$.?[\]]*\.code\b/g)) code(m[1]);
  if (type !== 'keypress') { // there the number is a character code, not a key
    for (const m of src.matchAll(/\.(?:keyCode|which)\s*={2,3}\s*(\d{2,3})\b/g)) num(m[1]);
    for (const m of src.matchAll(/\b(\d{2,3})\s*={2,3}\s*[\w$.?[\]]*\.(?:keyCode|which)\b/g)) num(m[1]);
  }
  for (const sw of src.matchAll(/switch\s*\(\s*[\w$.?[\]]*\.(key|code|keyCode|which)(?:\.to\w+\(\))?\s*\)\s*\{/g)) {
    for (const m of src.slice(sw.index, sw.index + 3000).matchAll(/case\s*(?:"([^"]+)"|'([^']+)'|`([^`]+)`|(\d{2,3}))\s*:/g)) {
      const word = m[1] || m[2] || m[3];
      if (word && sw[1] === 'key') lit(word);
      else if (word && sw[1] === 'code') code(word);
      else if (m[4] && /keyCode|which/.test(sw[1]) && type !== 'keypress') num(m[4]);
    }
  }
  return [...out];
}

const onWholePage = (h) => /^(#window|#document|html|body)$/.test(h.el?.tag || '');

export function shortcutChecks(handlers) {
  const nodes = [];
  const seen = new Set();
  for (const h of handlers) {
    if (!/^key(down|up|press)$/.test(h.type) || h.root || !onWholePage(h) || h.selector) continue;
    const keys = characterKeys(h.src || '', h.type);
    if (!keys.length) continue;
    const src = h.src.replace(/\s+/g, ' ');
    if (seen.has(src)) continue;
    seen.add(src);
    const at = h.file && h.file !== 'inline' ? `${h.file}${h.line ? `:${h.line}` : ''}` : `a script in the page${h.line ? `, line ${h.line}` : ''}`;
    nodes.push({ selector: h.el.tag.replace('#', ''), html: src.slice(0, 300), note: `${h.type} on the ${h.el.tag.replace('#', '')} compares with ${keys.map((k) => `"${k}"`).join(', ')} (${at})` });
  }
  if (!nodes.length) return [];
  return [{
    id: 'character-key-shortcut',
    cls: 'flag',
    sc: '2.1.4',
    level: 'A',
    wcagVersion: '2.1',
    impact: 'moderate',
    message: 'A script listens to the whole page for a single letter, digit or symbol.',
    detail: 'Someone who controls the computer by voice, or whose hand hits a wrong key, sets such a shortcut off without '
      + 'meaning to. WCAG 2.1.4 Character Key Shortcuts asks that it can be turned off, can be changed to include Ctrl, Alt or '
      + 'another modifier, or works only while a certain control has focus. Press the key with nothing focused and see what '
      + 'happens; if something does, look for a way to turn it off.',
    nodes,
  }];
}

/* ---- facts for the table ----------------------------------------------------------------------------------------- */

const originOf = (u) => { try { return new URL(u).origin; } catch { return null; } };
const SEARCH_NAME = /^(q|s|k|query|search|keyword|keywords|searchphrase|search_?(term|text|query|input|box|field)?)$/i;
const SEARCH_LABEL = /(^|[^a-z])(search|szukaj|buscar|recherch|пошук|поиск)/i;
const isSearch = (x) => x.type === 'search' || x.role === 'searchbox' || SEARCH_NAME.test(x.name) || SEARCH_LABEL.test(x.label);
// A password that is being shown has type="text": the autocomplete value, the name and the label still give it away.
const isCode = (x) => x.type === 'password' || /(one-time-code|-password)\b/.test(x.autocomplete || '')
  || /(^|[^a-z])(otp|2fa|mfa|totp|pass(code|word|wd)?|pwd|pin|has[lł]o|contrase[nñ]a|mot_?de_?passe)([^a-z]|$)/i.test(x.name)
  || /password|passcode|has[lł]o|contrase[nñ]a|mot de passe|пароль|one-time code|verification code/iu.test(x.label);
// The address of a page of search results: a term in the query, or a path that says so.
const isResults = (u) => { try { const { search, pathname } = new URL(u); return /[?&](q|s|k|query|search|search_?(term|text|query|phrase)|keywords?|keys|term|text)=[^&]/i.test(search) || /\/(search|szukaj|wyszukiwanie|buscar|busqueda|recherche)([./?]|$)/i.test(pathname); } catch { return false; } };
const isPictureObject = (o) => /^image\//.test(o.type) || /\.(svg|png|jpe?g|gif|webp)(\?|#|$)/i.test(o.data);
const CONTROL = /^(#window|#document|html|body|a|area|button|input|select|textarea|label|summary|option)$/;
const MOVES = /mousemove|pointermove|touchmove|setPointerCapture|drag|swip|sliding|slide(?!Up|Down|Toggle)|sort(?:able|ing)|resiz|\b(?:client|page|screen|offset|layer|movement)[XY]\b|\.(?:changedT|targetT|t)ouches\b/i;
const s = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Pure, so that the rules can be tested without a browser. */
export function factsOf({ url, main, frames, handlers, pictures, heard, order }) {
  const origin = originOf(url);
  const seen = frames.map((x) => ({ visible: x.visible, read: !!x.facts, own: originOf(x.url) === origin || /^about:/.test(x.url || ''), facts: x.facts }));
  const all = [main, ...seen.filter((x) => x.read).map((x) => x.facts)];
  const cat = (k) => all.flatMap((f) => f[k] || []);
  const sum = (k) => all.reduce((a, f) => a + (f[k] || 0), 0);

  // A video is silent when the browser listed its tracks and none is sound, or when pictures were decoded and not one byte of sound.
  const players = heard.players || [];
  const silentByTracks = players.length > 0 && players.every((p) => p.kVideoTracks && (!p.kAudioTracks || p.kAudioTracks === '[]'));
  const media = cat('media').map((m) => ({ tag: m.tag, duration: m.duration, muted: !!m.muted, silent: m.tag === 'video' && ((m.videoBytes > 0 && m.audioBytes === 0) || silentByTracks) }));

  const fields = cat('fields').map((x) => ({ search: isSearch(x), code: isCode(x) }));
  // Handlers inside a frame of another site are out of reach: with one on the page, "no handler" cannot be said.
  const foreign = seen.filter((x) => x.visible && !x.own).length;
  const listed = Array.isArray(handlers) && !foreign;
  const hs = listed ? handlers.filter((h) => !h.root) : [];
  const only = (re) => hs.filter((h) => re.test(h.type));
  const stopsNative = /^\s*(function\s*\w*\s*\([^)]*\)|\(?[^)]*\)?\s*=>)\s*\{?\s*(return\s+)?(\w+\.)?preventDefault\(\);?\s*\}?\s*$/;
  // Following the pointer is not a drag: mousemove counts only next to a press on the same element.
  const pressed = new Set(only(/^(mousedown|pointerdown|touchstart)$/).map((h) => h.el?.sel || h.el?.tag));
  const drags = only(/^(touchmove|pointermove|mousemove|drag|dragstart|dragover|gesture\w+)$/).filter((h) => !stopsNative.test(h.src || '') && (h.type !== 'mousemove' || pressed.has(h.el?.sel || h.el?.tag)));
  // Many scripts start to follow the pointer only once it is down. A press is harmless when it sits on the page as a whole or on
  // a control and its own code reads no position and speaks of no movement; every other one may start a drag.
  const downs = only(/^(mousedown|pointerdown|touchstart)$/);
  const mayDrag = downs.filter((h) => MOVES.test(h.src || '') || (h.targets ? h.targets.some((t) => !CONTROL.test(t.tag)) : !CONTROL.test(h.el?.tag || '')));
  // On a box that holds the whole page a letter key works like one on the document.
  const letter = (h) => characterKeys(h.src || '', h.type).length > 0;
  const keyed = only(/^key/).filter((h) => onWholePage(h) || (!/^(input|select|textarea)$/.test(h.el?.tag || '') && letter(h)));
  const widgets = [[sum('maps'), 'map'], [sum('carousels'), 'carousel'], [sum('draggable'), 'slider or draggable element', 'sliders or draggable elements']].filter((w) => w[0]).map((w) => s(...w));

  return {
    media, mediaFrames: [...new Set(main.mediaFrames.map(originOf))], mediaLinks: main.mediaLinks.length, mediaHints: sum('mediaHints'),
    objects: cat('objects').filter((o) => !isPictureObject(o)).length, players: players.length, mediaRequests: heard.requests || 0, sound: heard.sound || 0,
    blind: seen.filter((x) => x.visible && !x.read).length, foreign,
    fields: fields.length, entry: fields.filter((x) => !x.search).length, codes: fields.filter((x) => x.code).length, commits: sum('commits'), settings: sum('settings'), results: isResults(url), puzzles: main.puzzles, signIn: [...new Set(main.signIn)],
    keys: listed ? keyed.length : null, letters: listed ? keyed.filter(letter).length : null,
    pointer: listed ? { downs: downs.length, drags: drags.length, mayDrag: mayDrag.length, motion: only(/^device(motion|orientation)/).length } : null,
    widgets, pictures: main.pictures, headings: sum('headings'), live: sum('live'), ways: main.ways,
    // Anything that could flash. A picture that could not be read counts as one that might.
    moving: sum('canvas') + sum('running') + media.filter((m) => m.tag === 'video').length + (pictures ? pictures.moving.length + pictures.unread : 1),
    order: order || null,
  };
}

export async function readFacts(page, armed, { viewport, url, isPrimary }) {
  const ctx = { viewport, url };
  const started = Date.now();
  const errors = [];
  const attempt = async (name, fn) => { try { return await fn(); } catch (err) { errors.push(checkError(`${name}: ${String(err.message).split('\n')[0]}`, ctx)); return null; } };

  const listed = await attempt('event handlers', () => collectHandlers(armed.cdp));
  source ??= await readFile(new URL('./injected-facts.js', import.meta.url), 'utf8');
  const main = await attempt('page facts', async () => { await page.evaluate(source); return page.evaluate(() => window.__wcagFacts.collect()); });
  if (!main) return { facts: null, findings: errors, stats: { ms: Date.now() - started } };

  const frames = [];
  const embedded = page.frames().slice(1).filter((f) => !inPdfViewer(f));
  for (const fr of embedded.slice(0, MAX_FRAMES)) {
    const rec = { url: fr.url(), visible: true, facts: null };
    try {
      const box = await (await fr.frameElement()).boundingBox();
      rec.visible = !!box && box.width > 2 && box.height > 2;
      rec.facts = await Promise.race([
        (async () => { await fr.evaluate(source); return fr.evaluate(() => window.__wcagFacts.collect()); })(),
        new Promise((resolve) => { setTimeout(resolve, FRAME_TIMEOUT_MS, null); }),
      ]);
    } catch { /* a frame that went away or cannot be read: it stays unread */ }
    frames.push(rec);
  }
  if (embedded.length > MAX_FRAMES) frames.push({ url: '', visible: true, facts: null });

  const pictures = await attempt('moving pictures', () => movingPictures(armed.cdp));
  const order = isPrimary ? await attempt('reading order', () => page.evaluate(() => window.__wcagFacts.order())) : null;
  const heard = { players: [...armed.heard.players.values()], requests: armed.heard.requests.size, sound: armed.heard.sound };
  const facts = factsOf({ url: page.url(), main, frames, handlers: listed?.handlers, pictures, heard, order });
  const checks = listed ? shortcutChecks(listed.handlers) : [];
  return { facts, handlers: listed ? listed.handlers : null, findings: [...toFindings(checks, ctx), ...errors], stats: { handlers: listed ? listed.handlers.length : null, ms: Date.now() - started } };
}
