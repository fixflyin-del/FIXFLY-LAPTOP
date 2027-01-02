'use strict';

const fs = require('fs');
const path = require('path');
const db = require('./_lib/db');
const auth = require('./_lib/auth');
const { ROOT_DIR } = require('./_lib/config');
const { sendJson, sendError, parseQuery, readJsonBody } = require('./_lib/http');

const MIGRATED_JSON_PATH = path.join(ROOT_DIR, 'migrated_blogs.json');

function readBaseMigratedBlogs() {
  try {
    if (fs.existsSync(MIGRATED_JSON_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(MIGRATED_JSON_PATH, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
}

function normalizeSlug(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '')
    .replace(/^blog\//i, '')
    .replace(/[^a-z0-9\u0900-\u097f\-]+/gi, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

const DEFAULT_PLACEHOLDER_IMAGE_ID = 'photo-1588872657578-7efd1f1555ed';

function isDefaultPlaceholderImage(url) {
  return String(url || '').toLowerCase().includes(DEFAULT_PLACEHOLDER_IMAGE_ID);
}

function getStatusMeta(art) {
  if (!art || typeof art !== 'object') {
    return { explicitStatus: false, explicitDraft: false, explicitPublished: false };
  }
  const hasBool = typeof art.published === 'boolean';
  const rawStatus = String(art.status || '').trim().toLowerCase();
  const isDraftStatus = rawStatus === 'draft';
  const isPublishedStatus = rawStatus === 'published';
  const explicitDraft = (hasBool && art.published === false) || (!hasBool && isDraftStatus);
  const explicitPublished = (hasBool && art.published === true) || (!hasBool && isPublishedStatus);
  return {
    explicitStatus: explicitDraft || explicitPublished,
    explicitDraft,
    explicitPublished
  };
}

function hasExplicitPublicationStatus(art) {
  return getStatusMeta(art).explicitStatus;
}

function isPublishedArticle(art) {
  if (!art || typeof art !== 'object') return false;
  if (art.published === false) return false;
  const rawStatus = String(art.status || '').trim().toLowerCase();
  if (rawStatus === 'draft') return false;
  if (art.published === true || rawStatus === 'published') return true;
  // Fail closed for custom/CMS records missing status while preserving legacy
  // non-custom migrated articles untouched.
  if (art.isCustom === true) return false;
  return true;
}

function sanitizeArticle(art) {
  if (!art || typeof art !== 'object') return null;
  const slug = normalizeSlug(art.slug || art.title);
  if (!slug) return null;
  const image = String(art.image || '').trim();
  const rawStatus = String(art.status || '').trim().toLowerCase();
  let published;
  if (typeof art.published === 'boolean') {
    published = art.published;
  } else if (rawStatus === 'draft') {
    published = false;
  } else if (rawStatus === 'published') {
    published = true;
  } else {
    // Fail closed: missing publication fields must never promote a custom/legacy record to Live.
    published = false;
  }
  const updatedAt = Number(art.updatedAt) || Date.now();
  const publishedAt = published
    ? (Number(art.publishedAt) || updatedAt)
    : 0;
  return {
    slug,
    title: String(art.title || 'Untitled Article').trim(),
    category: String(art.category || 'Laptop Repair').trim(),
    date: String(art.date || new Date().toISOString().split('T')[0]).trim(),
    image,
    excerpt: String(art.excerpt || '').trim(),
    content: String(art.content || '').trim(),
    published,
    status: published ? 'published' : 'draft',
    publishedAt,
    updatedAt,
    isCustom: true
  };
}

function shouldIncomingReplace(existing, incoming, existingMeta, incomingMeta) {
  if (!existing) return true;
  const exMeta = existingMeta || getStatusMeta(existing);
  const inMeta = incomingMeta || getStatusMeta(incoming);
  const exTs = Number(existing.updatedAt) || 0;
  const inTs = Number(incoming.updatedAt) || 0;
  const exDefaultImg = isDefaultPlaceholderImage(existing.image);
  const inDefaultImg = isDefaultPlaceholderImage(incoming.image);

  if (inTs > exTs) {
    if (exMeta.explicitStatus && !inMeta.explicitStatus) return false;
    return true;
  }
  if (inTs < exTs) return false;

  if (exMeta.explicitDraft && !inMeta.explicitDraft) return false;
  if (!exMeta.explicitStatus && inMeta.explicitStatus) return true;
  if (exMeta.explicitStatus && !inMeta.explicitStatus) return false;
  if (!exDefaultImg && inDefaultImg) return false;
  if (exDefaultImg && !inDefaultImg) return true;
  return false;
}

function mergeIncomingArticleWithExisting(existingRaw, rawArt, cleanIncoming) {
  if (!existingRaw || typeof existingRaw !== 'object') return cleanIncoming;
  const existingMeta = getStatusMeta(existingRaw);
  const incomingMeta = getStatusMeta(rawArt);
  const existingClean = sanitizeArticle(existingRaw);
  if (!existingClean) return cleanIncoming;

  // Guard against a stripped/default-image/equal-timestamp write promoting an existing draft
  // or overwriting an explicit live post with a status-less legacy record.
  if (!shouldIncomingReplace(existingClean, cleanIncoming, existingMeta, incomingMeta)) {
    const mergedImage = (!isDefaultPlaceholderImage(cleanIncoming.image) && cleanIncoming.image)
      ? cleanIncoming.image
      : existingClean.image;
    return Object.assign({}, existingClean, {
      title: cleanIncoming.title || existingClean.title,
      category: cleanIncoming.category || existingClean.category,
      date: cleanIncoming.date || existingClean.date,
      excerpt: cleanIncoming.excerpt || existingClean.excerpt,
      content: cleanIncoming.content || existingClean.content,
      image: (!isDefaultPlaceholderImage(existingClean.image) && isDefaultPlaceholderImage(cleanIncoming.image))
        ? existingClean.image
        : (existingMeta.explicitDraft && !incomingMeta.explicitDraft && isDefaultPlaceholderImage(cleanIncoming.image))
          ? existingClean.image
          : (existingMeta.explicitDraft && !incomingMeta.explicitStatus)
            ? existingClean.image
            : mergedImage,
      published: existingClean.published,
      status: existingClean.status,
      publishedAt: existingClean.publishedAt,
      updatedAt: Math.max(Number(existingClean.updatedAt) || 0, Number(cleanIncoming.updatedAt) || 0)
    });
  }
  return cleanIncoming;
}

function mergeBlogs(baseArticles, customDocs, deletedDocs) {
  const deletedMap = new Map();
  for (const d of deletedDocs) {
    if (!d || !d.slug) continue;
    deletedMap.set(d.slug, Number(d.deletedAt) || 1);
  }

  const outMap = new Map();
  const sortedCustom = customDocs
    .slice()
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));

  for (const art of sortedCustom) {
    if (!art || !art.slug) continue;
    const delTs = deletedMap.get(art.slug) || 0;
    if (delTs > Number(art.updatedAt || 0)) continue;
    outMap.set(art.slug, art);
  }

  for (const art of baseArticles) {
    if (!art || !art.slug) continue;
    if (deletedMap.has(art.slug) && !outMap.has(art.slug)) continue;
    if (!outMap.has(art.slug)) outMap.set(art.slug, art);
  }

  return Array.from(outMap.values());
}

module.exports = async function handler(req, res) {
  try {
    const q = parseQuery(req);
    const urlPath = String((req.url || '/api/blogs').split('?')[0]).replace(/\/+$/, '');
    const isDeleteRoute = req.method === 'DELETE' || urlPath.endsWith('/delete') || q.action === 'delete';

    // Public GET — merges 51 migrated articles + Firestore cmsBlogs + cmsDeletedBlogs tombstones
    if (req.method === 'GET') {
      const [baseArticles, customDocs, deletedDocs] = await Promise.all([
        Promise.resolve(readBaseMigratedBlogs()),
        db.listCollection('cmsBlogs'),
        db.listCollection('cmsDeletedBlogs')
      ]);

      const customBlogs = customDocs
        .map(d => sanitizeArticle(d))
        .filter(Boolean)
        .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));

      const deletedSlugs = deletedDocs
        .filter(d => d && d.slug)
        .map(d => ({ slug: d.slug, deletedAt: Number(d.deletedAt) || 1 }));

      const allMerged = mergeBlogs(baseArticles, customBlogs, deletedSlugs);
      const articles = allMerged.filter(isPublishedArticle);
      const draftBlogs = allMerged.filter(a => !isPublishedArticle(a));
      return sendJson(res, 200, {
        ok: true,
        persistedToCloud: true,
        persistedToDisk: !db.isFirestoreActive(),
        storageBackend: db.isFirestoreActive() ? 'firestore' : 'local_fallback',
        customBlogs,
        draftBlogs,
        deletedSlugs,
        articles
      }, { cacheControl: 'public, s-maxage=900, stale-while-revalidate=3600' });
    }

    // All mutations (POST / DELETE) strictly require Admin authentication
    const adminSession = auth.getAdminSession(req);
    if (!adminSession) {
      return sendError(res, 401, 'Admin authentication required to modify Website CMS blogs.');
    }

    const body = await readJsonBody(req, 5 * 1024 * 1024);

    if (isDeleteRoute || (body && body.mode === 'delete')) {
      const targetSlug = normalizeSlug((body && body.slug) || q.slug || '');
      if (!targetSlug) {
        return sendError(res, 400, 'Missing blog slug to delete.');
      }

      const nowTs = Date.now();
      await db.deleteDoc('cmsBlogs', targetSlug);
      await db.setDoc('cmsDeletedBlogs', targetSlug, {
        slug: targetSlug,
        deletedAt: nowTs,
        deletedBy: adminSession.email || 'Admin'
      }, true);

      const [baseArticles, customDocs, deletedDocs] = await Promise.all([
        Promise.resolve(readBaseMigratedBlogs()),
        db.listCollection('cmsBlogs'),
        db.listCollection('cmsDeletedBlogs')
      ]);
      const articles = mergeBlogs(baseArticles, customDocs, deletedDocs);

      return sendJson(res, 200, {
        ok: true,
        persistedToCloud: true,
        persistedToDisk: true,
        deletedSlug: targetSlug,
        totalArticles: articles.length
      });
    }

    if (req.method === 'POST') {
      const savedSlugs = [];

      if (Array.isArray(body.deletedSlugs)) {
        for (const d of body.deletedSlugs) {
          const slug = normalizeSlug(typeof d === 'string' ? d : (d && d.slug));
          if (!slug) continue;
          const delTs = Number(d && d.deletedAt) || Date.now();
          await db.setDoc('cmsDeletedBlogs', slug, {
            slug,
            deletedAt: delTs,
            deletedBy: adminSession.email || 'Admin'
          }, true);
        }
      }

      if (Array.isArray(body.customBlogs)) {
        for (const rawArt of body.customBlogs) {
          const clean = sanitizeArticle(rawArt);
          if (!clean) continue;
          const existingDoc = await db.getDoc('cmsBlogs', clean.slug);
          const safeArt = mergeIncomingArticleWithExisting(existingDoc, rawArt, clean);
          await db.setDoc('cmsBlogs', safeArt.slug, Object.assign({}, safeArt, {
            updatedBy: adminSession.email || 'Admin'
          }), true);
          savedSlugs.push(safeArt.slug);
        }
      }

      const singleArticle = body.article || (!Array.isArray(body.customBlogs) && (body.slug || body.title) ? body : null);
      if (singleArticle) {
        const clean = sanitizeArticle(singleArticle);
        if (!clean) return sendError(res, 400, 'Invalid blog article payload.');
        const origSlug = normalizeSlug(body.origSlug || '');
        const existingByNewSlug = await db.getDoc('cmsBlogs', clean.slug);
        const existingByOrigSlug = (!existingByNewSlug && origSlug && origSlug !== clean.slug)
          ? await db.getDoc('cmsBlogs', origSlug)
          : null;
        const safeArt = mergeIncomingArticleWithExisting(existingByNewSlug || existingByOrigSlug, singleArticle, clean);
        if (origSlug && origSlug !== safeArt.slug) {
          await db.deleteDoc('cmsBlogs', origSlug);
        }
        await db.deleteDoc('cmsDeletedBlogs', safeArt.slug);
        await db.setDoc('cmsBlogs', safeArt.slug, Object.assign({}, safeArt, {
          updatedBy: adminSession.email || 'Admin'
        }), true);
        savedSlugs.push(safeArt.slug);
      }

      const [baseArticles, customDocs, deletedDocs] = await Promise.all([
        Promise.resolve(readBaseMigratedBlogs()),
        db.listCollection('cmsBlogs'),
        db.listCollection('cmsDeletedBlogs')
      ]);
      const articles = mergeBlogs(baseArticles, customDocs, deletedDocs);

      return sendJson(res, 200, {
        ok: true,
        persistedToCloud: true,
        persistedToDisk: true,
        savedSlugs: Array.from(new Set(savedSlugs)),
        customCount: customDocs.length,
        totalArticles: articles.length
      });
    }

    return sendError(res, 405, 'Method not allowed.');
  } catch (err) {
    return sendError(res, err.statusCode || 500, err.message || 'Blog CMS request failed.');
  }
};

module.exports._internal = {
  isDefaultPlaceholderImage,
  getStatusMeta,
  hasExplicitPublicationStatus,
  isPublishedArticle,
  sanitizeArticle,
  shouldIncomingReplace,
  mergeIncomingArticleWithExisting,
  mergeBlogs
};
