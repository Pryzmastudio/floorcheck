/*
 * Runs IN THE PAGE, after injected-checks.js (uses its util). Plain browser JS, no imports.
 *
 * Barriers in the content: a name that says nothing, a language that is not the
 * one of the text, a heading that is only styled as one, words cut off in a
 * narrow column. Same rules as in injected-checks.js: "report" only where no
 * judgement is needed, everything else is a "flag". Nothing here clicks, types,
 * focuses or changes the page.
 */
(function () {
  if (window.__wcagContent || !window.__wcagChecks) return;
  var u = window.__wcagChecks.util;

  // ---- shared ---------------------------------------------------------------
  function slice(list) { return Array.prototype.slice.call(list); }
  function squash(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }

  function shown(el) {
    if (!el || !el.isConnected) return false;
    if (typeof el.checkVisibility === 'function'
        && !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    var r = el.getBoundingClientRect();
    return r.width >= 2 && r.height >= 2;
  }

  /* Off the page, clipped away or in a closed drawer: nobody sees it now. */
  function seen(el) { return shown(el) && !u.hiddenState(el); }

  function exposed(el) { return !el.closest('[aria-hidden="true"], [inert]'); }

  /* The accessible name as axe computes it; a plain reading when axe is not there. */
  var tree = false;
  function open() {
    try { if (window.axe && !tree) { window.axe.setup(document); tree = true; } } catch (e) { tree = false; }
  }
  function close() { if (tree) { try { window.axe.teardown(); } catch (e) {} tree = false; } }
  function nameOf(el) {
    if (tree) {
      try { return squash(window.axe.commons.text.accessibleText(el)); } catch (e) {}
    }
    var own = squash(el.getAttribute('aria-label'));
    if (own) return own;
    var text = squash(el.textContent);
    slice(el.querySelectorAll('img[alt]')).forEach(function (i) { text += ' ' + i.getAttribute('alt'); });
    return squash(text) || squash(el.getAttribute('title'));
  }

  function langOf(el) {
    var n = el.closest('[lang]');
    return ((n && n.getAttribute('lang')) || '').slice(0, 2).toLowerCase();
  }

  // ---- 3.1.1 and 3.1.2 Language ----------------------------------------------
  /*
   * axe checks that a lang attribute is there and is a real code. Whether it is
   * the language the text is written in is left open, and a wrong value makes a
   * screen reader read the whole page with the wrong voice. Function words settle
   * it: the small words no text of a language can do without. A language is only
   * named when its words are many and those of the declared one next to absent.
   */
  var WORDS = {
    en: 'the and of to is you that for with are this your from have our will be by at or we can more about not as it an if was has their which when how what',
    fr: 'le la les des du et est une un pour dans avec vous nous votre vos nos sur par qui que ce cette sont au aux ou en être été plus son ses leur il elle ne pas ces mais comme tout',
    pl: 'i w na się jest nie do że z dla od oraz lub przez są jak po za który która które ten tej tego dzięki czy ale już nasze ze co tak być może można jego pod przy także twojej twój',
    de: 'der die das und ist nicht mit für von den dem ein eine auf zu im sich sie wir auch werden bei oder als nach zur einen wird sind ihre unser aus',
    es: 'el la los las de que y en un una para con por su es se del al más como nuestro nuestra está son lo sus pero este esta todos',
    it: 'il lo gli di che è un una per con non sono della delle nel alla più come nostro dei dal anche questo questa le si del',
    pt: 'o os as de que e em um uma para com por seu sua é não do da dos das no na mais como nosso está são ao pelo',
    nl: 'de het een en van is dat voor met zijn op niet te aan ook als bij door naar wij uw onze deze worden kunt',
  };
  var SETS = {};
  Object.keys(WORDS).forEach(function (k) { SETS[k] = new Set(WORDS[k].split(' ')); });

  function tokens(text) {
    return (String(text).toLowerCase().replace(/[’']/g, ' ').match(/[\p{L}]+/gu) || []);
  }

  /* { lang, words, hits, distinct, of } : the language of a text, or lang null when it is not clear. */
  function languageOf(text) {
    var t = tokens(text);
    var out = { lang: null, words: t.length, hits: 0, distinct: 0, of: {} };
    if (!t.length) return out;
    var cyr = (text.match(/[Ѐ-ӿ]/g) || []).length;
    var lat = (text.match(/[A-Za-zÀ-ž]/g) || []).length;
    if (cyr > 20 && cyr > lat * 3) {
      var ua = (text.match(/[іїєґІЇЄҐ]/g) || []).length;
      var ru = (text.match(/[ыэёъЫЭЁЪ]/g) || []).length;
      out.lang = ua > ru * 2 ? 'uk' : (ru > ua * 2 ? 'ru' : null);
      out.hits = Math.max(ua, ru); out.distinct = 9;
      return out;
    }
    var best = null;
    Object.keys(SETS).forEach(function (k) {
      // Words of one letter count only next to longer ones: an index from A to Z is not a text in Polish.
      var n = 0; var one = 0; var d = new Set();
      for (var i = 0; i < t.length; i++) if (SETS[k].has(t[i])) { if (t[i].length > 1) n++; else one++; d.add(t[i]); }
      n += Math.min(n, one);
      out.of[k] = n;
      if (!best || n > best.n) best = { k: k, n: n, d: d.size };
    });
    if (best && best.n) { out.lang = best.k; out.hits = best.n; out.distinct = best.d; }
    return out;
  }

  /* Runs of text by block: the nearest block-level box of every text node. */
  function passages() {
    var map = new Map();
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    var n;
    while ((n = walker.nextNode())) {
      if (!/\S/.test(n.nodeValue)) continue;
      var p = n.parentElement;
      if (!p || /^(script|style|noscript|template|textarea|option|code|pre|kbd|samp|svg|title)$/.test(p.localName)) continue;
      if (p.closest('code, pre, kbd, samp, svg, [translate="no"], address')) continue;
      var b = p;
      while (b.parentElement && b !== document.body && /^inline/.test(getComputedStyle(b).display) && !b.hasAttribute('lang')) b = b.parentElement;
      var list = map.get(b);
      if (!list) map.set(b, list = []);
      list.push(n);
    }
    return map;
  }

  /*
   * Is this text written in another language than the declared one? Only for a
   * declared language whose words are known here: a Catalan or Romanian page would
   * otherwise be called Spanish. At least 50 words; 15 of them, and one in seven,
   * function words of the other language, seven different ones, and four times as
   * many as of the declared one.
   */
  function otherLanguage(whole, declared) {
    if (!SETS[declared] && !/^(uk|ru)$/.test(declared)) return false;
    return !!whole.lang && whole.lang !== declared && whole.words >= 50 && whole.hits >= 15
      && whole.hits * 7 >= whole.words && whole.distinct >= 7 && (whole.of[declared] || 0) * 4 <= whole.hits;
  }

  function checkLanguage() {
    var declared = (document.documentElement.getAttribute('lang') || '').slice(0, 2).toLowerCase();
    var out = [];
    var blocks = [];
    passages().forEach(function (nodes, el) {
      var text = squash(nodes.map(function (n) { return n.nodeValue; }).join(' '));
      blocks.push({ el: el, text: text, lang: langOf(el), own: el.closest('[lang]') !== document.documentElement && !!el.closest('[lang]') });
    });

    // The page: all text that takes its language from <html>.
    var main = blocks.filter(function (b) { return !b.own; });
    var whole = languageOf(main.map(function (b) { return b.text; }).join(' . '));
    var stats = { words: whole.words, declared: declared, read: whole.lang, passages: blocks.filter(function (b) { return tokens(b.text).length >= 5; }).length };
    var wrongPage = otherLanguage(whole, declared);
    if (wrongPage) {
      out.push({
        id: 'page-language-wrong', cls: 'report', sc: '3.1.1', level: 'A', wcagVersion: '2.0', impact: 'serious',
        message: 'The page is declared as "' + document.documentElement.getAttribute('lang') + '" but its text is not: it reads as "' + whole.lang + '".',
        detail: 'Counted over ' + whole.words + ' words that take their language from the html element: ' + whole.hits
          + ' function words of "' + whole.lang + '", ' + (whole.of[declared] || 0) + ' of "' + declared + '". A screen reader '
          + 'picks its voice from this attribute and reads the whole page with the rules of the wrong language. WCAG 3.1.1 Language of Page.',
        nodes: [{ selector: 'html', html: document.documentElement.cloneNode(false).outerHTML.slice(0, 240), note: 'text reads as ' + whole.lang }],
      });
    }

    // Passages in another language than the one they inherit.
    var nodes = [];
    var base = wrongPage ? whole.lang : declared;
    blocks.forEach(function (b) {
      if (!exposed(b.el) || !shown(b.el)) return;
      var here = b.own ? b.lang : base;
      if (!here || !SETS[here]) return;
      var l = languageOf(b.text);
      if (!l.lang || l.lang === here || l.words < 5) return;
      var against = l.of[here] || 0;
      if (l.hits < 3 || l.distinct < 3 || against * 4 > l.hits) return;
      nodes.push({ el: b.el, note: 'reads as "' + l.lang + '", declared "' + here + '" (' + l.hits + ' function words against ' + against + '): "' + b.text.slice(0, 90) + '"' });
    });
    if (nodes.length) {
      out.push({
        id: 'passage-language-not-marked', cls: 'flag', sc: '3.1.2', level: 'AA', wcagVersion: '2.0', impact: 'moderate',
        message: nodes.length + ' passage(s) are written in another language than the one declared for them.',
        detail: 'Read from the function words of each block of text. A screen reader reads these passages with the voice of the '
          + 'declared language, which can make them impossible to follow. Put lang on the element that holds the passage. Names, '
          + 'technical terms and words that have entered the language of the page need no mark (WCAG 3.1.2 Language of Parts).',
        nodes: nodes,
      });
    }
    return { checks: out, stats: stats };
  }

  // ---- 1.1.1 Alternatives that are no alternative ------------------------------
  var IMAGE_EXT = /\.(jpe?g|jfif|png|gif|webp|svg|bmp|tiff?|avif|heic|ico)(\?\S*)?$/i;
  var CAMERA = /^(img|dsc[nf]?|dscn|pict?|p|mg|image|photo|scan|screenshot|screen shot|capture|zrzut ekranu|whatsapp image|pxl|gopr|untitled)[\s_-]*\d[\d\s_.,-]*(at [\d\s.:_-]+)?(\(\d+\))?$/i;
  var FILLER = /^(an? |the )?(image|images|img|photo|photos|photograph|picture|pic|graphic|icon|logo|banner|slide|slider|slideshow|spacer|bullet|blank|placeholder|thumbnail|thumb|alt|alt text|alternative text|image description|description|decorative|decoration|decorative image|header|header image|hero|hero image|background|background image|featured image|main image|arrow|line|click|button|submit|go|zdj[eę]cie|obraz|obrazek|grafika|ikona|baner|slajd|t[lł]o|imagen|foto|bild|t[eé]l[eé]chargement)[\s_#-]*\d*$/i;
  function fileName(url) {
    try { return decodeURIComponent(new URL(url, document.baseURI).pathname.split('/').pop() || ''); } catch (e) { return ''; }
  }
  var plain = function (s) { return s.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '').replace(/[^\p{L}\p{N}]+/gu, ''); };

  // Pictures already listed here. The check for icons next to words does not list them again.
  var toldAlt = [];
  function checkAltText() {
    var files = [];
    var fillers = [];
    var seenAlt = 0;
    slice(document.querySelectorAll('img[alt], input[type="image"][alt], area[alt], [role="img"][aria-label], svg[aria-label]')).forEach(function (el) {
      if (!exposed(el) || !shown(el)) return;
      if (/^(none|presentation)$/.test(el.getAttribute('role') || '')) return;
      var alt = squash(el.getAttribute('alt') || el.getAttribute('aria-label'));
      if (!alt) return;
      seenAlt++;
      var src = el.currentSrc || el.getAttribute('src') || '';
      var file = /^data:/.test(src) ? '' : fileName(src);
      var why = null;
      if (IMAGE_EXT.test(alt)) why = 'a file name with its extension';
      else if (CAMERA.test(alt)) why = 'a name given by a camera or a screenshot tool';
      // "COVID-19" for covid-19-update.jpg has capitals the file has not: somebody wrote it.
      else if (file && !/\s/.test(alt) && /_|[a-z0-9]-[a-z0-9]+-|-\d+$/i.test(alt) && plain(file).indexOf(plain(alt)) === 0
        && (alt === alt.toLowerCase() || file.indexOf(alt) !== -1)) why = 'the name of the file (' + file.slice(0, 50) + ')';
      // Where the link gives the file to the visitor, its name is what the link is about.
      var gives = why && el.closest('a[download]');
      if (gives && [gives.getAttribute('download'), fileName(gives.href)].indexOf(alt) !== -1) return;
      if (why) { files.push({ el: el, note: 'alternative text "' + alt.slice(0, 80) + '" is ' + why }); return; }
      // "Swimming 01 01" for swimming-01-01.svg: a file name that a content system has turned into words.
      if (file && /(^|\s)0\d(\s\d+)*$/.test(alt) && plain(file).indexOf(plain(alt)) === 0) {
        fillers.push({ el: el, note: 'alternative text "' + alt.slice(0, 60) + '" is the name of the file (' + file.slice(0, 50) + ') with its numbers' });
        return;
      }
      if (FILLER.test(alt)) fillers.push({ el: el, note: 'alternative text "' + alt.slice(0, 60) + '" names a kind of picture, not what it shows' });
    });
    toldAlt = files.concat(fillers).map(function (n) { return n.el; });
    var out = [];
    if (files.length) out.push({
      id: 'alt-is-file-name', cls: 'report', sc: '1.1.1', level: 'A', wcagVersion: '2.0', impact: 'serious',
      message: files.length + ' image(s) have a file name as their alternative text.',
      detail: 'The text is read out letter by letter or as a meaningless word. Say what the picture shows, or give it alt="" when it '
        + 'adds nothing (WCAG 1.1.1, failure F30).',
      nodes: files,
    });
    if (fillers.length) out.push({
      id: 'alt-is-filler', cls: 'flag', sc: '1.1.1', level: 'A', wcagVersion: '2.0', impact: 'moderate',
      message: fillers.length + ' image(s) have a stand-in word as their alternative text.',
      detail: 'Words such as "image", "logo" or "banner" do not say what the picture shows. A person has to decide what it should say, or '
        + 'whether it is decoration and should have alt="" (WCAG 1.1.1, failure F30).',
      nodes: fillers,
    });
    return { checks: out, stats: { withAlt: seenAlt } };
  }

  function bare(s) { return squash(s.replace(/[^\p{L}\p{N}\s]+/gu, ' ')); }

  // ---- 1.3.1 Groups of radio buttons and check boxes -------------------------------
  function groupName(el) {
    for (var n = el.parentElement; n; n = n.parentElement) {
      if (n.localName === 'fieldset') {
        var l = n.querySelector(':scope > legend');
        if ((l && squash(l.textContent)) || squash(n.getAttribute('aria-label')) || n.getAttribute('aria-labelledby')) return true;
      }
      if (/^(radiogroup|group)$/.test(n.getAttribute('role') || '') && (squash(n.getAttribute('aria-label')) || n.getAttribute('aria-labelledby'))) return true;
    }
    return false;
  }
  /* A legend names its fieldset only as a child of it; one wrapped in a div names nothing. */
  function whyNoName(el) {
    var f = el.closest('fieldset'); var l = f && f.querySelector('legend');
    if (l) return 'share a fieldset whose legend "' + squash(l.textContent).slice(0, 40) + '" is not a direct child of it, so the browser gives the group no name';
    return f ? 'share a fieldset without a legend' : 'share no fieldset with a legend and no named group';
  }
  function checkGroups() {
    var groups = new Map();
    slice(document.querySelectorAll('input[type="radio"], input[type="checkbox"]')).forEach(function (el) {
      if (!exposed(el) || !el.name || el.disabled) return;
      if (!shown(el) && !(el.labels && slice(el.labels).some(shown))) return;
      var key = el.type + '|' + el.name;
      var forms = groups.get(key) || new Map();
      var list = forms.get(el.form) || [];
      list.push(el); forms.set(el.form, list); groups.set(key, forms);
    });
    var nodes = [];
    var total = 0;
    groups.forEach(function (forms, key) {
      forms.forEach(function (list) {
        if (list.length < 2) return;
        total++;
        if (groupName(list[0])) return;
        nodes.push({ el: list[0], note: list.length + ' ' + key.split('|')[0] + ' buttons named "' + key.split('|')[1].slice(0, 40) + '" ('
          + list.slice(0, 3).map(function (e) { return '"' + nameOf(e).slice(0, 25) + '"'; }).join(', ') + ') ' + whyNoName(list[0]) });
      });
    });
    if (!nodes.length) return { checks: [], stats: { groups: total } };
    return { stats: { groups: total }, checks: [{
      id: 'choice-group-without-name', cls: 'flag', sc: '1.3.1', level: 'A', wcagVersion: '2.0', impact: 'serious',
      message: nodes.length + ' group(s) of choices are not tied to the question they answer.',
      detail: 'A screen reader reads the choice but not the question. Put the group in a fieldset with a legend, or in role="radiogroup" with a name '
        + '(WCAG 1.3.1 and 3.3.2). When each choice already says everything ("Yes, send me news"), no group name is needed.',
      nodes: nodes,
    }] };
  }

  // ---- 1.3.1 Text that looks like a heading ------------------------------------------
  /*
   * axe judges a p only when the next element is a p as well (p-as-heading). This
   * is about every other text the author calls a heading in the class name and sets
   * as one, larger or bolder than the main text, in a div, a span or a p. Size and
   * weight alone are not enough: a logo word and a price look the same.
   */
  var HEADING_CLASS = /(^|[\s_-])(heading|headline|hdg|h[1-6]|title|subtitle)(?=$|[\s_-])/i;
  function mainTextSize() {
    var sum = new Map();
    var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    var n;
    while ((n = w.nextNode())) {
      var t = squash(n.nodeValue);
      if (t.length < 25 || !n.parentElement || !shown(n.parentElement)) continue;
      var s = Math.round(parseFloat(getComputedStyle(n.parentElement).fontSize));
      sum.set(s, (sum.get(s) || 0) + t.length);
    }
    var best = 16; var top = 0;
    sum.forEach(function (v, k) { if (v > top) { top = v; best = k; } });
    return best;
  }
  function checkLooksLikeHeading() {
    var bodySize = mainTextSize();
    var nodes = [];
    var real = slice(document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')).filter(function (h) { return exposed(h) && squash(h.textContent); });
    passages().forEach(function (list, el) {
      if (/^(li|td|th|dt|dd|label|legend|caption|figcaption|button|a|summary|option|time|body|address)$/.test(el.localName)) return;
      if (el.closest('h1, h2, h3, h4, h5, h6, [role="heading"], a, button, nav, label, legend, table, summary, figure, [role="tab"], [role="button"], [role="navigation"], [role="dialog"], [role="alertdialog"], blockquote')) return;
      if (!exposed(el) || !seen(el)) return;
      var text = squash(el.innerText);
      var words = text.split(' ').length;
      if (text.length < 4 || words > 14 || /[.,;]$/.test(text) || !/\p{L}{3}/u.test(text)) return;
      if (/^[\d\s.,:%$€/-]+$/.test(text) || /\d{3}[\s.-]\d{3,4}|@/.test(text)) return;
      if (el.querySelector('a, button, input, img, svg, h1, h2, h3, h4, h5, h6')) return;
      var cs = getComputedStyle(list[0].parentElement);
      var size = parseFloat(cs.fontSize); var weight = parseInt(cs.fontWeight, 10) || 400;
      if (!(size >= bodySize * 1.2 || (weight >= 600 && size >= bodySize * 1.1))) return;
      var cls = HEADING_CLASS.exec((el.getAttribute('class') || '') + ' ' + (list[0].parentElement !== el ? list[0].parentElement.getAttribute('class') || '' : ''));
      if (!cls) return;
      if (el.localName === 'p' && el.nextElementSibling && el.nextElementSibling.localName === 'p') return;   // axe: p-as-heading
      // The same words as a real heading: a second copy for another screen size, or a label of the section.
      if (real.some(function (h) { return squash(h.textContent).toLowerCase() === text.toLowerCase(); })) return;
      nodes.push({ el: el, note: '"' + text.slice(0, 60) + '" <' + el.localName + '>, ' + Math.round(size) + 'px / ' + weight + ' (main text ' + bodySize + 'px), class "' + cls[2].toLowerCase() + '"' });
    });
    var stats = { bodySize: bodySize, headings: real.length, h1: real.filter(function (h) { return h.localName === 'h1' || h.getAttribute('aria-level') === '1'; }).length };
    if (!nodes.length) return { checks: [], stats: stats };
    return { stats: stats, checks: [{
      id: 'looks-like-heading', cls: 'flag', sc: '1.3.1', level: 'A', wcagVersion: '2.0', impact: 'moderate',
      message: nodes.length + ' text(s) look like a heading but are not marked up as one (the page has ' + real.length + ' real heading(s)).',
      detail: 'The class name calls it a heading or a title and it is set larger or bolder than the main text, but it is not an h1 to h6. A screen reader '
        + 'user who moves by headings passes it by (WCAG 1.3.1, failure F2). It is fine when the words do not introduce anything: a slogan, a caption.',
      nodes: nodes,
    }] };
  }

  // ---- 2.4.2 Titles that are no title ----------------------------------------------------------
  function checkTitle() {
    var t = squash(document.title);
    var NONE = /^(untitled( document| page)?|document|new page( \d+)?|page \d+|default|title|no title|insert title here|react app|vite( \+ \w+)?( \+ ts)?|create next app|next\.?js( app)?|nuxt( app)?|my (new )?(blog|site|website|wordpress site|app)|just another wordpress site|test|\S+\.(html?|php|aspx?|jsp))$/i;
    var WEAK = /^(home|home ?page|index|main|start|welcome|strona g[lł][oó]wna|inicio|accueil|startseite|головна|главная)$/i;
    if (!t || !(NONE.test(t) || WEAK.test(t))) return { checks: [] };
    var none = NONE.test(t);
    return { checks: [{
      id: none ? 'title-is-placeholder' : 'title-says-little', cls: none ? 'report' : 'flag', sc: '2.4.2', level: 'A', wcagVersion: '2.0', impact: 'serious',
      message: 'The page title is "' + t.slice(0, 60) + '".',
      detail: 'The title is the first thing a screen reader says and what tells browser tabs apart. It has to name the page and the site (WCAG 2.4.2, failure F25).',
      nodes: [{ selector: 'head > title', html: '<title>' + t.slice(0, 100) + '</title>', note: 'title "' + t.slice(0, 60) + '"' }],
    }] };
  }

  // ---- 1.1.1 The icon is read out in front of the words next to it ---------------------------------------------
  /* The words a sighted user sees in a control; words kept for screen readers only do not count. */
  function wordsSeen(el) {
    var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    var out = ''; var n;
    while ((n = w.nextNode())) if (squash(n.nodeValue) && n.parentElement && seen(n.parentElement)) out += ' ' + n.nodeValue;
    return squash(out);
  }
  function checkIconAlt() {
    var KIND = /^(icon|icons|logo|image|picture|photo|symbol|button|graphic|ikona|obraz|ic[oô]ne|icono)$/;
    var words = function (s) { return bare(s).toLowerCase().split(' ').filter(Boolean); };
    var nodes = []; var withText = 0;
    slice(document.querySelectorAll('a[href], button, [role="link"], [role="button"]')).forEach(function (el) {
      if (!exposed(el) || !u.isTabStop(el) || !shown(el)) return;
      if (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby')) return;
      var text = wordsSeen(el);
      if (!/\p{L}{2}/u.test(text)) return;
      withText++;
      var pics = slice(el.querySelectorAll('img[alt], [role="img"][aria-label], svg[aria-label]')).filter(function (i) {
        if (/^(none|presentation)$/.test(i.getAttribute('role') || '') || !exposed(i) || !shown(i)) return false;
        var r = i.getBoundingClientRect();
        return !!squash(i.getAttribute('alt') || i.getAttribute('aria-label')) && r.width <= 120 && r.height <= 120;
      });
      if (!pics.length || toldAlt.indexOf(pics[0]) !== -1) return;
      var alt = squash(pics[0].getAttribute('alt') || pics[0].getAttribute('aria-label'));
      if (bare(alt).toLowerCase() === bare(text).toLowerCase()) return;            // axe: image-redundant-alt
      var inText = words(text);
      var own = words(alt).filter(function (w) { return !KIND.test(w); });
      var repeats = own.length > 0 && own.every(function (w) { return inText.indexOf(w) !== -1; });
      nodes.push({ el: pics[0], repeats: repeats, note: 'read out as "' + (alt + ' ' + text).slice(0, 80) + '": the picture (' + Math.round(pics[0].getBoundingClientRect().width) + 'px) '
        + (repeats ? 'repeats the words next to it' : 'is described in front of the words that already say where it leads') });
    });
    if (!nodes.length) return { checks: [], stats: { withText: withText } };
    return { stats: { withText: withText, repeats: nodes.filter(function (n) { return n.repeats; }).length }, checks: [{
      id: 'icon-alt-beside-text', cls: 'flag', sc: '1.1.1', level: 'A', wcagVersion: '2.0', impact: 'minor',
      message: nodes.length + ' link(s) or button(s) read out a description of their icon in front of their own words.',
      detail: 'The words next to the icon already name the link, so the icon is decoration and should have alt="" (WCAG 1.1.1, failure F39, technique H2). '
        + 'With its own text it makes every link longer and hides the word a screen reader user listens for. Keep the text only where the picture '
        + 'says something the words do not.',
      nodes: nodes,
    }] };
  }

  // ---- 3.3.2 A field whose only label is its placeholder -------------------------------------------------------------
  function checkPlaceholderOnly() {
    var nodes = []; var fields = 0;
    slice(document.querySelectorAll('input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="tel"], input[type="url"], input[type="number"], input[type="password"], textarea')).forEach(function (el) {
      if (!exposed(el) || !shown(el) || el.disabled) return;
      fields++;
      var ph = squash(el.getAttribute('placeholder'));
      if (!ph) return;
      var labels = el.labels ? slice(el.labels).filter(function (l) { return squash(l.textContent); }) : [];
      if (labels.length || squash(el.getAttribute('aria-label')) || el.getAttribute('aria-labelledby') || squash(el.getAttribute('title'))) return;
      nodes.push({ el: el, note: 'only "' + ph.slice(0, 50) + '" as placeholder; no label, aria-label or title' });
    });
    if (!nodes.length) return { checks: [], stats: { fields: fields } };
    return { stats: { fields: fields }, checks: [{
      id: 'placeholder-is-only-label', cls: 'flag', sc: '3.3.2', level: 'A', wcagVersion: '2.0', impact: 'serious',
      message: nodes.length + ' field(s) have a placeholder and no label.',
      detail: 'axe accepts a placeholder as a name because browsers pass it on. It disappears with the first letter typed, so nobody can check later what '
        + 'the field asks for. Add a visible label (WCAG 3.3.2 Labels or Instructions, 1.3.1). For a search field a button named "Search" right '
        + 'next to it is accepted as the visible label (technique G167), the field still needs a label or aria-label.',
      nodes: nodes,
    }] };
  }

  // ---- 1.4.10 Words and lines that run out of their box and are cut off -------------------------------------------------------
  /*
   * The page fits the window, so nothing scrolls sideways, and still words are
   * lost: a column has become narrower than its words and an ancestor with
   * overflow: hidden cuts them. Measured on the glyph boxes, twice, 1.2 s apart:
   * what moves (a slide on its way) does not count. A box the user can scroll
   * does not count, nor text that is cut on purpose with an ellipsis.
   * Downwards it is a box of a fixed height whose text has more lines now.
   */
  function clipperOf(el, down) {
    var end = Infinity; var by = null;
    var pos = getComputedStyle(el).position;
    var escapes = pos === 'fixed'; var needs = pos === 'absolute';
    for (var n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      var cs = getComputedStyle(n);
      var own = n === el;
      if (!own && escapes) break;
      if (!own && needs && cs.position === 'static' && cs.transform === 'none') continue;
      var way = down ? cs.overflowY : cs.overflowX;
      if (way !== 'visible' && cs.display !== 'inline') {
        var size = down ? n.clientHeight : n.clientWidth;
        if (/auto|scroll/.test(way) && (down ? n.scrollHeight : n.scrollWidth) > size + 1) return null;
        var r = n.getBoundingClientRect();
        var edge = (down ? r.top + n.clientTop : r.left + n.clientLeft) + size;
        if (size > 1 && edge < end) { end = edge; by = n; }
        if (cs.textOverflow === 'ellipsis') return { ellipsis: true };
      }
      if (cs.webkitLineClamp && cs.webkitLineClamp !== 'none') return { ellipsis: true };
      if (!own || cs.position !== 'static') { if (cs.position === 'fixed') escapes = true; needs = cs.position === 'absolute' || (cs.position === 'static' && cs.transform === 'none' && needs); }
    }
    return by ? { by: by, end: end } : null;
  }
  /* The texts of the page that are there to be read. `also` lets in one that is hidden, by the way it is. */
  function eachText(use, also) {
    var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    var range = document.createRange();
    for (var n = w.nextNode(); n; n = w.nextNode()) {
      var p = n.parentElement;
      if (!p || !/\p{L}{3}/u.test(n.nodeValue) || /^(script|style|noscript|template|textarea|option|select|title)$/.test(p.localName) || !shown(p) || !exposed(p)) continue;
      var hidden = u.hiddenState(p);
      if (hidden && !(also && also(p, hidden))) continue;
      range.selectNodeContents(n);
      use(n, p, range);
    }
  }
  function cutWords() {
    var out = []; var stats = { runs: 0, ellipsis: 0 };
    eachText(function (n, p, range) {
      stats.runs++;
      var whole = range.getBoundingClientRect();
      var clip = clipperOf(p);
      if (!clip) return;
      if (clip.ellipsis) { stats.ellipsis++; return; }
      if (whole.right <= clip.end + 4) return;
      var fs = parseFloat(getComputedStyle(p).fontSize) || 16;
      var b = p; while (b.parentElement && /^inline$/.test(getComputedStyle(b).display)) b = b.parentElement;
      var br = b.getBoundingClientRect();
      var re = /[\p{L}\p{N}’'-]+/gu; var m; var words = [];
      while ((m = re.exec(n.nodeValue)) && words.length < 40) {
        range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length);
        var r = range.getBoundingClientRect();
        if (!r.width || r.right - clip.end < 0.35 * fs || r.left >= clip.end - 2 || r.top < br.top - 2) continue;
        words.push({ word: m[0], cut: Math.round(r.right - clip.end), own: r.right > br.right + 1, x: Math.round(r.left) });
      }
      if (words.length) out.push({ el: p, node: n, block: b, by: clip.by, words: words, x: words[0].x });
    });
    return { runs: out, stats: stats };
  }
  /* Slides one under the other: what waits below is about as high as the window it comes into. */
  function isNextSlide(el, by, end) {
    var below = null;
    for (var n = el; n && n !== by && n.getBoundingClientRect().top >= end - 1; n = n.parentElement) below = n;
    return !!below && below.getBoundingClientRect().height >= by.clientHeight * 0.8;
  }
  /* "Read more": a button in the box or next to it says that the box is closed now. */
  function opens(by) {
    return slice(document.querySelectorAll('[aria-expanded="false"]')).some(function (b) {
      return by.contains(b) || b.parentElement === by.parentElement || (by.id && (b.getAttribute('aria-controls') || '').split(/\s+/).indexOf(by.id) !== -1);
    });
  }
  /* All of it below the edge of the box, and in line with it. The entries of a closed menu are tab stops, and are asked about as such. */
  function wholeBelow(p, hidden) {
    if (hidden.why !== 'clipped by overflow' || p.closest('a, button, nav')) return false;
    var r = p.getBoundingClientRect(); var b = hidden.by.getBoundingClientRect();
    return r.top >= b.bottom - 2 && r.left < b.right - 2 && r.right > b.left + 2;
  }
  function lostLines() {
    var out = []; var shows = new Set();
    eachText(function (n, p, range) {
      var clip = clipperOf(p, true);
      if (!clip || clip.ellipsis || isNextSlide(p, clip.by, clip.end) || opens(clip.by)) return;
      var lines = slice(range.getClientRects()).filter(function (r) { return r.width > 1 && r.height > 1; });
      var lost = lines.filter(function (r) { return r.bottom - clip.end > 0.5 * r.height; });
      if (lost.length < lines.length) shows.add(clip.by);
      if (lost.length) out.push({ el: p, node: n, by: clip.by, lost: lost.length, y: Math.round(lost[0].top) });
    }, wholeBelow);
    // A box that shows no text at all is closed, not too small.
    return out.filter(function (r) { return shows.has(r.by); });
  }
  /* A line that keeps running, by the page's own animation, brings up its end by itself. */
  function runs(r) {
    for (var n = r.el; n; n = n.parentElement) {
      if (n.localName === 'marquee' || n.getAnimations().some(function (a) { return a.playState === 'running' && a.effect && a.effect.getComputedTiming().endTime === Infinity; })) return true;
      if (n === r.by) return false;
    }
    return false;
  }
  /* The place to look at: the closest box around all the cut texts, not the one far above it that does the cutting. */
  function closestAround(list, stop) {
    var a = list[0].block;
    while (a && a !== stop && !list.every(function (r) { return a.contains(r.block); })) a = a.parentElement;
    return a && a !== stop ? a : null;
  }
  async function checkTextCut() {
    var narrow = window.innerWidth <= 400;
    var first = cutWords();
    // A teaser that ends in the middle of a line does so at every width. Here it is about lines that only a narrow window has.
    var low = narrow ? lostLines() : [];
    if (!first.runs.length && !low.length) return { checks: [], stats: first.stats };
    await new Promise(function (r) { setTimeout(r, 1200); });
    var again = new Map(cutWords().runs.map(function (r) { return [r.node, r]; }));
    var lowAgain = new Map((low.length ? lostLines() : []).map(function (r) { return [r.node, r]; }));
    var byBox = new Map(); var moved = 0; var slides = 0;
    first.runs.forEach(function (r) {
      var s = again.get(r.node);
      if (!s || Math.abs(s.x - r.x) > 1 || runs(r)) { moved++; return; }
      var own = r.words.filter(function (x) { return x.own; });
      // The box of the text itself sticks out: the next slide of a slider looks like this, so it stays a question.
      if (!own.length) { slides++; }
      var k = own.length ? 'own' : 'box';
      var key = byBox.get(r.by) || { own: [], box: [] };
      key[k].push(r); byBox.set(r.by, key);
    });
    var cut = []; var half = [];
    byBox.forEach(function (g, by) {
      [['own', cut], ['box', half]].forEach(function (pair) {
        var list = g[pair[0]]; if (!list.length) return;
        var around = closestAround(list, by);
        (around ? [{ el: around, list: list }] : list.map(function (r) { return { el: r.block, list: [r] }; })).forEach(function (p) {
          var words = []; var room = Infinity;
          p.list.forEach(function (r) { room = Math.min(room, r.block.clientWidth || Infinity); r.words.forEach(function (x) { words.push(x.word); }); });
          pair[1].push({ el: p.el, note: words.length + ' word(s) in ' + p.list.length + ' text(s) run out of their column' + (isFinite(room) ? ', ' + room + 'px wide at its narrowest,' : '')
            + ' and are cut by ' + (p.el === by ? 'the same box' : u.describe(by) + ' (' + Math.round(by.clientWidth) + 'px wide)') + ': ' + words.slice(0, 6).map(function (x) { return '"' + x + '"'; }).join(', ') });
        });
      });
    });
    var byFloor = new Map();
    low.forEach(function (r) {
      var s = lowAgain.get(r.node);
      if (s && Math.abs(s.y - r.y) <= 1 && s.lost === r.lost && !runs(r)) byFloor.set(r.by, (byFloor.get(r.by) || []).concat(r));
    });
    byFloor.forEach(function (list, by) {
      var lines = list.reduce(function (sum, r) { return sum + r.lost; }, 0);
      half.push({ el: by, note: (lines === 1 ? '1 line of text lies' : lines + ' lines of text lie') + ' below the lower edge of this box, which is ' + by.clientHeight + 'px high: '
        + list.slice(0, 3).map(function (r) { return '"' + squash(r.node.nodeValue).slice(0, 60) + '"'; }).join(', ') });
    });
    var out = [];
    if (cut.length) out.push({
      id: 'text-cut-off', cls: narrow ? 'report' : 'flag', sc: '1.4.10', level: 'AA', wcagVersion: '2.1', impact: 'serious',
      message: 'Words are cut off in ' + cut.length + ' place(s) at a width of ' + window.innerWidth + ' CSS px.',
      detail: 'A column has become narrower than the words in it, and a box around it with overflow: hidden takes away what sticks out. The page itself does '
        + 'not scroll sideways, so nothing shows that text is missing. Measured on the letters, twice, with nothing moving. 320 CSS px is what a 1280 px window shows at '
        + '400 % zoom (WCAG 1.4.10 Reflow). Let the columns go under each other at this width.',
      nodes: cut,
    });
    if (half.length) out.push({
      id: 'text-box-cut-off', cls: 'flag', sc: '1.4.10', level: 'AA', wcagVersion: '2.1', impact: 'moderate',
      message: 'Text sticks out of a box that hides what does not fit, in ' + half.length + ' place(s).',
      detail: 'The next slide of a slider looks like this and is fine when the page can bring it in. Anything else is lost text (WCAG 1.4.10 Reflow).',
      nodes: half,
    });
    first.stats.moved = moved;
    return { checks: out, stats: first.stats };
  }

  // ---- run -----------------------------------------------------------------------
  var FIRST_VIEWPORT = [checkLanguage, checkAltText, checkTitle, checkGroups, checkLooksLikeHeading, checkIconAlt, checkPlaceholderOnly];
  // A list for review is read by a person: the first places of each kind, and how many there are in all.
  var LIST_LIMIT = 8;

  window.__wcagContent = {
    run: async function (opts) {
      var out = []; var errors = []; var stats = {};
      var list = (opts.isPrimary ? FIRST_VIEWPORT : []).concat(checkTextCut);
      open();
      for (var i = 0; i < list.length; i++) {
        try {
          var r = await list[i]();
          Object.assign(stats, r.stats);
          r.checks.forEach(function (c) {
            if (c.cls === 'flag' && !opts.includeFlags) return;
            c.found = c.nodes.length;
            c.nodes = c.nodes.slice(0, c.cls === 'flag' ? LIST_LIMIT : 60).map(function (n) {
              return n.el ? { selector: u.cssPath(n.el), html: u.snippet(n.el), note: n.note } : n;
            });
            out.push(c);
          });
        } catch (e) { errors.push(list[i].name + ': ' + (e && e.message)); }
      }
      close();
      return { checks: out, errors: errors, stats: stats };
    },
  };
})();
