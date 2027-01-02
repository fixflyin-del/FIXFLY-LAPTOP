const fs = require('fs');
const path = require('path');
const {
  ROUTE_SEO_META,
  getArticles,
  getSoftwareServices,
  getCoreServices,
  getServiceSlug,
  buildServiceSeo,
  renderServiceSsrBodyHtml,
  buildRouteSeo,
  injectSsrHead,
  isPublishedSeoArticle
} = require('./seo-helper');

const baseHtml = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
let generatedCount = 0;

function injectServiceViewHtml(html, bodyHtml) {
  let out = html
    .replace('id="view-home" class="spa-view block"', 'id="view-home" class="spa-view hidden"')
    .replace('id="view-service-detail" class="spa-view hidden ', 'id="view-service-detail" class="spa-view block ');
  const targetMarker = /(<div id="service-detail-content"[^>]*>)[\s\S]*?(<\/div>\s*<\/div>\s*<!-- VIEW: ABOUT US -->)/i;
  if (targetMarker.test(out)) {
    out = out.replace(targetMarker, `$1\n${bodyHtml}\n      $2`);
  }
  return out;
}

function writePreRenderedFile(relFilePath, routeUrl, customSeo = null, customBodyHtml = '') {
  const seo = customSeo || buildRouteSeo(routeUrl);
  let rendered = injectSsrHead(baseHtml, seo);
  if (routeUrl === '/my-bookings') {
    rendered = rendered
      .replace('id="view-home" class="spa-view block"', 'id="view-home" class="spa-view hidden"')
      .replace('id="view-my-bookings" class="spa-view hidden ', 'id="view-my-bookings" class="spa-view block ');
  } else if (customBodyHtml) {
    rendered = injectServiceViewHtml(rendered, customBodyHtml);
  }
  const absPath = path.join(__dirname, relFilePath);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, rendered, 'utf8');
  generatedCount++;
}

function syncServiceUrlsIntoSitemap(services) {
  const sitemapPath = path.join(__dirname, 'sitemap.xml');
  if (!fs.existsSync(sitemapPath)) return;
  let xml = fs.readFileSync(sitemapPath, 'utf8');
  const today = new Date().toISOString().slice(0, 10);
  let added = 0;

  const entries = [];
  for (const svc of services) {
    const slug = getServiceSlug(svc);
    if (!slug) continue;
    const loc = `https://fixfly.in/services/${slug}`;
    if (xml.includes(`<loc>${loc}</loc>`)) continue;
    entries.push(
      `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.85</priority>\n  </url>`
    );
    added++;
  }

  if (added > 0 && xml.includes('</urlset>')) {
    xml = xml.replace('</urlset>', `${entries.join('\n')}\n</urlset>`);
    fs.writeFileSync(sitemapPath, xml, 'utf8');
  }

  const mirrorTargets = [
    path.join(__dirname, 'public', 'sitemap.xml'),
    path.join(__dirname, 'app', 'src', 'main', 'assets', 'sitemap.xml')
  ];
  for (const target of mirrorTargets) {
    if (fs.existsSync(path.dirname(target))) {
      fs.writeFileSync(target, xml, 'utf8');
    }
  }
}

// 1. Pre-render top-level static & service routes (both <route>.html and <route>/index.html for Vercel cleanUrls + Netlify compatibility)
for (const key of Object.keys(ROUTE_SEO_META)) {
  if (key === 'home' || key === 'admin-portal') continue;
  const routePath = ROUTE_SEO_META[key].path; // e.g. /services, /warranty
  const relName = routePath.replace(/^\/+/, '');
  writePreRenderedFile(`${relName}.html`, routePath);
  writePreRenderedFile(path.join(relName, 'index.html'), routePath);
}

// 2. Pre-render all individual core service SEO pages (/services/<slug>)
const coreServices = getCoreServices();
for (const svc of coreServices) {
  if (!svc) continue;
  const slug = getServiceSlug(svc);
  if (!slug) continue;
  const routePath = `/services/${slug}`;
  const relName = routePath.replace(/^\/+/, '');
  const svcSeo = buildServiceSeo(svc, slug);
  const bodyHtml = renderServiceSsrBodyHtml(svc, svcSeo.canonicalUrl);
  writePreRenderedFile(`${relName}.html`, routePath, svcSeo, bodyHtml);
  writePreRenderedFile(path.join(relName, 'index.html'), routePath, svcSeo, bodyHtml);
}
syncServiceUrlsIntoSitemap(coreServices);

// 3. Pre-render all 6 software setup support pages (/software/sw-*)
for (const prod of getSoftwareServices()) {
  if (!prod || !prod.id) continue;
  const routePath = `/software/${prod.id}`;
  const relName = routePath.replace(/^\/+/, '');
  writePreRenderedFile(`${relName}.html`, routePath);
  writePreRenderedFile(path.join(relName, 'index.html'), routePath);
}

// 4. Pre-render all 51 blog routes (/<decoded-slug>/index.html) preserving exact canonical URL
for (const article of getArticles()) {
  if (!article || !article.slug || !isPublishedSeoArticle(article)) continue;
  const routePath = `/${article.slug}/`;
  let decodedDir = article.slug;
  try {
    decodedDir = decodeURIComponent(article.slug);
  } catch (e) {}
  writePreRenderedFile(path.join(decodedDir, 'index.html'), routePath);
}

console.log(`Pre-rendered ${generatedCount} static HTML files across all public, ${coreServices.length} individual service SEO, software, legal, and 51 blog routes.`);
