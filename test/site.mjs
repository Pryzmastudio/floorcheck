// The pages the tests scan, served from this machine.

import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';

const filler = `<p>${'Plain paragraph text so the page is not empty. '.repeat(20)}</p>`;
const page = (title, body, head = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>`
  + `<meta name="viewport" content="width=device-width, initial-scale=1">${head}</head><body><main>${body}</main></body></html>`;

function listen(handler) {
  return new Promise((resolve) => {
    const s = createServer(handler);
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
}

/**
 * A site with one page for each case, and a second host that plays a third party
 * and records the requests that reached it. Both are on this machine.
 */
export async function startSite() {
  const seenByOther = [];
  const seenBySite = [];
  let base;
  const other = await listen((req, res) => {
    seenByOther.push(req);
    res.writeHead(200, { 'content-type': 'text/javascript' });
    res.end("document.querySelector('main')?.insertAdjacentHTML('beforeend', '<button id=\"from-elsewhere\"></button>');");
  });
  const otherBase = `http://127.0.0.1:${other.address().port}`;

  const site = await listen((req, res) => {
    const send = (status, html, type = 'text/html') => { res.writeHead(status, { 'content-type': type }); res.end(html); };
    switch (req.url) {
      case '/ok':
        return send(200, page('Shop', `<h1>Shop</h1>${filler}<img src="data:,">`
          + '<div class="chat-widget"><button></button></div>'));
      case '/clean':
        return send(200, page('Shop', `<h1>Shop</h1>${filler}`));
      case '/no-style':
        return send(200, page('Shop', `<h1>Shop</h1>${filler}`, '<link rel="stylesheet" href="/gone.css">'));
      case '/reflow':
        return send(200, page('Wide', `<a class="skip" href="#m" style="position:absolute;left:-9999px">Skip</a>`
          + `<span style="position:absolute;width:1px;height:1px;clip:rect(0 0 0 0);overflow:hidden">sr only</span>`
          + `<div id="wide" style="width:900px">Too wide</div>${filler}`));
      case '/reflow-table':
        return send(200, page('Fees', `<h1>Fees</h1>${filler}<table><tr>${Array.from({ length: 12 }, (_, i) => `<th>Month${i}ofTheYear</th>`).join('')}</tr></table>`));
      case '/reflow-code':
        return send(200, page('Code', `<h1>Code</h1>${filler}<pre>const aVeryLongLineOfCodeThatCannotWrap = someFunction(withArguments, andMoreArguments, andEvenMore);</pre>`));
      case '/reflow-box':
        return send(200, page('Box', `<h1>Box</h1>${filler}<div style="overflow-x:auto" tabindex="0" role="region" aria-label="Wide"><p style="min-width:600px">This paragraph only fits if you scroll sideways inside the box.</p></div>`));
      case '/captcha-form':
        return send(200, page('Contact', `<h1>Contact</h1>${filler}${Array.from({ length: 12 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join(' ')}`
          + '<form><label>Email <input type="email"></label><iframe title="reCAPTCHA" src="data:text/html,recaptcha"></iframe>'
          + '<div class="cf-turnstile"></div><button>Send</button></form>'));
      case '/late':
        return send(200, page('Late', `<h1>Late</h1>${filler}<script>setTimeout(() => document.querySelector('main').insertAdjacentHTML('beforeend', '<div id="late"><button></button></div>'), 3000)</script>`));
      case '/never':
        return undefined;
      case '/forbidden':
        return send(403, page('403 Forbidden', '<h1>Forbidden</h1><img src="data:,">'));
      case '/challenge':
        return send(200, page('Just a moment...', '<h1>Checking your browser</h1>'));
      case '/maintenance':
        return send(200, page('Website Under Maintenance', '<h1>We will be back soon</h1>'));
      case '/empty':
        return send(200, '<!doctype html><html><head><title>App</title></head><body><div id="root"></div></body></html>');
      case '/widget':
        return send(200, page('Shop', `<h1>Shop</h1>${filler}<script src="${otherBase}/widget.js"></script>`));
      case '/private':
        seenBySite.push(req);
        return send(200, page('Account', `<h1>Account</h1>${filler}<script src="${otherBase}/tracker.js"></script>`));
      case '/members':
        if (req.headers.authorization !== `Basic ${Buffer.from('reader:s3cret').toString('base64')}`) {
          res.writeHead(401, { 'www-authenticate': 'Basic realm="members"' });
          return res.end();
        }
        return send(200, page('Members', `<h1>Members</h1>${filler}`));
      case '/sitemap.xml':
        return send(200, `<sitemapindex><sitemap><loc>${base}/pages.xml.gz</loc></sitemap></sitemapindex>`, 'application/xml');
      case '/pages.xml.gz':
        res.writeHead(200, { 'content-type': 'application/gzip' });
        return res.end(gzipSync(`<urlset><url><loc>${base}/ok</loc></url><url><loc>https://elsewhere.test/x</loc></url></urlset>`));
      default:
        return send(404, page('Not found', '<h1>Not found</h1>'));
    }
  });
  // localhost and 127.0.0.1 are different host names, so they act as two sites.
  base = `http://localhost:${site.address().port}`;
  return { base, seenByOther, seenBySite, close: () => { site.close(); other.close(); } };
}
