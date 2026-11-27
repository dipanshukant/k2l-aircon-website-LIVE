import { getPrices, formatPrice, DEFAULT_PRICES } from '../lib/prices.js';
import { esc, prettyDate, blogPath, todaySG } from '../lib/util.js';

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  // Send www.k2lcoolaircon.com to the bare domain with a permanent redirect,
  // keeping the path and query string, so search engines index one address.
  if (url.hostname === 'www.k2lcoolaircon.com') {
    url.hostname = 'k2lcoolaircon.com';
    return Response.redirect(url.toString(), 301);
  }

  // Internal files used by the blog functions are not public pages.
  if (/^(\/zh)?\/(blog-template|sitemap-static)(\.html|\.xml)?$/.test(url.pathname)) {
    return new Response('Not found', { status: 404 });
  }

  const response = await context.next();

  if (url.pathname.startsWith('/admin') || url.pathname.startsWith('/api/')) {
    const r = new Response(response.body, response);
    r.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return r;
  }

  // Fill in the prices saved in the CMS on every HTML page.
  if (!(response.headers.get('content-type') || '').includes('text/html')) return response;
  let prices;
  try { prices = await getPrices(env); } catch { prices = DEFAULT_PRICES; }
  // Structured data carries [[price:key]] (formatted) and [[num:key]] (plain) tokens.
  const fillTokens = (s) => s.replace(/\[\[(price|num):(\w+)\]\]/g, (m, kind, key) => {
    const v = prices[key] ?? DEFAULT_PRICES[key];
    if (v == null) return m;
    return kind === 'num' ? String(v) : formatPrice(v);
  });
  // The HTML sitemaps list every live blog post, read from the CMS.
  let blogLines = null;
  if (/^(\/zh)?\/sitemap(\.html)?$/.test(url.pathname)) {
    try {
      const { results } = await env.DB.prepare(
        "SELECT slug, lang, title, published_at FROM posts WHERE status = 'published' AND published_at <= ? ORDER BY published_at DESC"
      ).bind(todaySG()).all();
      blogLines = (lang) => results.filter((p) => p.lang === lang).map((p) =>
        `<div class="ln"><span><a href="${blogPath(p.lang, p.slug)}" hreflang="${p.lang}"><strong>${esc(p.title)}</strong></a><br>${prettyDate(p.published_at, p.lang)}</span></div>`
      ).join('\n');
    } catch { /* keep the static fallback link */ }
  }
  let ld = '';
  return new HTMLRewriter()
    .on('[data-blog-list]', {
      element(el) {
        if (!blogLines) return;
        const html = el.getAttribute('data-blog-list').split(',').map(blogLines).filter(Boolean).join('\n');
        if (html) el.setInnerContent(html, { html: true });
      },
    })
    .on('[data-price]', {
      element(el) {
        const v = prices[el.getAttribute('data-price')];
        if (v != null) el.setInnerContent(formatPrice(v));
      },
    })
    .on('script[type="application/ld+json"]', {
      text(t) {
        ld += t.text;
        if (t.lastInTextNode) {
          t.replace(fillTokens(ld), { html: true });
          ld = '';
        } else {
          t.remove();
        }
      },
    })
    .transform(response);
}
