'use strict';

const fs = require('fs');
const path = require('path');
const db = require('./_lib/db');
const { parseQuery } = require('./_lib/http');
const {
  getCoreServices,
  findServiceByUrlSlug,
  buildServiceSeo,
  renderServiceSsrBodyHtml,
  injectSsrHead,
  buildRouteSeo
} = require('../seo-helper');

function loadIndexTemplate() {
  const candidates = [
    path.join(__dirname, '..', 'index.html'),
    path.join(__dirname, '..', 'public', 'index.html'),
    path.join(process.cwd(), 'index.html'),
    path.join(process.cwd(), 'public', 'index.html')
  ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        return fs.readFileSync(file, 'utf8');
      }
    } catch (e) {}
  }
  return null;
}

function extractRequestedSlug(req, q) {
  if (q && q.slug) {
    return String(q.slug).trim().replace(/^\/+|\/+$/g, '');
  }
  const pathname = String((req && req.url) || '/').split('?')[0];
  const m = pathname.match(/^\/services\/([^/]+)/i);
  if (m && m[1]) {
    try {
      return decodeURIComponent(m[1]).trim().replace(/^\/+|\/+$/g, '');
    } catch (e) {
      return m[1].trim().replace(/^\/+|\/+$/g, '');
    }
  }
  return '';
}

function sendHtml(res, statusCode, html, cacheControl) {
  const buf = Buffer.from(html, 'utf8');
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Length', buf.length);
  res.setHeader('Cache-Control', cacheControl || 'public, s-maxage=60, stale-while-revalidate=300');
  res.end(buf);
}

function injectServiceViewHtml(baseHtml, bodyHtml) {
  let out = baseHtml
    .replace('id="view-home" class="spa-view block"', 'id="view-home" class="spa-view hidden"')
    .replace('id="view-service-detail" class="spa-view hidden ', 'id="view-service-detail" class="spa-view block ');

  const targetMarker = /(<div id="service-detail-content"[^>]*>)[\s\S]*?(<\/div>\s*<\/div>\s*<!-- VIEW: ABOUT US -->)/i;
  if (targetMarker.test(out)) {
    out = out.replace(targetMarker, `$1\n${bodyHtml}\n      $2`);
  }
  return out;
}

module.exports = async function servicePageHandler(req, res, queryOverride) {
  const q = queryOverride || parseQuery(req);
  const rawSlug = extractRequestedSlug(req, q);
  const template = loadIndexTemplate();

  if (!template) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Template not available');
    return;
  }

  let services = [];
  try {
    const live = await db.ensureSeedServices();
    if (Array.isArray(live) && live.length) {
      services = live;
    }
  } catch (e) {
    // Fallback to bundled seed services
  }

  const staticServices = getCoreServices();
  if (!services.length) {
    services = staticServices;
  }

  let matched = findServiceByUrlSlug(rawSlug, services);
  if (!matched && staticServices.length && services !== staticServices) {
    matched = findServiceByUrlSlug(rawSlug, staticServices);
  }

  if (!matched) {
    const fallbackSeo = Object.assign({}, buildRouteSeo('/services'), {
      canonicalUrl: rawSlug ? `https://fixfly.in/services/${encodeURIComponent(rawSlug)}` : 'https://fixfly.in/services',
      robots: 'noindex, follow'
    });
    const html = injectSsrHead(template, fallbackSeo);
    return sendHtml(res, 404, html, 'no-cache, no-store, must-revalidate');
  }

  const seo = buildServiceSeo(matched, rawSlug);
  const bodyHtml = renderServiceSsrBodyHtml(matched, seo.canonicalUrl);
  let rendered = injectSsrHead(template, seo);
  rendered = injectServiceViewHtml(rendered, bodyHtml);

  return sendHtml(res, 200, rendered, 'public, s-maxage=60, stale-while-revalidate=300');
};
