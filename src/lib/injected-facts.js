/*
 * Runs IN THE PAGE. Read only: nothing is focused, scrolled or changed.
 *
 * What is on the page, for the table of criteria: is there anything a criterion
 * could apply to? Counted whether it is visible or not - a login panel that is
 * closed is still a login panel. The verdicts are reached on the Node side, in
 * page-facts.mjs and criteria-table.mjs.
 */
(function () {
  if (window.__wcagFacts) return;

  const css = (el, depth = 5) => {
    const parts = [];
    let n = el;
    for (let d = 0; n && n.nodeType === 1 && d < depth; d++) {
      let p = n.localName;
      const id = n.getAttribute('id');
      if (id) { parts.unshift(`${p}#${CSS.escape(id)}`); break; }
      const c = (n.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
      if (c.length) p += `.${c.map((x) => CSS.escape(x)).join('.')}`;
      const par = n.parentElement;
      if (par) {
        const same = [...par.childNodes].filter((x) => x.localName === n.localName);
        if (same.length > 1) p += `:nth-of-type(${same.indexOf(n) + 1})`;
      }
      parts.unshift(p);
      n = par;
    }
    return parts.join(' > ');
  };
  const text = (el, n = 80) => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    return !el.checkVisibility || el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  };
  /* Every element, those in open shadow trees included. */
  const everything = () => {
    const out = [];
    const walk = (root) => { for (const el of root.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } };
    walk(document);
    return out;
  };

  const MEDIA_FILE = /\.(mp4|m4v|webm|mov|avi|wmv|mpg|mpeg|ogv|flv|mp3|m4a|wav|ogg|oga|aac|flac|m3u8|mpd)(\?|#|$)/i;
  const MEDIA_HOST = /(youtube(-nocookie)?\.com\/(embed|watch|live|playlist|shorts)|youtu\.be\/|player\.vimeo\.com|vimeo\.com\/\d|dailymotion\.com\/(video|embed)|wistia\.(com|net)|soundcloud\.com|spotify\.com\/(embed|episode|show|track)|podcasts\.apple\.com|facebook\.com\/(watch|plugins\/video)|twitch\.tv|brightcove|vidyard\.com|loom\.com\/(share|embed)|streamable\.com|ted\.com\/talks|kaltura|panopto|livestream\.com|isilive\.ca|granicus\.com)/i;
  const FIELD = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea, [contenteditable=""], [contenteditable="true"], '
    + ['textbox', 'combobox', 'listbox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton'].map((r) => `[role="${r}"]`).join(', ');
  const PICTURE = 'img, svg, input[type="image"], [role="img"], object[type^="image"], canvas';
  const DRAG = '[draggable="true"], input[type="range"], [role="slider"], .ui-draggable, .ui-sortable, [aria-grabbed], [data-rbd-draggable-id], [data-dnd-kit], .sortable, .noUi-target, .ui-slider, .ui-resizable, .rc-slider, .MuiSlider-root, .irs, .grid-stack, [data-rfd-draggable-id], [data-sortable]';
  const MAP = '.leaflet-container, .mapboxgl-map, .maplibregl-map, .gm-style, .esri-view, .ol-viewport';
  const CAROUSEL = '.slick-slider, .swiper, .swiper-container, .tns-slider, .tns-outer, .flickity-enabled, .owl-carousel, .splide, .glide, .carousel, [aria-roledescription="carousel"]';
  const SIGN_IN = /^(log ?in|sign ?in|my account|zaloguj|logowanie|iniciar sesi|connexion|se connecter|увійти|войти)/i;
  const SEARCH_FORM = /((?<!re)search|\/find|szukaj|wyszuk|buscar|recherche|chercher|пошук|поиск)/i; // not "research"
  // Words on a button that may commit the visitor to something: money, a contract, data that is kept, changed or deleted.
  const COMMIT = new RegExp('(^|[^\\p{L}])(' + [
    'buy|order|pay|purchase|check ?out|donate|book|reserve|confirm|submit|send|save|update|sign|delete|remove|subscribe|register|renew|apply|enrol|enroll|join|transfer|cancel|vote',
    'acheter|commander|payer|donner|réserver|confirmer|envoyer|enregistrer|signer|supprimer|abonner|inscrire|renouveler|résilier|annuler|valider',
    'kup|kupuję|zamawiam|zamów|zapłać|płacę|wpłać|rezerwuj|zarezerwuj|potwierdź|potwierdzam|wyślij|podpisz|usuń|zapisz|zarejestruj|anuluj|odnów',
    'comprar|pedir|pagar|donar|reservar|confirmar|enviar|guardar|firmar|eliminar|borrar|suscribir\\p{L}*|registrar\\p{L}*|renovar|cancelar|inscribir\\p{L}*',
    'купити|замовити|сплатити|оплатити|забронювати|підтвердити|надіслати|зберегти|підписати\\p{L}*|видалити|зареєструвати\\p{L}*|скасувати',
    'купить|заказать|оплатить|забронировать|подтвердить|отправить|сохранить|подписать\\p{L}*|удалить|зарегистрировать\\p{L}*|отменить',
  ].join('|') + ')(?!\\p{L})', 'iu');
  const SEARCH_OPENER = /^(search|site search|open search|show search|szukaj|wyszukaj|buscar|rechercher|пошук|поиск)\b/i;
  const SITE_MAP = /site ?map|mapa (strony|serwisu)|mapa del sitio|mapa web|plan du site|карта сайт|мапа сайт/i;
  const INDEX = /^(a ?(-|to|\u2013) ?z|index|alphabetical)( (index|list|of services|services))?$/i;
  const classes = (e) => (typeof e.className === 'string' ? e.className : '');

  function collect() {
    const all = everything();
    const pick = (sel) => all.filter((el) => el.matches(sel));
    const count = (sel) => pick(sel).length;
    const links = pick('a[href]');
    const f = {};
    const searchForm = (e) => e.matches('[role="search"], search') || (e.matches('form') && SEARCH_FORM.test(`${e.getAttribute('action') || ''} ${e.getAttribute('id') || ''} ${classes(e)}`));
    const inSearch = (e) => { for (let n = e; n; n = n.parentElement) if (searchForm(n)) return true; return false; };
    f.media = pick('audio, video').map((m) => ({
      tag: m.tagName.toLowerCase(), duration: Number.isFinite(m.duration) ? m.duration : null,
      audioBytes: m.webkitAudioDecodedByteCount, videoBytes: m.webkitVideoDecodedByteCount, muted: m.muted && !m.controls,
    }));
    f.objects = pick('object, embed, applet').map((o) => ({ type: o.type || '', data: (o.data || o.src || '').slice(0, 200) }));
    f.mediaFrames = pick('iframe, frame').map((i) => i.src || '').filter((src) => MEDIA_HOST.test(src));
    // A player that waits for a click or for cookie consent: its address sits in a data attribute, or the element is a known placeholder.
    f.mediaHints = all.filter((e) => e.localName !== 'a' && !e.matches('audio, video, source, track')
      && (/^lite-(youtube|vimeo)$/.test(e.localName) || /(^|\s)(wistia_embed|youtube-player|video-js|plyr|mejs-container|jwplayer)(\s|$)/.test(classes(e))
        || [...e.attributes].some((x) => /^data-/.test(x.name) && x.value.length < 2000 && (MEDIA_HOST.test(x.value) || MEDIA_FILE.test(x.value))))).length;
    // The address of a link in a drawing is an object and no text.
    const hrefOf = (a) => String(a.href.baseVal ?? a.href);
    f.mediaLinks = links.map(hrefOf).filter((href) => MEDIA_FILE.test(href) || MEDIA_HOST.test(href)).map((href) => href.slice(0, 160));
    f.fields = pick(FIELD).map((e) => ({
      type: (e.getAttribute('type') || '').toLowerCase(), role: e.getAttribute('role'), name: e.getAttribute('name') || e.id || '', autocomplete: e.getAttribute('autocomplete'),
      label: `${(e.labels && e.labels[0] ? text(e.labels[0]) : '') || e.getAttribute('aria-label') || e.title || ''} ${e.getAttribute('placeholder') || ''}`.trim(),
    }));
    // A page can commit the visitor to something without a single field: "Place order" on the last page of a shop.
    f.commits = pick('button, input[type="submit"], input[type="button"], input[type="image"], [role="button"]')
      .filter((b) => !inSearch(b) && COMMIT.test([text(b), b.value, b.getAttribute('aria-label'), b.title, b.alt].filter((x) => typeof x === 'string').join(' '))).length
      + pick('form').filter((x) => /^post$/i.test(x.getAttribute('method') || '') && !inSearch(x)).length;
    f.settings = count('[aria-pressed], [aria-checked], [role="tab"], [role="menuitemcheckbox"], [role="menuitemradio"]');
    f.puzzles = pick('iframe, div, script').filter((e) => /recaptcha|hcaptcha|turnstile|captcha/i.test(`${e.src || ''} ${classes(e)}`)).length;
    f.signIn = links.filter((a) => SIGN_IN.test(text(a, 40))).map((a) => hrefOf(a).replace(/^https?:\/\//, '').replace(/[?#].*$/, '').slice(0, 120));
    f.draggable = count(DRAG);
    f.maps = count(MAP);
    f.carousels = count(CAROUSEL);
    f.canvas = count('canvas');
    f.live = count('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"], output');
    f.headings = count('h1, h2, h3, h4, h5, h6, [role="heading"]');
    const painted = (e, part) => { const st = getComputedStyle(e, part); return /url\(/.test(`${st.backgroundImage} ${st.content} ${st.listStyleImage} ${st.borderImageSource}`); };
    f.pictures = count(PICTURE) || all.filter((e) => painted(e, null) || painted(e, '::before') || painted(e, '::after')).length;
    f.running = (document.getAnimations ? document.getAnimations() : []).filter((a) => {
      const t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null;
      return a.playState === 'running' && a.timeline instanceof DocumentTimeline && t && t.iterations * t.duration > 5000 && a.effect.target && shown(a.effect.target);
    }).length;
    f.ways = {
      search: all.some((e) => e.matches('input[type="search"]') || searchForm(e))
        || links.concat(pick('button')).some((e) => SEARCH_OPENER.test((e.getAttribute('aria-label') || text(e, 40) || e.title || '').trim())),
      siteMap: links.some((a) => SITE_MAP.test(`${text(a, 60)} ${a.getAttribute('aria-label') || ''}`)),
      index: links.some((a) => INDEX.test(text(a, 40))),
      nav: Math.max(0, ...pick('nav, [role="navigation"]').map((n) => new Set([...n.querySelectorAll('a[href]')].map((a) => a.pathname)).size)),
    };
    return f;
  }

  /*
   * Where the order on screen is not the order in the code (1.3.2): two
   * neighbours with text of their own, the later one standing wholly above the
   * earlier one, or on the same line wholly to its left. Evidence for a person,
   * never a finding: on 58 pages of 22 sites none of 83 such places changed the
   * meaning (column-reverse footers, multi-column lists, header bars).
   */
  function order() {
    const boxes = new Map();
    const fixed = new Map();
    const T = 3;
    const inLayer = (el) => {
      if (!el || el === document.body || el === document.documentElement) return false;
      if (!fixed.has(el)) fixed.set(el, getComputedStyle(el).position === 'fixed' || inLayer(el.parentElement));
      return fixed.get(el);
    };
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      const p = n.parentElement;
      if (!p || /^(script|style|noscript|template|option)$/.test(p.localName) || !/[\p{L}\p{N}]{2}/u.test(n.data) || !shown(p) || inLayer(p)) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.right + scrollX < 0) continue;
      for (let e = p; e && e !== document.documentElement; e = e.parentElement) {
        const b = boxes.get(e);
        boxes.set(e, b ? [Math.min(b[0], r.left), Math.min(b[1], r.top), Math.max(b[2], r.right), Math.max(b[3], r.bottom)] : [r.left, r.top, r.right, r.bottom]);
      }
    }
    const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
    const before = (b, a) => b[3] <= a[1] + T || (!rtl && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > Math.min(a[3] - a[1], b[3] - b[1]) / 2 && b[2] <= a[0] + T);
    let looked = 0;
    const differ = [];
    for (const box of boxes.keys()) {
      const kids = [...box.childNodes].filter((c) => boxes.has(c));
      if (kids.length < 2) continue;
      looked++;
      if (kids.some((k, i) => i && before(boxes.get(k), boxes.get(kids[i - 1])))) differ.push(css(box, 3));
    }
    return { looked, differ };
  }

  window.__wcagFacts = { collect, order };
})();
