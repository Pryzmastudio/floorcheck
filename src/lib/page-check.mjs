// Whether what came back is the page that was asked for.
//
// A server that turns the scanner away, or that is broken, still sends HTML:
// an error page, a bot check, a sign-in form. Such a page has little on it and
// usually no violations, so without this check a site nobody has looked at
// would pass as clean. Nothing here tries to get past a refusal.
//
// Two answers are possible. A refusal: this is not the page, the address counts
// as not scanned. A doubt: a page was scanned, but there is reason to ask
// whether it is the one that was meant, or whether all of it was there. The
// findings stand and the doubt is printed on top of them.

import { decodePng } from './png.mjs';
import { inPdfViewer } from './pdf.mjs';
import { plural } from './record.mjs';
import { canRun, orNull, FRAME_WAIT_MS } from './world.mjs';

const STATUS_NAMES = {
  401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 410: 'Gone', 429: 'Too Many Requests',
  500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
};

/** Headers by which a firewall says that this is its own page. */
const GUARD_HEADERS = [
  ['cf-mitigated', /challenge/i, 'Cloudflare'],
  ['x-amzn-waf-action', /challenge|captcha/i, 'AWS WAF'],
  ['sg-captcha', /challenge/i, 'SiteGround'],
  ['x-vercel-mitigated', /challenge|deny/i, 'Vercel'],
];

const SIGN_IN = /(^|[/._-])(log-?in|sign-?in|sso|sso-api|oauth2?|authorize|saml2?)([/._?-]|$)/i;
const NOT_FOUND = /\b(page|file) not found\b|(?<!\d)404(?!\d)|page (introuvable|non trouvée)|nie znaleziono (strony|zasobu)|strona nie (istnieje|została znaleziona)/i;
const HTML = /^(text\/html|application\/xhtml\+xml)$/i;
/** Fewer characters than this is little enough for a page of a firewall. */
const SPARSE = 1200;
/** What a site puts up while it is away. Whole phrases: "maintenance" alone would catch "Lawn Maintenance Ltd". */
const NOTICE = new RegExp([
  '\\b(site|website|page|currently|temporarily|down for|under|scheduled) maintenance\\b', 'maintenance mode', 'under construction', 'coming soon', 'be right back',
  'przerwa techniczna', 'komunikat techniczny', 'strona w budowie', 'en mantenimiento', 'en maintenance', 'wartungsarbeiten',
].join('|'), 'i');
const PATIENCE_MS = 10000;

/**
 * Keep every answer the main frame gets, since a page may replace itself, what
 * is still on its way, and what did not come: a page without its stylesheets
 * passes rules it fails, and what a script or its data would have built is not
 * there to fail any.
 */
export function watchAnswers(page) {
  const seen = { answers: [], pending: new Set(), asked: 0, missingStyles: new Set(), missingParts: new Set() };
  page.on('request', (req) => { seen.pending.add(req); seen.asked++; });
  page.on('requestfinished', (req) => seen.pending.delete(req));
  page.on('response', (resp) => {
    try {
      const req = resp.request();
      if (req.isNavigationRequest() && req.frame() === page.mainFrame()) seen.answers.push(resp);
      else if (resp.status() >= 400 && req.resourceType() === 'stylesheet') seen.missingStyles.add(req.url());
      else if (resp.status() >= (req.resourceType() === 'script' ? 400 : 500) && ofItsOwn(page, req)) seen.missingParts.add(req.url());
    } catch { /* the frame it belonged to is gone */ }
  });
  page.on('requestfailed', (req) => {
    seen.pending.delete(req);
    if (req.resourceType() === 'stylesheet') seen.missingStyles.add(req.url());
    // A page gives up requests of its own accord as well.
    else if (req.resourceType() === 'script' && req.failure()?.errorText !== 'net::ERR_ABORTED' && ofItsOwn(page, req)) seen.missingParts.add(req.url());
  });
  return seen;
}

const LOAD_WAIT_MS = 20000;
const FIRST_MOVE_WAIT_MS = 8000;

/**
 * Plug-ins that make a page faster hold its scripts back until the visitor first
 * turns the wheel, moves the mouse or presses a key: a cookie panel or a chat comes
 * only then. So the wheel is turned once, upwards, where there is nothing to scroll.
 * It hovers over nothing, as a mouse that is moved would. Whoever asks for nothing
 * then loses no time.
 */
async function firstMove(page, seen) {
  const before = new Set(seen.pending);
  const { asked } = seen;
  // A page that is not drawn, or whose script never lets go, takes no wheel, and the browser waits for it.
  await orNull(page.mouse.wheel(0, -1), 5000);
  await orNull(page.evaluate(() => {
    for (const type of ['mousemove', 'mouseover']) document.documentElement.dispatchEvent(new MouseEvent(type, { bubbles: true }));
  }), 5000);
  await page.waitForTimeout(400);
  if (seen.asked === asked) return;
  const until = Date.now() + FIRST_MOVE_WAIT_MS;
  const busy = () => [...seen.pending].some((req) => !before.has(req));
  for (let known = 0, since = Date.now(); Date.now() < until && (busy() || Date.now() - since < 600);) {
    if (known !== seen.asked) { known = seen.asked; since = Date.now(); }
    await page.waitForTimeout(100);
  }
}

/**
 * Open the address and wait until the page has loaded. A picture or a counter
 * that never answers must not cost the page: after twenty seconds it is taken as
 * it is, and what was still missing is returned as a doubt.
 */
export async function openPage(page, seen, url, timeout) {
  const began = Date.now();
  const spent = () => Date.now() - began;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
  const loaded = await page.waitForLoadState('load', { timeout: LOAD_WAIT_MS }).then(() => true, () => false);
  if (loaded) {
    // Best effort: a page that keeps a connection open never gets there.
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    await orNull(page.evaluate(async () => { await document.fonts.ready; }), 5000);
  } else if (!await orNull(page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => resolve(true)); })), Math.max(5000, timeout - spent()))) {
    // Until the style sheets in its head have come a browser draws nothing of a page, for a visitor either.
    const sheet = [...seen.pending].find((req) => req.resourceType() === 'stylesheet');
    throw new Error(`nothing of the page was drawn within ${Math.round(spent() / 1000)} s${sheet ? `: it waits for the stylesheet ${sheet.url()}` : ''}`);
  }
  await firstMove(page, seen);
  if (loaded) return [];
  const missing = [...seen.pending].map((req) => req.url()).slice(0, 2).join(', ');
  return [`the page was still loading after ${LOAD_WAIT_MS / 1000} s and was checked as it was then${missing ? ` (waiting for ${missing})` : ''}`];
}

/* Serialized into each frame, so it is self-contained. Counts what a visitor can
 * see now, through open shadow roots; `faded` is text that is laid out and
 * transparent, `behind` is text that an open modal dialog takes out of reach,
 * `sealed` the part of it that is still drawn there,
 * `content` is what stands outside header, menus and footer: they often come
 * first, and the page was opened for the rest. `says` is how the text begins, and
 * `torn` a page in XHTML that ends where its first mistake is. */
function inPageFacts() {
  const has = (selector) => document.querySelector(selector) !== null;
  const scripted = (mark) => [...document.scripts].some((s) => !s.src && mark.test(s.text));
  let guard = null;
  if (scripted(/_cf_chl_opt/) || has('#challenge-form, #challenge-running, #challenge-stage, #cf-error-details')) guard = 'Cloudflare';
  else if (has('iframe[src*="_Incapsula_Resource"]')) guard = 'Imperva';
  else if (has('#px-captcha, #px-captcha-wrapper')) guard = 'HUMAN Security';
  else if (has('iframe[src*="captcha-delivery.com"], script[src*="captcha-delivery.com"]')) guard = 'DataDome';
  else if (has('#sec-if-cpt-container, #sec-bc-text-container')) guard = 'Akamai';
  else if (scripted(/gokuProps/)) guard = 'AWS WAF';
  const title = /^\s*(just a moment|attention required!|pardon our interruption|checking your browser|verifying (that )?you are human|human verification|ddos-guard|access denied|access to this page has been denied|are you a robot|robot (or human|challenge screen)|request rejected|vercel security checkpoint|you are being redirected)/i;

  const out = {
    guard, guardTitle: title.test(document.title) ? document.title.trim().slice(0, 80) : null,
    heading: (document.querySelector('h1')?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
    text: 0, faded: 0, behind: 0, sealed: 0, closed: 0, closedBy: null, controls: 0, objects: 0, password: false, dialog: null, torn: has('parsererror'),
    content: { text: 0, controls: 0, pictures: 0 }, says: '',
  };
  const inFrame = (el) => {
    if (el.closest('nav, dialog, [role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"], [role="search"], [role$="dialog"]')) return true;
    const part = el.closest('header, footer, aside');
    return part !== null && !part.parentElement?.closest('main, [role="main"], article');
  };
  const states = new Map();
  const stateOf = (el) => {
    if (!states.has(el)) {
      const r = el.getBoundingClientRect();
      const laidOut = r.width >= 1 && r.height >= 1 && el.checkVisibility({ visibilityProperty: true });
      states.set(el, !laidOut ? 'gone' : el.checkVisibility({ opacityProperty: true }) ? 'seen' : 'faded');
    }
    return states.get(el);
  };
  const modalIn = (root) => {
    const own = [...root.querySelectorAll('dialog:modal, [aria-modal="true"][role="dialog"], [aria-modal="true"][role="alertdialog"]')].find((d) => stateOf(d) === 'seen');
    return own ?? [...root.querySelectorAll('*')].reduce((found, el) => found ?? (el.shadowRoot && modalIn(el.shadowRoot)), null);
  };
  const modal = modalIn(document);
  // What stands in a slot is drawn in the dialog, and is no part of its tree.
  const inModal = (el) => {
    for (let n = el; n; n = n.assignedSlot ?? n.parentElement ?? n.getRootNode().host) if (n === modal) return true;
    return false;
  };
  const walk = (root, framed) => {
    const nodes = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = nodes.nextNode(); n; n = nodes.nextNode()) {
      if (n.nodeType === Node.TEXT_NODE) {
        const size = n.data.trim().length;
        const el = n.parentElement ?? n.parentNode?.host;
        if (!size || !el || /^(script|style|noscript|template|title)$/.test(el.localName)) continue;
        if (modal && !inModal(el) && (stateOf(el) === 'gone' || el.closest('[inert], [aria-hidden="true"]') || modal.matches(':modal'))) {
          out.behind += size;
          if (stateOf(el) !== 'gone') out.sealed += size;
        } else if (stateOf(el) !== 'gone') {
          out[stateOf(el) === 'seen' ? 'text' : 'faded'] += size;
          const shut = !framed && !modal && stateOf(el) === 'seen' ? el.closest('[aria-hidden="true"], [inert]') : null;
          if (shut) {
            out.closed += size;
            out.closedBy ??= `${shut.localName}${shut.id ? `#${shut.id}` : ''} (${shut.hasAttribute('inert') ? 'inert' : 'aria-hidden'})`;
          }
          if (!framed && !inFrame(el)) out.content.text += size;
          if (out.says.length < 90) out.says += `${n.data.trim().replace(/\s+/g, ' ')} `;
        }
        continue;
      }
      if (n.shadowRoot) walk(n.shadowRoot, framed || inFrame(n));
      if (/^(a|button|input|select|textarea)$/.test(n.localName)) {
        if (stateOf(n) !== 'seen') continue;
        out.controls++;
        if (!framed && !inFrame(n)) out.content.controls++;
        if (n.type === 'password') out.password = true;
      } else if (/^(img|svg|canvas|video|audio|object|embed|iframe)$/.test(n.localName) && stateOf(n) === 'seen') {
        out.objects++;
        const r = n.getBoundingClientRect();
        if (r.width >= 100 && r.height >= 60 && !framed && !inFrame(n)) out.content.pictures++;
      }
    }
  };
  if (document.documentElement) walk(document.documentElement, false);
  if (modal) out.dialog = (modal.getAttribute('aria-label') || modal.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return out;
}

/** Where an embedded page comes from, or null when a visitor does not see it. */
const shownFrom = async (frame) => (await frame.frameElement()).evaluate((el) => {
  const r = el.getBoundingClientRect();
  const seen = r.width > 30 && r.height > 30 && el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  return seen ? el.src || 'one that the page writes itself' : null;
});

/**
 * The facts of the main frame, with what its embedded pages show added up.
 * `silent` are the embedded pages a visitor sees and no rule can enter.
 */
export async function lookAt(page) {
  const facts = { ...await page.mainFrame().evaluate(inPageFacts), silent: [] };
  await Promise.all(page.frames().slice(1).filter((frame) => !inPdfViewer(frame)).map(async (frame) => {
    const inside = await canRun(frame) && await orNull(frame.evaluate(inPageFacts), FRAME_WAIT_MS);
    if (inside) {
      for (const key of ['text', 'faded', 'controls', 'objects']) facts[key] += inside[key];
    } else {
      const from = await orNull(shownFrom(frame), FRAME_WAIT_MS);
      if (from) facts.silent.push(from);
    }
  }));
  return facts;
}

/** The firewall that says so itself, by the header it sends. */
const guardOf = (answer) => GUARD_HEADERS.find(([name, value]) => value.test(answer?.headers()[name] ?? ''))?.[2] ?? null;
const turnedAway = (answer) => (answer?.status() ?? 0) >= 400 || guardOf(answer) !== null;

const barelyThere = (facts) => facts.text < 60 && facts.controls < 2;
/** Header, menu and footer are there, and what belongs between them is not. */
const frameOnly = ({ content, dialog }) => dialog === null && content.text < 60 && content.controls < 2 && content.pictures === 0;
/** The default page of a server, a notice, a crash: a sentence or two is all there is. */
const messageOnly = (facts) => facts.text < 300 && facts.controls < 3 && facts.objects < 3;

/** Programs that count visits: the page shows nothing of theirs. */
const COUNTER = /(piwik|matomo|analytics|gtag|gtm|umami|plausible)[^/]*$|\/_vercel\/(speed-)?insights\//i;

/** A script or data that the page asks its own site for, to show something. */
function ofItsOwn(page, req) {
  try {
    const url = new URL(req.url());
    return /^(script|fetch|xhr)$/.test(req.resourceType()) && siteOf(url) === siteOf(new URL(page.url())) && !COUNTER.test(url.pathname);
  } catch {
    return false;
  }
}

/** Data the page asked its own site for and does not have yet: its content may come with it. */
const dataOnItsWay = (page, seen) => [...seen.pending].filter((req) => req.resourceType() !== 'script' && ofItsOwn(page, req));

/**
 * A page that shows next to nothing yet, or nothing between header and footer,
 * gets ten more seconds to fill. Others lose no time, and neither does an answer
 * that is not the page anyway.
 */
export async function waitForContent(page, seen) {
  const until = Date.now() + PATIENCE_MS;
  let facts = await lookAt(page);
  while ((barelyThere(facts) || frameOnly(facts) || dataOnItsWay(page, seen).length) && !turnedAway(seen.answers.at(-1)) && Date.now() < until) {
    await page.waitForTimeout(500);
    facts = await lookAt(page);
  }
  return facts;
}

/** One colour from edge to edge. Settles what the document cannot tell, a closed shadow root for one. */
async function looksBlank(page) {
  const { data, channels } = decodePng(await page.screenshot({ type: 'png', scale: 'css' }));
  return data.every((v, i) => v === data[i % channels]);
}

const http = (status) => `HTTP ${status}${STATUS_NAMES[status] ? ` ${STATUS_NAMES[status]}` : ''}`;
const siteOf = (url) => url.hostname.replace(/^www\./, '');
const pathOf = (url) => `${siteOf(url)}${url.pathname.replace(/\/+$/, '')}`;
/** The first page of a site, or of one of its languages. */
const isHome = (url) => /^\/([a-z]{2}(-[a-z]{2})?\/?)?(index\.\w+)?$/i.test(url.pathname);

/**
 * Null when the page can be scanned, otherwise one sentence saying what came
 * back instead. `facts` are those of waitForContent.
 */
export async function whyNotThePage(page, seen, facts, requested) {
  const answer = seen.answers.at(-1);
  const status = answer?.status() ?? 0;

  // A page of content can carry a leftover of the same scripts, so on a normal
  // answer the marks count only where there is next to nothing else on the page.
  const declared = guardOf(answer);
  if (declared || ((facts.guard || facts.guardTitle) && (status >= 400 || facts.text < SPARSE))) {
    const by = declared ?? facts.guard;
    return `a bot check came back instead of the page (${[by, facts.guardTitle && `title "${facts.guardTitle}"`, status && http(status)].filter(Boolean).join(', ')})`;
  }
  if (status >= 400) return `the server answered ${http(status)}`;
  const type = (answer?.headers()['content-type'] ?? '').split(';')[0].trim();
  if (type && !HTML.test(type)) return `the address holds ${type}, not a web page`;
  if (/(^|;)\s*sandbox\b(?![^;]*\ballow-scripts\b)/i.test(answer?.headers()['content-security-policy'] ?? '')) {
    return 'the page forbids every script (CSP sandbox), and the rules are scripts';
  }

  const asked = new URL(requested, 'file:///');
  const got = new URL(page.url());
  if (siteOf(got) !== siteOf(asked) && SIGN_IN.test(got.pathname) && !SIGN_IN.test(asked.pathname)) {
    return `the address leads to a sign-in page on another host (${got.host}${got.pathname})`;
  }
  // A real page can mention maintenance in passing, so it has to be the title or the heading, with little else on the page.
  const notice = facts.text < SPARSE && [await page.title(), facts.heading].find((words) => NOTICE.test(words));
  if (notice) return `a notice came back instead of the page ("${notice.trim().slice(0, 80)}")`;
  if (!facts.text && !facts.controls && await looksBlank(page)) return 'the page is empty: no text, no picture and no control is shown';
  return null;
}

/**
 * What a reader of the results should know about the page before trusting them.
 * `first` is what the first width showed, and its name, when this is another one.
 * Whoever asks for the error page of a site wants to hear nothing about its being one.
 */
export async function doubtsAbout(page, seen, facts, requested, { first = null, errorsAllowed = false } = {}) {
  const doubts = [];
  const status = seen.answers.at(-1)?.status() ?? 0;
  const wanted = errorsAllowed && status >= 400;
  const asked = new URL(requested, 'file:///');
  const got = new URL(page.url());
  if (siteOf(got) !== siteOf(asked)) doubts.push(`the address leads to another site: ${got.href}`);
  else if (facts.password && pathOf(got) !== pathOf(asked)) doubts.push(`the address leads to a sign-in page: ${got.href}`);
  else if (isHome(got) && !isHome(asked)) doubts.push(`the address leads to the first page of the site: ${got.href}`);
  const title = await page.title();
  if (!wanted && NOT_FOUND.test(title) && facts.text < 2 * SPARSE) {
    doubts.push(`the title reads "${title.trim().slice(0, 80)}", ${status >= 400 ? `and the server answered ${http(status)}` : 'although the server did not answer with an error'}`);
  }
  if (facts.torn) doubts.push('the page is XHTML with a mistake in it, and the browser shows only what comes before the mistake: the rest was not there to check');
  // A bar may call itself a dialog and leave the page alone, and a slider hides those of its slides that are not to be seen.
  if (facts.dialog !== null && ((facts.sealed > 200 && facts.sealed > facts.content.text) || (facts.behind > 200 && facts.content.text < 60))) {
    doubts.push(`a dialog ("${facts.dialog}") is open and takes the page out of reach: what lies behind it was checked in part at best`);
  }
  if (facts.faded > 200 && facts.faded > facts.text) {
    doubts.push(`most of the text is transparent (${facts.faded} of ${facts.faded + facts.text} characters), so its contrast was not measured`);
  }
  // Left behind by a dialog that was closed: the page is there to see, and the rules pass over what is hidden from screen readers.
  if (facts.dialog === null && facts.closed > 200 && facts.closed > facts.text / 2) {
    doubts.push(`${facts.closed} of ${facts.text} characters that can be seen are hidden from screen readers or out of reach, first at ${facts.closedBy}, and no dialog is open: most rules pass over what stands there`);
  }
  if (wanted && messageOnly(facts)) return doubts;
  if (barelyThere(facts)) doubts.push(`${facts.text ? `only ${facts.text} characters of text are` : 'no text is'} shown, so the page may still be loading or be drawn as a picture`);
  else if (frameOnly(facts)) {
    const { text } = facts.content;
    doubts.push(`header, menu or footer are there (${facts.text - text} characters of text), and what belongs between them ${text ? `is only ${text} characters long` : 'is empty'}: the content may not have loaded`);
  } else if (messageOnly(facts)) doubts.push(`all the page says is "${facts.says.trim().slice(0, 90)}"`);
  if (first && first.facts.text > 300 && facts.text < first.facts.text * 0.35) {
    doubts.push(`only ${facts.text} characters of text are shown, against ${first.facts.text} at ${first.at}`);
  }
  // Without the query: a time stamp in it would make the same file a new doubt at every width.
  const names = (urls) => [...new Set([...urls].map((url) => url.split('?')[0]))];
  const some = (files) => files.slice(0, 2).join(', ') + (files.length > 2 ? ` and ${files.length - 2} more` : '');
  const styles = names(seen.missingStyles);
  if (styles.length) doubts.push(`${plural(styles.length, 'stylesheet')} did not load, so the page was checked without ${styles.length === 1 ? 'it' : 'them'}: ${some(styles)}`);
  const parts = names(seen.missingParts);
  if (parts.length) doubts.push(`${parts.length === 1 ? 'a script or data' : `${parts.length} scripts or data`} of the site did not load, and what would have been built from ${parts.length === 1 ? 'it' : 'them'} was not there to check: ${some(parts)}`);
  const late = names(dataOnItsWay(page, seen).map((req) => req.url()));
  if (late.length) doubts.push(`data the page asked its own site for had not come when the rules ran, and what it fills was not checked: ${some(late)}`);
  const { silent } = facts;
  if (silent.length) {
    doubts.push(`${plural(silent.length, 'embedded page')} did not load or ${silent.length === 1 ? 'allows no scripts, and what it shows' : 'allow no scripts, and what they show'} was not checked: ${some(silent)}`);
  }
  return doubts;
}

/** The same question again at the end: a page can leave, or fill up, while it is being checked. */
export async function whatChanged(page, seen, before) {
  if (seen.answers.length > before.answers) return [`the page was loaded again while it was being checked (now ${page.url()}), so the later checks saw another copy of it`];
  if (pathOf(new URL(page.url())) !== pathOf(new URL(before.url))) return [`the address changed to ${page.url()} while the page was being checked`];
  // Outside header, menus and footer: a menu that opened when the keys came to it may still stand open.
  const more = (await lookAt(page)).content.text - before.content;
  if (more > before.content * 0.1 + 120) return [`the page grew by ${more} characters of text after the rules had run, and what came later was not checked by them`];
  return [];
}
