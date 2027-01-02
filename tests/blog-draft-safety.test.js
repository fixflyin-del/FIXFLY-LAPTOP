'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_LAPTOP_IMG = 'https://images.unsplash.com/photo-1588872657578-7efd1f1555ed?auto=format&fit=crop&w=1200&q=80';
const REAL_UPLOAD_IMG = 'https://res.cloudinary.com/demo/image/upload/v1/fixfly/blog/verified-banner.jpg';

const apiBlogs = require('../api/blogs')._internal;
const serverBlog = require('../server')._blogHelpers;
const seoHelper = require('../seo-helper');

function loadBlogStoreInVm({ migratedArticles = [], localStorageInit = {}, fetchImpl = null } = {}) {
  const src = fs.readFileSync(path.join(ROOT, 'blog-store.js'), 'utf8');
  const lsMap = new Map(Object.entries(localStorageInit));
  const sandbox = {
    window: null,
    globalThis: null,
    WP_MIGRATED_ARTICLES: migratedArticles,
    localStorage: {
      getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
      setItem: (k, v) => lsMap.set(k, String(v)),
      removeItem: (k) => lsMap.delete(k)
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {}
    },
    fetch: fetchImpl || (async () => ({ ok: false, status: 503, json: async () => null })),
    AbortController,
    setTimeout,
    clearTimeout,
    addEventListener: () => {},
    console
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'blog-store.js' });
  return { store: sandbox.FixflyBlogStore, lsMap };
}

function loadHtmlScriptHelpers(relPath, fnNames) {
  const html = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const lines = html.split(/\r?\n/);
  const chunks = [];
  for (const name of fnNames) {
    const start = lines.findIndex(l => l.includes(`function ${name}(`));
    assert.ok(start !== -1, `${relPath} must define function ${name}`);
    let depth = 0;
    let started = false;
    let end = start;
    for (let i = start; i < lines.length; i++) {
      for (const ch of lines[i]) {
        if (ch === '{') { depth++; started = true; }
        else if (ch === '}') depth--;
      }
      if (started && depth === 0) { end = i; break; }
    }
    chunks.push(lines.slice(start, end + 1).join('\n'));
  }
  const ctx = {
    console, Date, Math, String, Number, Boolean, Array, Object, Set, Map, Promise, JSON,
    encodeURIComponent, decodeURIComponent,
    setTimeout, clearTimeout
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(chunks.join('\n\n'), ctx, { filename: relPath });
  return ctx;
}

test('1. Blank-image saves stay Draft with empty image across blog-store, api/blogs, and legacy server.js', () => {
  const { store } = loadBlogStoreInVm();
  const baseDraft = {
    slug: 'dummy-blank-draft',
    title: 'Dummy Blank Image Draft',
    category: 'Laptop Repair',
    image: '',
    excerpt: 'Blank image excerpt.',
    content: '<p>Draft body</p>',
    updatedAt: 1000
  };

  const s1 = store.sanitizeArticle(baseDraft);
  assert.equal(s1.image, '');
  assert.equal(s1.published, false);
  assert.equal(s1.status, 'draft');
  assert.equal(s1.publishedAt, 0);
  assert.equal(store.isPublishedArticle(s1), false);

  const s2 = apiBlogs.sanitizeArticle(baseDraft);
  assert.equal(s2.image, '');
  assert.equal(s2.published, false);
  assert.equal(s2.status, 'draft');
  assert.equal(s2.publishedAt, 0);
  assert.equal(apiBlogs.isPublishedArticle(s2), false);

  const s3 = serverBlog.sanitizeServerArticle(baseDraft);
  assert.equal(s3.image, '');
  assert.equal(s3.published, false);
  assert.equal(s3.status, 'draft');
  assert.equal(s3.publishedAt, 0);
  assert.equal(serverBlog.isPublishedServerArticle(s3), false);
});

test('2. Missing status on custom/legacy records fails closed everywhere without promoting to Live', () => {
  const { store } = loadBlogStoreInVm();
  const strippedLegacy = {
    slug: 'dummy-stripped-legacy',
    title: 'Stripped Legacy Record',
    category: 'Laptop Repair',
    image: DEFAULT_LAPTOP_IMG,
    excerpt: 'Missing published and status.',
    content: '<p>Body</p>',
    updatedAt: 2000,
    isCustom: true
  };

  assert.equal(store.isPublishedArticle(strippedLegacy), false);
  assert.equal(apiBlogs.isPublishedArticle(strippedLegacy), false);
  assert.equal(serverBlog.isPublishedServerArticle(strippedLegacy), false);
  assert.equal(seoHelper.isPublishedSeoArticle(strippedLegacy), false);

  const clean = store.sanitizeArticle(strippedLegacy);
  assert.equal(clean.published, false);
  assert.equal(clean.status, 'draft');
  assert.equal(clean.publishedAt, 0);

  const adminCtx = loadHtmlScriptHelpers('admin.html', ['isDefaultBlogPlaceholderImage', 'isAdminBlogPublished']);
  assert.equal(adminCtx.isAdminBlogPublished(strippedLegacy), false);
  assert.equal(adminCtx.isDefaultBlogPlaceholderImage(DEFAULT_LAPTOP_IMG), true);
  assert.equal(adminCtx.isDefaultBlogPlaceholderImage(REAL_UPLOAD_IMG), false);
});

test('3. Equal-timestamp and status-less newer-timestamp syncs never overwrite explicit drafts', () => {
  const { store } = loadBlogStoreInVm();
  const localDraft = {
    slug: 'dummy-tie-draft',
    title: 'Local Draft',
    category: 'Laptop Repair',
    image: '',
    excerpt: 'Draft excerpt',
    content: '<p>Draft body</p>',
    published: false,
    status: 'draft',
    publishedAt: 0,
    updatedAt: 1000,
    isCustom: true
  };

  // (a) Cloud/server returns stripped record with default laptop image at SAME updatedAt
  const cloudStrippedSameTs = {
    slug: 'dummy-tie-draft',
    title: 'Local Draft',
    category: 'Laptop Repair',
    image: DEFAULT_LAPTOP_IMG,
    excerpt: 'Draft excerpt',
    content: '<p>Draft body</p>',
    updatedAt: 1000,
    isCustom: true
  };
  const mergedA = store.mergeBlogSources([
    { customBlogs: [localDraft], deletedSlugs: [] },
    { customBlogs: [cloudStrippedSameTs], deletedSlugs: [] }
  ]);
  assert.equal(mergedA.customBlogs.length, 1);
  assert.equal(mergedA.customBlogs[0].published, false);
  assert.equal(mergedA.customBlogs[0].status, 'draft');
  assert.equal(mergedA.customBlogs[0].image, '');

  // (b) Cloud/server returns explicit published=true at SAME updatedAt (tie)
  const cloudLiveSameTs = Object.assign({}, localDraft, {
    image: DEFAULT_LAPTOP_IMG,
    published: true,
    status: 'published',
    publishedAt: 1000,
    updatedAt: 1000
  });
  const mergedB = store.mergeBlogSources([
    { customBlogs: [localDraft], deletedSlugs: [] },
    { customBlogs: [cloudLiveSameTs], deletedSlugs: [] }
  ]);
  assert.equal(mergedB.customBlogs[0].published, false);
  assert.equal(mergedB.customBlogs[0].status, 'draft');
  assert.equal(mergedB.customBlogs[0].image, '');

  // (c) Cloud/server returns stripped legacy record even with NEWER updatedAt
  const cloudStrippedNewerTs = Object.assign({}, cloudStrippedSameTs, { updatedAt: 5000 });
  const mergedC = store.mergeBlogSources([
    { customBlogs: [localDraft], deletedSlugs: [] },
    { customBlogs: [cloudStrippedNewerTs], deletedSlugs: [] }
  ]);
  assert.equal(mergedC.customBlogs[0].published, false);
  assert.equal(mergedC.customBlogs[0].status, 'draft');
  assert.equal(mergedC.customBlogs[0].image, '');

  // (d) api/blogs POST merge guard
  const apiCleanIncoming = apiBlogs.sanitizeArticle(cloudStrippedNewerTs);
  const apiMerged = apiBlogs.mergeIncomingArticleWithExisting(localDraft, cloudStrippedNewerTs, apiCleanIncoming);
  assert.equal(apiMerged.published, false);
  assert.equal(apiMerged.status, 'draft');
  assert.equal(apiMerged.image, '');

  // (e) Legacy server.js merge guard
  assert.equal(
    serverBlog.shouldIncomingReplaceServer(
      localDraft,
      serverBlog.sanitizeServerArticle(cloudStrippedSameTs),
      serverBlog.getServerStatusMeta(localDraft),
      serverBlog.getServerStatusMeta(cloudStrippedSameTs)
    ),
    false
  );
  assert.equal(
    serverBlog.shouldIncomingReplaceServer(
      localDraft,
      serverBlog.sanitizeServerArticle(cloudStrippedNewerTs),
      serverBlog.getServerStatusMeta(localDraft),
      serverBlog.getServerStatusMeta(cloudStrippedNewerTs)
    ),
    false
  );
});

test('4. Deliberate publication with real image and newer updatedAt promotes draft cleanly', () => {
  const { store } = loadBlogStoreInVm();
  const localDraft = {
    slug: 'dummy-publish-me',
    title: 'Draft Ready',
    category: 'Laptop Repair',
    image: '',
    excerpt: 'Ready',
    content: '<p>Ready</p>',
    published: false,
    status: 'draft',
    publishedAt: 0,
    updatedAt: 1000,
    isCustom: true
  };
  const deliberatePublish = Object.assign({}, localDraft, {
    image: REAL_UPLOAD_IMG,
    published: true,
    status: 'published',
    publishedAt: 1001,
    updatedAt: 1001
  });

  const merged = store.mergeBlogSources([
    { customBlogs: [localDraft], deletedSlugs: [] },
    { customBlogs: [deliberatePublish], deletedSlugs: [] }
  ]);
  assert.equal(merged.customBlogs[0].published, true);
  assert.equal(merged.customBlogs[0].status, 'published');
  assert.equal(merged.customBlogs[0].image, REAL_UPLOAD_IMG);
  assert.equal(store.isPublishedArticle(merged.customBlogs[0]), true);

  const apiMerged = apiBlogs.mergeIncomingArticleWithExisting(
    localDraft,
    deliberatePublish,
    apiBlogs.sanitizeArticle(deliberatePublish)
  );
  assert.equal(apiMerged.published, true);
  assert.equal(apiMerged.status, 'published');
  assert.equal(apiMerged.image, REAL_UPLOAD_IMG);
});

test('5. All 51 existing migrated live records remain Live and are never falsely extracted as drafts', () => {
  const migrated = JSON.parse(fs.readFileSync(path.join(ROOT, 'migrated_blogs.json'), 'utf8'));
  assert.ok(Array.isArray(migrated) && migrated.length >= 51);
  const { store } = loadBlogStoreInVm({ migratedArticles: migrated });
  const adminCtx = loadHtmlScriptHelpers('admin.html', ['isDefaultBlogPlaceholderImage', 'isAdminBlogPublished']);

  for (const art of migrated) {
    assert.equal(store.isPublishedArticle(art), true, `blog-store must keep migrated live: ${art.slug}`);
    assert.equal(apiBlogs.isPublishedArticle(art), true, `api/blogs must keep migrated live: ${art.slug}`);
    assert.equal(serverBlog.isPublishedServerArticle(art), true, `server.js must keep migrated live: ${art.slug}`);
    assert.equal(seoHelper.isPublishedSeoArticle(art), true, `seo-helper must keep migrated live: ${art.slug}`);
    assert.equal(adminCtx.isAdminBlogPublished(art), true, `admin.html must keep migrated live: ${art.slug}`);
  }

  // extractCustomDelta must not treat untouched migrated articles as custom draft overrides
  assert.deepEqual(Array.from(store.extractCustomDelta(migrated, migrated)), []);

  // Explicit published=true custom record also stays Live and resists status-less legacy overwrites
  const existingLiveCustom = {
    slug: 'dummy-existing-live-custom',
    title: 'Already Live Custom',
    category: 'Laptop Repair',
    image: REAL_UPLOAD_IMG,
    excerpt: 'Live excerpt',
    content: '<p>Live body</p>',
    published: true,
    status: 'published',
    publishedAt: 1000,
    updatedAt: 1000,
    isCustom: true
  };
  assert.equal(store.isPublishedArticle(existingLiveCustom), true);
  assert.equal(apiBlogs.isPublishedArticle(existingLiveCustom), true);
  const legacyNoStatus = {
    slug: 'dummy-existing-live-custom',
    title: 'Already Live Custom',
    category: 'Laptop Repair',
    image: DEFAULT_LAPTOP_IMG,
    excerpt: 'Live excerpt',
    content: '<p>Live body</p>',
    updatedAt: 1500,
    isCustom: true
  };
  const merged = store.mergeBlogSources([
    { customBlogs: [existingLiveCustom], deletedSlugs: [] },
    { customBlogs: [legacyNoStatus], deletedSlugs: [] }
  ]);
  assert.equal(merged.customBlogs[0].published, true);
  assert.equal(merged.customBlogs[0].image, REAL_UPLOAD_IMG);
});

test('6. loadPersistedBlogs keeps local draft intact against stripped cloud response and does not auto-write back on read', async () => {
  const localDraft = {
    slug: 'dummy-sync-draft',
    title: 'Sync Protected Draft',
    category: 'Laptop Repair',
    image: '',
    excerpt: 'Protected',
    content: '<p>Body</p>',
    published: false,
    status: 'draft',
    publishedAt: 0,
    updatedAt: 1000,
    isCustom: true
  };
  const strippedCloudCopy = {
    slug: 'dummy-sync-draft',
    title: 'Sync Protected Draft',
    category: 'Laptop Repair',
    image: DEFAULT_LAPTOP_IMG,
    excerpt: 'Protected',
    content: '<p>Body</p>',
    updatedAt: 1000,
    isCustom: true
  };
  const writes = [];
  const { store } = loadBlogStoreInVm({
    localStorageInit: { fixfly_custom_blogs: JSON.stringify([localDraft]) },
    fetchImpl: async (url, opts) => {
      const method = String((opts && opts.method) || 'GET').toUpperCase();
      if (method !== 'GET') {
        writes.push({ url, method });
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      if (String(url).includes('/api/blogs')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, customBlogs: [strippedCloudCopy], deletedSlugs: [] }) };
      }
      if (String(url).includes('custom_blogs')) {
        return { ok: true, status: 200, json: async () => [strippedCloudCopy] };
      }
      if (String(url).includes('blog_manifest_v2')) {
        return { ok: true, status: 200, json: async () => [{ slug: 'dummy-sync-draft', updatedAt: 1000 }] };
      }
      if (String(url).includes('deleted_blog_slugs')) {
        return { ok: true, status: 200, json: async () => [] };
      }
      return { ok: false, status: 404, json: async () => null };
    }
  });

  const res = await store.loadPersistedBlogs({ reconcile: true, refreshCloudTtl: true });
  const found = res.customBlogs.find(a => a.slug === 'dummy-sync-draft');
  assert.ok(found);
  assert.equal(found.published, false);
  assert.equal(found.status, 'draft');
  assert.equal(found.image, '');
  assert.equal(res.publishedArticles.some(a => a.slug === 'dummy-sync-draft'), false);
  assert.equal(writes.length, 0, 'reconcile read without pending queue must not overwrite cloud/server data');
});

test('7. Static safety checks: no default laptop fallback on write paths and all mirrored assets match', () => {
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.ok(!serverSrc.includes("art.image || 'https://images.unsplash.com/photo-1588872657578-7efd1f1555ed"));

  const html404 = fs.readFileSync(path.join(ROOT, '404.html'), 'utf8');
  assert.ok(!html404.includes("image || 'https://images.unsplash.com/photo-1588872657578-7efd1f1555ed"));
  assert.ok(html404.includes('filterPublishedArticles'));

  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes("!image.toLowerCase().includes('photo-1588872657578-7efd1f1555ed')"));

  const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  assert.ok(adminHtml.includes('isDefaultBlogPlaceholderImage'));

  for (const [src, copies] of [
    ['blog-store.js', ['public/blog-store.js', 'app/src/main/assets/blog-store.js', 'admin-app/src/main/assets/blog-store.js']],
    ['admin.html', ['public/admin.html', 'admin-app/src/main/assets/admin.html']],
    ['index.html', ['public/index.html', 'app/src/main/assets/index.html', 'app/src/main/assets/public/index.html']],
    ['404.html', ['public/404.html', 'app/src/main/assets/404.html', 'app/src/main/assets/public/404.html']]
  ]) {
    const base = fs.readFileSync(path.join(ROOT, src), 'utf8');
    for (const c of copies) {
      assert.equal(fs.readFileSync(path.join(ROOT, c), 'utf8'), base, `${c} must match ${src}`);
    }
  }
});
