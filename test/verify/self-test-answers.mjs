// What a server can send, and what the scan has to make of it: turn it down,
// scan it with a word of doubt, or find what is wrong with it although a script
// misses it easily. A page opened from a file cannot show any of this.

import { createServer } from 'node:http';
import { bucketOf, isForeign } from '../../src/lib/record.mjs';

const doc = (title, body, head = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>`
  + `<meta name="viewport" content="width=device-width">${head}</head><body>${body}</body></html>`;
const script = (code) => `<script>${code}</script>`;
const scriptFrom = (address) => `<script src="${address}"></script>`;

// Long enough to be a page. Shorter ones are doubted, and rightly so.
const PERMITS = '<h1>Permits</h1><p>Apply for a building permit online or at city hall during opening hours. A decision takes ten days. '
  + 'Bring a drawing of the plot and the name of the builder. Work may begin once the permit hangs where it can be read from the '
  + 'street. A permit is good for one year and can be renewed once without a new drawing. Questions are answered at the counter on the '
  + 'ground floor.</p>';
const page = (more = '', head = '') => ({ body: doc('Permits', `<main>${PERMITS}${more}</main>`, head) });
const leadsTo = (location) => ({ status: 302, headers: { location }, body: '' });

const NO_ALT = '<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" width="40" height="40">';
const WEAK = '<p style="color:#999;background:#fff">Rooms are free on weekdays.</p>';
const NO_NAME = '<p>Your name:</p><input name="name">';
const BOTH = '1280x800,320x512';
const onKey = (code) => script(`addEventListener('keydown', () => { ${code} }, { once: true })`);

/* What the answers below lead to or load. PORT stands for the port of this server. */
const HELPERS = {
  '': page(),
  'plain': page(),
  'sign-in': page('<form action="#"><label>Password <input type="password" autocomplete="current-password"></label><button>Sign in</button></form>'),
  'form': { body: doc('Form', `<main><h1>Form</h1>${NO_NAME}</main>`) },
  'picture': { body: doc('Picture', `<main><h1>Picture</h1>${NO_ALT}</main>`) },
  'widget.js': { headers: { 'content-type': 'text/javascript' }, body: `document.querySelector('main').insertAdjacentHTML('beforeend', '${NO_ALT}')` },
  'hours': { headers: { 'content-type': 'application/json' }, delay: 6000, body: '{"open":"nine to five"}' },
  'never': { delay: Infinity },
  'log-out': page(),
};

/*
 * refused   the address must count as not scanned, for a reason that matches
 * doubt     it is scanned, and one of the doubts matches; without it there must be none
 * finds     violations that must be among the results, at any width
 * lacks     violations that must not
 * fields    how many fields without a name are found, the site's own and those of another site
 * also      whatever else must be so
 * options   how it is scanned, on top of quick mode at one width without pressing keys
 * signIn    the name and the password without which the server says 401
 * inTurn    the first load gets the first answer, the second the second
 * host      the name this machine is asked under: it has many, and each is another site
 */
const ANSWERS = {
  // ---- not the page ----
  'forbidden': { status: 403, body: doc('403', '<h1>Forbidden</h1>'), refused: /HTTP 403/ },
  'hangs-up': { hangsUp: true, refused: /navigation failed/ },
  'missing': { status: 404, body: doc('Not found', '<h1>Page not found</h1>'), refused: /HTTP 404/ },
  'broken': { status: 500, body: doc('Error', '<h1>Server error</h1>'), refused: /HTTP 500/ },
  'bot-check': { status: 403, body: doc('Just a moment...', '<h1>example.com</h1><p>Verifying you are human.</p>'), refused: /bot check.*Just a moment.*403/ },
  'bot-check-answered-200': {
    body: doc('Pardon Our Interruption', '<h1>Pardon our interruption</h1><p>Something about your browser made us think you were a bot.</p>'), refused: /bot check/,
  },
  'bot-check-said-in-a-header': { ...page(), status: 202, headers: { 'x-amzn-waf-action': 'challenge' }, refused: /bot check.*202/ },
  'bot-check-at-the-second-width': {
    inTurn: [page(NO_ALT), { status: 403, headers: { 'cf-mitigated': 'challenge' }, body: doc('Just a moment...', '<h1>example.com</h1>') }],
    options: { viewports: BOTH }, refused: /^at 320x512 .*bot check/,
    also: { 'what the first width had shown is kept': (r) => r.before?.viewports.join() === '1280x800' && r.before.findings.some((f) => f.id === 'image-alt') },
  },
  'stylesheet-that-never-comes': { ...page('', '<link rel="stylesheet" href="/never">'), options: { timeout: 20000 }, refused: /nothing of the page was drawn within \d+ s: it waits for the stylesheet .*\/never/ },
  'not-a-page': { headers: { 'content-type': 'application/json' }, body: '{"permits":[]}', refused: /application\/json/ },
  'no-scripts-allowed': { ...page(), headers: { 'content-security-policy': 'sandbox' }, refused: /CSP sandbox/ },
  'empty': { body: doc('Shell of an app', '<div id="root"></div>'), refused: /empty/ },
  'maintenance': { body: doc('Maintenance mode', '<h1>We will be back soon</h1><p>The site is being worked on.</p>'), refused: /^a notice came back instead of the page \("Maintenance mode"\)/ },
  'maintenance-said-in-the-heading': { body: doc('Town of Elm', '<main><h1>Strona w budowie</h1><p>Zapraszamy wkrótce.</p></main>'), refused: /^a notice came back instead of the page \("Strona w budowie"\)/ },
  'leads-to-an-account-elsewhere': { ...leadsTo('http://accounts.localhost:PORT/sign-in'), refused: /sign-in page on another host/ },

  // ---- a page, and a reason to ask whether it is the one, or all of it ----
  'leads-to-sign-in': { ...leadsTo('/sign-in'), doubt: /leads to a sign-in page/ },
  'leads-to-another-site': { ...leadsTo('http://other.localhost:PORT/plain'), doubt: /leads to another site/ },
  'leads-to-the-first-page': { ...leadsTo('/'), doubt: /leads to the first page/ },
  'missing-answered-200': { body: doc('Strona nie istnieje', `<main>${PERMITS}</main>`), doubt: /the title reads "Strona nie istnieje"/ },
  'script-that-is-missing': { ...page(scriptFrom('/gone.js')), doubt: /^a script or data of the site did not load.*\/gone\.js/ },
  'data-that-fails': { ...page(script("fetch('/broken')")), doubt: /^a script or data of the site did not load.*\/broken/ },
  'data-that-never-comes': { ...page(script("fetch('/never')")), doubt: /had not come when the rules ran.*\/never/ },
  'ends-at-a-mistake': {
    headers: { 'content-type': 'application/xhtml+xml' },
    body: `<html xmlns="http://www.w3.org/1999/xhtml" lang="en"><head><title>Permits</title></head><body><main>${PERMITS}<p>Fees<br></p>${NO_ALT}</main></body></html>`,
    doubt: /shows only what comes before the mistake/,
  },
  'stylesheet-refused': { ...page('', '<link rel="stylesheet" href="/forbidden">'), doubt: /^1 stylesheet did not load.*\/forbidden/ },
  'behind-a-dialog': {
    body: doc('Permits', `<div inert aria-hidden="true">${PERMITS}</div><div role="dialog" aria-modal="true" aria-label="Cookies" style="position:fixed;inset:0;background:#fff"><p>We use cookies.</p><button type="button">Accept</button></div>`),
    doubt: /a dialog \("Cookies"\) is open/,
  },
  'closed-behind-a-dialog-that-is-gone': { body: doc('Permits', `<main aria-hidden="true">${PERMITS}</main>`), doubt: /\d+ of \d+ characters that can be seen are hidden from screen readers or out of reach, first at main \(aria-hidden\)/ },
  'transparent': { body: doc('Permits', `<main style="opacity:0">${PERMITS.repeat(2)}</main><p>${'Opening hours. '.repeat(24)}</p>`), doubt: /most of the text is transparent/ },
  'one-sentence': { body: doc('Permits', '<h1>It works!</h1><p>This is the default web page for this server, and nothing has been added to it so far.</p>'), doubt: /all the page says is "It works!/ },
  'next-to-nothing': { body: doc('Permits', '<main><h1>Loading</h1></main>'), doubt: /only 7 characters of text are shown/ },
  'nothing-in-the-middle': {
    body: doc('Permits', `<header><nav aria-label="Main"><a href="/plain">Permits</a> <a href="/">Home</a></nav></header><main></main><footer>${PERMITS.replace(/h1/g, 'h2')}</footer>`),
    doubt: /what belongs between them is empty/,
  },
  'embedded-that-never-answers': { ...page('<iframe title="Map" src="/never" width="280" height="200"></iframe>'), doubt: /\/never/ },
  'embedded-without-scripts': { ...page('<iframe title="Map" sandbox src="/picture" width="280" height="200"></iframe>'), doubt: /^1 embedded page did not load or allows no scripts.*\/picture/ },
  'picture-that-never-comes': { ...page('<img src="/never" alt="Map" width="40" height="40">'), doubt: /still loading after 20 s.*\/never/ },
  'less-at-the-second-width': {
    ...page('<div><p>Use a wider screen to read how to apply for a permit. This one shows the name of the page only.</p></div>', '<style>@media (max-width: 400px) { main > p { display: none } }</style>'),
    options: { viewports: BOTH }, doubt: /only \d+ characters of text are shown, against \d+ at 1280x800/,
  },
  'grows-on-a-key': { ...page(onKey(`document.querySelector('main').insertAdjacentHTML('beforeend', '<p>${'More to read. '.repeat(40)}</p>')`)), options: { probes: true }, doubt: /the page grew by \d+ characters/ },
  'menu-that-stays-open': {
    ...page(`<nav aria-label="Main">${['Living', 'Playing', 'Council'].map((name) => `<div><a href="#${name}">${name}</a><ul hidden>${
      ['Calendar', 'Permits', 'Bills', 'Reports', 'Parking', 'Records'].map((what) => `<li><a href="#${name}-${what}">${what} for everybody who lives in the town</a></li>`).join('')}</ul></div>`).join('')}</nav>${
      script("document.querySelectorAll('nav > div').forEach((d, i, all) => d.addEventListener('focusin', () => all.forEach((x) => { x.lastChild.hidden = x !== d; })))")}`),
    options: { probes: true },
  },
  'loads-again-when-turned': { ...page(script("addEventListener('resize', () => location.reload())")), options: { probes: true, viewports: '320x512' }, doubt: /was loaded again while it was being checked/ },
  'keeps-tab-for-itself': {
    ...page(`<a href="/plain">Parking</a>${script("addEventListener('keydown', (e) => { if (e.key === 'Tab') e.preventDefault(); })")}`), options: { probes: true },
    doubt: /Tab was pressed \d+ times and reached none of the 1 element/,
  },
  'address-changes-on-a-key': { ...page(onKey("history.pushState({}, '', '/elsewhere')")), options: { probes: true }, doubt: /the address changed to .*\/elsewhere/ },

  // ---- the page, with nothing to doubt ----
  'plain-page': page(),
  'bar-that-calls-itself-a-dialog': page(`<div aria-hidden="true"><p>${'A slide that has its turn later on. '.repeat(8)}</p></div>`
    + '<div role="dialog" aria-modal="true" aria-label="Cookies" style="position:fixed;bottom:0;background:#fff"><p>We use cookies.</p><button type="button">Accept</button></div>'),
  'bar-that-calls-itself-a-dialog-over-a-short-page': page(`<div hidden><p>${'A menu that is closed as the page opens. '.repeat(20)}</p></div>`
    + '<div role="dialog" aria-modal="true" aria-label="Cookies" style="position:fixed;bottom:0;background:#fff"><p>We use cookies.</p><button type="button">Accept</button></div>'),
  'company-with-maintenance-in-its-name': {
    body: doc('Green Lawn Maintenance Ltd', `<main><h1>Green Lawn Maintenance</h1><p>We mow, water and rake.</p><ul>${['Prices', 'Gardens', 'Contact'].map((what) => `<li><a href="#${what}">${what}</a></li>`).join('')}</ul></main>`),
  },
  'article-about-bot-checks': { body: doc('Access denied: what a bot check is', `<main><h1>Bot checks</h1><p>${'A site may ask a visitor to wait for a moment. '.repeat(40)}</p></main>`) },
  'missing-and-scanned-all-the-same': { ...page(NO_ALT), status: 404, options: { allowErrorPages: true }, finds: ['image-alt'] },
  'error-page-on-purpose': { status: 404, body: doc('Page not found', `<main><h1>Page not found</h1>${NO_ALT}</main>`), options: { allowErrorPages: true }, finds: ['image-alt'] },
  'behind-a-password': {
    ...page(NO_ALT), signIn: { username: 'reader', password: 'only-for-the-server' }, finds: ['image-alt'],
    also: { 'the password is nowhere in the result': (r) => !JSON.stringify(r).includes('only-for-the-server') },
  },
  'script-of-another-site-is-missing': page(scriptFrom('http://other.localhost:PORT/gone.js')),
  'counter-that-is-missing': page(scriptFrom('/statistics/matomo.js')),
  'counter-of-the-host-that-is-missing': page(scriptFrom('/_vercel/insights/script.js') + scriptFrom('/_vercel/speed-insights/script.js')),
  'alert-in-the-way': { ...page(NO_ALT, script("alert('Welcome'); setTimeout(() => confirm('Stay?'), 2500);")), finds: ['image-alt'] },
  // One such script asks for a wheel that was really turned, the other for a mouse that moves: here both have to come.
  'waits-for-the-first-move': {
    ...page(script(`const left = new Set(['wheel', 'mousemove']); const go = (e) => { if (e.type === 'wheel' && !e.isTrusted) return;
      if (left.delete(e.type) && !left.size) document.head.append(Object.assign(document.createElement('script'), { src: '/widget.js' })); };
      left.forEach((what) => addEventListener(what, go, { passive: true }));`)),
    finds: ['image-alt'],
  },
  'grows-for-ever': {
    ...page(`<div id="more"></div>${script(`const more = () => { document.getElementById('more').insertAdjacentHTML('beforebegin', '<p style="height:900px">One more notice of the town.</p>'); };
      more(); new IntersectionObserver((e) => { if (e[0].isIntersecting) more(); }, { rootMargin: '600px' }).observe(document.getElementById('more'))`)}`),
    doubt: /^the page kept growing while it was scrolled through/,
  },
  'long-to-the-end': {
    ...page(`${'<p>The minutes of every meeting are kept here, one after the other, and the oldest stand at the end.</p>'.repeat(1500)}<div id="late" style="min-height:50px"></div>${
      script(`new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { o.disconnect(); document.getElementById('late').innerHTML = ${JSON.stringify(NO_ALT)}; } }).observe(document.getElementById('late'))`)}`),
    finds: ['image-alt'],
  },
  'long-and-loads-more-to-the-end': {
    ...page(`<div style="height:30000px"></div><div id="more" style="min-height:50px"></div>${script(`let left = 8; new IntersectionObserver((e, o) => { if (!e[0].isIntersecting) return;
      if (!left--) { o.disconnect(); document.getElementById('more').innerHTML = ${JSON.stringify(NO_ALT)}; } else document.getElementById('more').insertAdjacentHTML('beforebegin', '<div style="height:3000px"></div>');
    }).observe(document.getElementById('more'))`)}`),
    finds: ['image-alt'],
  },
  'comes-late': {
    body: doc('Permits', `<main>Loading</main>${script(`setTimeout(() => { document.querySelector('main').innerHTML = ${JSON.stringify(PERMITS + NO_ALT)}; }, 4000)`)}`), finds: ['image-alt'],
  },
  'data-comes-late': {
    ...page(script(`fetch('/hours').then((r) => r.json()).then(({ open }) => { document.querySelector('main').insertAdjacentHTML('beforeend', '<p>Open from ' + open + '</p>' + ${JSON.stringify(NO_ALT)}); })`)), finds: ['image-alt'],
  },
  'comes-on-scroll': {
    ...page(`<div style="height:3000px"></div><div id="late" style="min-height:50px"></div>${script(`new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { o.disconnect(); document.getElementById('late').innerHTML = ${JSON.stringify(NO_ALT)}; } }).observe(document.getElementById('late'))`)}`),
    finds: ['image-alt'],
  },
  'comes-on-scroll-in-a-box': {
    body: doc('Permits', `<div id="box" style="height:100vh;overflow:auto" tabindex="0"><main>${PERMITS}<div style="height:3000px"></div><div id="late" style="min-height:50px"></div></main></div>`
      + script(`new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { o.disconnect(); document.getElementById('late').innerHTML = ${JSON.stringify(NO_ALT)}; } }, { root: document.getElementById('box') }).observe(document.getElementById('late'))`)),
    finds: ['image-alt'],
  },
  'comes-on-scroll-in-the-body': {
    body: doc('Permits', `<main>${PERMITS}<div style="height:3000px"></div><div id="late" style="min-height:50px"></div></main>`
      + script(`new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { o.disconnect(); document.getElementById('late').innerHTML = ${JSON.stringify(NO_ALT)}; } }).observe(document.getElementById('late'))`),
    '<style>html{height:100%;overflow:hidden}body{height:100%;margin:0;overflow:auto}</style>'),
    finds: ['image-alt'],
  },
  'skipped-until-near': { ...page(`<div style="height:3000px"></div><section style="content-visibility:auto;contain-intrinsic-size:auto 300px">${WEAK}</section>`), finds: ['color-contrast'] },
  'closed-component': { ...page(`<x-hours><template shadowrootmode="closed">${NO_ALT}</template></x-hours>`), finds: ['image-alt'] },
  'embedded-from-another-site': { ...page('<iframe title="Picture" src="http://other.localhost:PORT/picture" width="280" height="200"></iframe>'), finds: ['image-alt'] },
  'two-forms': { ...page('<iframe title="Form 1" src="/form"></iframe><iframe title="Form 2" src="http://other.localhost:PORT/form"></iframe>'), fields: { own: 1, foreign: 1 } },
  'form-of-a-sister-address': { ...page('<iframe title="Form" src="http://booking.city.localhost:PORT/form"></iframe>'), host: 'services.city.localhost', fields: { own: 1, foreign: 0 } },
  // Scripts of the page that replace what the rules are written with.
  'old-library': { ...page(WEAK, script("Array.from = (x) => (x == null ? [] : typeof x === 'object' && typeof x.length === 'number' ? [].slice.call(x) : [x]);")), finds: ['color-contrast'] },
  'engine-of-its-own': {
    ...page(NO_ALT, script("window.axe = { version: '3.1.0', configure() {}, run: () => Promise.resolve({ testEngine: { name: 'axe-core', version: '3.1.0' }, violations: [], incomplete: [], passes: [] }) };")),
    finds: ['image-alt'],
  },
  'widget': { ...page(scriptFrom('http://widget.localhost:PORT/widget.js')), finds: ['image-alt'] },
  'widget-held-back': {
    ...page(scriptFrom('http://widget.localhost:PORT/widget.js')), options: { block: ['widget.localhost'] }, lacks: ['image-alt'],
    also: { 'the number of requests held back is told': (r) => r.target.heldBack['widget.localhost'] === 1 },
  },
  'widget-held-back-on-a-key': {
    ...page(onKey("document.head.append(Object.assign(document.createElement('script'), { src: 'http://widget.localhost:PORT/widget.js' }))")),
    options: { block: ['widget.localhost'], probes: true },
    also: { 'the number of requests held back is told': (r) => r.target.heldBack['widget.localhost'] === 1 },
  },
  'check-that-breaks-off': {
    ...page('<form><p><input name="getBoundingClientRect" aria-label="Plot number"></p></form>'), options: { viewports: '320x512' },
    doubt: /the rule target-size of axe-core broke off/,
    also: { 'the checks of its own hold': (r) => !r.findings.some((f) => f.id === 'extra-check-error') },
  },
  'compared-with-other-pages': {
    ...page('<nav aria-label="Main"><a href="/plain">Permits</a> <a href="/missing">Parking</a></nav>'), options: { samplePages: 2 },
    also: {
      'a page that is missing is not compared with': (r) => {
        const { pages, skipped } = r.probes['1280x800'].consistency;
        return pages.join() === '/plain' && skipped.join() === '/missing';
      },
    },
  },
  'compared-with-nothing-that-acts': {
    ...page('<nav aria-label="Main"><a href="/log-out">Log out</a> <a href="/plain">Permits</a></nav>'), options: { samplePages: 2 },
    also: { 'the link that signs out was left alone': (r) => r.probes['1280x800'].consistency.pages.join() === '/plain' },
  },
};

function judge({ refused, doubt, finds = [], lacks = [], fields, also = {} }, r) {
  const out = Object.entries(also).filter(([, holds]) => { try { return !holds(r); } catch { return true; } }).map(([what]) => `does not hold: ${what}`);
  if (refused) {
    if (r.ok) out.push('scanned as if it were the page, must be reported as not scanned');
    else if (!refused.test(r.error)) out.push(`not scanned, but the reason given is "${r.error}"`);
    return out;
  }
  if (!r.ok) return [`a page was turned down (${r.error})`];
  const doubts = r.target.doubts.map((d) => d.text);
  if (doubt && !doubts.some((d) => doubt.test(d))) out.push(`no doubt matches ${doubt} (${doubts.join(' / ') || 'there is none'})`);
  if (!doubt && doubts.length) out.push(`doubted without a reason (${doubts.join(' / ')})`);
  const found = new Set(r.findings.filter((f) => bucketOf(f) === 'conformance').map((f) => f.id));
  for (const id of finds) if (!found.has(id)) out.push(`${id} was not found (${[...found].join(', ') || 'no violation'})`);
  for (const id of lacks) if (found.has(id)) out.push(`${id} was found, and nothing on the page can have it`);
  if (fields) {
    const nameless = r.findings.filter((f) => f.id === 'label');
    const foreign = nameless.filter(isForeign).length;
    if (nameless.length - foreign !== fields.own || foreign !== fields.foreign) {
      out.push(`fields without a name: ${nameless.length - foreign} of the site and ${foreign} of another one, must be ${fields.own} and ${fields.foreign}`);
    }
  }
  return out;
}

async function serve() {
  const loads = new Map();
  const server = createServer(async (req, res) => {
    const name = req.url.slice(1).split('?')[0];
    const given = ANSWERS[name] ?? HELPERS[name];
    const n = loads.get(name) ?? 0;
    // A favicon or a prefetch must not use up a turn.
    if (req.headers['sec-fetch-dest'] === 'document') loads.set(name, n + 1);
    const answer = given?.inTurn ? given.inTurn[Math.min(n, given.inTurn.length - 1)] : given;
    if (answer?.hangsUp) return void req.socket.destroy();
    if (answer?.signIn && req.headers.authorization !== `Basic ${btoa(`${answer.signIn.username}:${answer.signIn.password}`)}`) {
      return void res.writeHead(401, { 'www-authenticate': 'Basic realm="readers"' }).end();
    }
    if (answer?.delay === Infinity) return;
    if (answer?.delay) await new Promise((resolve) => setTimeout(resolve, answer.delay));
    const here = (text) => String(text).replaceAll('PORT', server.address().port);
    const headers = Object.fromEntries(Object.entries(answer?.headers ?? {}).map(([k, v]) => [k, here(v)]));
    res.writeHead(answer ? answer.status ?? 200 : 404, { 'content-type': 'text/html; charset=utf-8', ...headers });
    res.end(here(answer?.body ?? ''));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

/** Several browsers at a time: each takes the next piece of work when it is done with one. What comes out stands in the order of the work. */
export async function shareOut(work, scanners, one) {
  const done = [];
  let next = 0;
  await Promise.all(scanners.map(async (scanner) => {
    while (next < work.length) {
      const i = next++;
      done[i] = await one(scanner, work[i]);
    }
  }));
  return done;
}

/**
 * Serve ANSWERS on this machine and have them scanned, by several browsers at a
 * time. Returns what does not hold, and how much was asked. `only` limits it to
 * some of them, for work on this file.
 */
export async function checkAnswers(scanners, only = null) {
  const server = await serve();
  const cases = Object.entries(ANSWERS).filter(([name]) => !only || only.includes(name));
  try {
    const said = await shareOut(cases, scanners, async ({ scan }, [name, given]) => {
      const origin = `http://${given.host ?? '127.0.0.1'}:${server.address().port}`;
      const signIns = given.signIn ? { [origin]: { ...given.signIn, origin } } : {};
      return judge(given, await scan(`${origin}/${name}`, { probes: false, viewports: '1280x800', signIns, ...given.options }).catch((err) => ({ ok: false, error: err.message })));
    });
    return { asked: cases.length, problems: cases.flatMap(([name], i) => said[i].map((what) => `answer "${name}": ${what}`)) };
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
}
