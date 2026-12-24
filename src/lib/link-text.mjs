// link-text-says-nothing (flag, 2.4.4)
//   A visible link called "Learn more", "here" or "Details", with nothing in the
//   code that says what it is about: no other words in its paragraph, list item
//   or table cell, no aria-labelledby or aria-describedby, and no heading of its
//   own. The usual cause is a card whose title only looks like a heading, so the
//   same element often fails 1.3.1 as well.
//
//   A flag because the words come from a list and because a person may find the
//   context sufficient. A heading counts for the link (technique H80) when no
//   link to another address stands between the two; for "View all", which speaks
//   about a whole section, the heading of the section is enough. Entries of a
//   menu are left alone: there "Details" is the name of a page.
//
//   A link whose whole name is "Link will open in a new window" belongs here as
//   well: a picture without an alternative inside a link that got its title from
//   the content system. A heading does not help it: the content of the link itself
//   is missing (failure F89 in effect).
//
// link-name-only-notice (report, 2.4.4)
//   Two or more of these last ones under the same heading, leading to different
//   addresses, with no other word in the block that belongs to each. Nothing tells
//   them apart, so there is nothing left to judge. link-name of axe is satisfied,
//   because every one of them has a name.

const any = (...w) => new RegExp(`^(?:${w.join('|')})$`, 'iu');
const SAYS_NOTHING = {
  en: any('click( here)?', 'here', '(read|learn|see|view|find out|discover|show|get|load)( more)?', 'more( info(rmation)?| details| here)?', 'details?', 'info(rmation)?', 'continue( reading)?', 'go', 'link', 'this( (page|link|site))?', 'follow this link', 'visit( (site|page|website|link))?', 'open( image)?', 'start', '(view|see|show) (all|details)', 'view page', 'website', 'page', 'download', 'full (story|article)'),
  fr: any('cliquez( ici)?', 'ici', '(lire|voir|en savoir|savoir|découvrir)( la suite| plus)?', "plus( d.infos?| d.informations?| de détails)?", 'détails?', 'suite', 'lien', 'continuer( la lecture)?', 'télécharger', 'cette page', 'voir tout'),
  pl: any('kliknij( tutaj| tu)?', 'tutaj', 'tu', '(czytaj|zobacz|dowiedz się|sprawdź|pokaż|przejdź)( więcej| dalej)?', 'więcej( informacji)?', 'szczegóły', 'dalej', 'link', 'pobierz', 'ta strona', 'otwórz', 'zobacz (wszystkie|wszystko)', 'przeczytaj( więcej| całość)?'),
  es: any('(haz|haga) clic( aquí)?', 'clic aquí', 'aquí', 'pinch[ae] aquí', '(leer|ver|saber|conocer|descubrir)( más| detalles| todo)?', 'más( información| info| detalles)?', 'detalles?', 'enlace', 'continuar( leyendo)?', 'descargar', 'esta página', 'seguir leyendo'),
  uk: any('(натисніть|клацніть|клікніть)( тут| сюди)?', 'тут', 'сюди', '(читати|дізнатися|дивитися|переглянути|детальніше)( більше| далі| детальніше)?', 'більше( інформації)?', 'докладніше', 'детальніше', 'далі', 'посилання', 'завантажити', 'подробиці', 'ця сторінка'),
  ru: any('(нажмите|кликните|жмите)( здесь| сюда| тут)?', 'здесь', 'тут', 'сюда', '(читать|узнать|смотреть|посмотреть|подробнее)( больше| далее| дальше| подробнее)?', 'подробнее', 'больше( информации)?', 'далее', 'ссылка', 'скачать', 'подробности', 'эта страница'),
};
// A name that only announces a new window: usually a picture without an alternative, plus a title added by the content system.
const WINDOW = /new (browser )?(window|tab)|external (link|site|website)|nouvelle fenêtre|nouvel onglet|(lien|site) externe|nowym oknie|nowej karcie|nowe okno|nowa karta|(link|odnośnik) zewnętrzny|strona zewnętrzna|(nueva|otra) (ventana|pestaña)|(ventana|pestaña) nueva|(enlace|sitio) externo|новому вікні|новій вкладці|нове вікно|нова вкладка|зовнішнє посилання|новом окне|новой вкладке|новое окно|новая вкладка|внешняя ссылка/iu;
const ABOUT_WINDOWS = new Set(('a an and another browser external icon in into link new open opening opens or page site tab the this up website will window '
  + 'ce cette dans externe fenêtre lien nouvel nouvelle onglet ou ouverture ouvre ouvrir ouvrira page s site un une '
  + 'karcie karta lub nowa nowe nowej nowym odnośnik okno oknie otwarcie otwiera otworzy otwórz się strona ten w zewnętrzna zewnętrzny '
  + 'abre abrir abrirá el en enlace este externo nueva o otra pestaña página se sitio una ventana '
  + 'або в вкладка вкладці відкривається відкриється відкрити вікні вікно зовнішнє нова нове новій новому посилання сторінка у це '
  + 'внешняя вкладке или новая новое новой новом окне окно откроется открывается открыть ссылка страница эта').split(' '));
const onlyWindow = (name) => WINDOW.test(name) && name.toLowerCase().match(/\p{L}+/gu).every((w) => ABOUT_WINDOWS.has(w));
const WHOLE_SECTION = /^(?:\p{L}+\s+)?(?:all|tout|wszystkie|wszystko|todo|усі|всі|все)$/iu;
const MENU = 4;
const bare = (t) => (t || '').replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

/** Pure: the links whose words say nothing and get no meaning from what is around them. */
export function unexplained(links, lang) {
  const words = SAYS_NOTHING[(lang || 'en').slice(0, 2).toLowerCase()] || SAYS_NOTHING.en;
  return links.filter((l) => {
    const name = bare(l.name);
    const notice = onlyWindow(name);
    if (!l.shown || l.own || l.described || !(notice || words.test(name))) return false;
    if ((bare(l.around).replace(name, '').match(/\p{L}{3,}/gu) || []).length > (notice ? 0 : 1)) return false;
    if (notice) return true;
    if (l.menu >= MENU) return false;
    return !(l.heading && (!l.between || WHOLE_SECTION.test(name)));
  });
}

/** Pure: of the links found above, those named by a notice alone that cannot be told from another one next to them. */
export function indistinct(found) {
  const bareNotice = found.filter((l) => onlyWindow(bare(l.name)) && !/\p{L}{3,}/u.test(bare(l.beside)));
  return bareNotice.filter((l) => bareNotice.some((x) => x.under === l.under && x.to !== l.to));
}

export async function linkTextChecks(page) {
  const { lang, links } = await page.evaluate(() => {
    const u = window.__wcagChecks.util;
    const text = (el, n) => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, n);
    // What the parts of a link are called: a picture, an icon with a label, a picture with a title.
    const parts = (el) => [...el.querySelectorAll('[aria-label], [alt], [title]')].map((x) => (x.getAttribute('aria-label') || x.getAttribute('alt') || x.getAttribute('title') || '').trim()).filter(Boolean).join(' ');
    // The words next to a link inside the largest box that holds no other link: a caption under a logo.
    const beside = (el) => {
      let box = el;
      while (box.parentElement && box.parentElement !== document.body && box.parentElement.querySelectorAll('a[href], [role="link"]').length === 1) box = box.parentElement;
      return box === el ? '' : text(box, 300).replace(text(el, 300), ' ').trim() + [...box.querySelectorAll('[aria-label], [alt]')].filter((x) => !el.contains(x) && x !== el).map((x) => ` ${x.getAttribute('aria-label') || x.getAttribute('alt')}`).join('');
    };
    const out = [];
    let heading = null;
    let under = 0;
    let since = new Set();
    for (const el of document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"], a[href], [role="link"]')) {
      if (el.matches('h1, h2, h3, h4, h5, h6, [role="heading"]')) { heading = el; under++; since = new Set(); continue; }
      const href = u.hrefOf(el);
      const inMenu = el.closest('ul, ol, nav');
      const block = el.closest('p, li, td, th, dd, figcaption, label');
      const others = [...since].filter((h) => h !== href).length;
      if (href) since.add(href);
      out.push({
        name: el.getAttribute('aria-label') || text(el, 80) || parts(el) || el.title || '',
        described: el.hasAttribute('aria-labelledby') || el.hasAttribute('aria-describedby'),
        own: !!href && href.split('#')[0] === location.href.split('#')[0],
        shown: el.getClientRects().length > 0 && (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true, opacityProperty: true })),
        around: block ? text(block, 300) : '', menu: inMenu ? inMenu.querySelectorAll('a[href]').length : 0,
        heading: heading ? text(heading, 80) : null, between: others, under, beside: beside(el), to: href.split('#')[0], href: href.slice(0, 160), selector: u.cssPath(el), html: u.snippet(el),
      });
    }
    return { lang: document.documentElement.lang, links: out };
  });
  const found = unexplained(links, lang);
  const same = indistinct(found);
  const rest = found.filter((l) => !same.includes(l));
  const checks = [];
  if (same.length) {
    checks.push({
      id: 'link-name-only-notice',
      cls: 'report',
      sc: '2.4.4',
      level: 'A',
      wcagVersion: '2.0',
      impact: 'serious',
      message: 'Several links share one name, and it only says that a new window opens.',
      detail: 'Each of them leads somewhere else, and neither the name nor the words or the heading around it says where. '
        + 'Usually a logo without an alternative text in a link that got its title from the content system: the link has a name, '
        + 'so a check for missing names passes. WCAG 2.4.4 Link Purpose (In Context), for the pictures also 1.1.1. Give each '
        + 'picture an alternative text that names the target.',
      nodes: same.map((l) => ({ selector: l.selector, html: l.html, note: `the whole name is "${bare(l.name)}"; it leads to ${l.href}` })),
    });
  }
  if (rest.length) {
    checks.push({
      id: 'link-text-says-nothing',
      cls: 'flag',
      sc: '2.4.4',
      level: 'A',
      wcagVersion: '2.0',
      impact: 'moderate',
      message: 'The text of a link says nothing about where it goes, and nothing near it in the code does either.',
      detail: 'Screen reader users often move from link to link and hear only the link. WCAG 2.4.4 Link Purpose (In Context) '
        + 'accepts a short text when the same sentence, paragraph, list item, table cell or the heading of the block says what it '
        + 'is about. Here none of them does. Often a title next to the link only looks like a heading: making it one repairs '
        + 'both. Otherwise name the target in the link itself.',
      nodes: rest.map((l) => ({ selector: l.selector, html: l.html, note: onlyWindow(bare(l.name)) ? `the whole name is "${bare(l.name)}", which says how it opens and not where it goes: ${l.href}` : `"${bare(l.name)}" goes to ${l.href}; ${l.heading ? `the last heading before it is "${l.heading}", with ${l.between} other link(s) in between` : 'no heading stands before it'}` })),
    });
  }
  return checks;
}
