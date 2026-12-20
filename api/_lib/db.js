'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { ROOT_DIR, DEFAULT_PUBLIC_SETTINGS, readLocalSeedServices } = require('./config');

let adminSdk = null;
let firestoreInstance = null;
let storageBucketInstance = null;
let initialized = false;
let memoryStore = null;

const LOCAL_STORE_DIR = process.env.FIXFLY_RUNTIME_DIR || (
  process.env.VERCEL
    ? path.join(os.tmpdir(), 'fixfly-runtime')
    : path.join(ROOT_DIR, '.fixfly-runtime')
);
const LOCAL_DB_PATH = path.join(LOCAL_STORE_DIR, 'store.json');

function stripUndefined(value) {
  if (value === undefined) return null;
  if (value === null || typeof value !== 'object') return value;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.filter(v => v !== undefined).map(v => stripUndefined(v));
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined) continue;
    out[k] = stripUndefined(v);
  }
  return out;
}

let lastFirestoreError = '';
let activeFirestoreProjectId = '';
let activeFirestoreDatabaseId = '';
const DEFAULT_PROVISIONED_PROJECT_ID = 'gen-lang-client-0443819490';
const DEFAULT_PROVISIONED_DB_ID = 'ai-studio-android-fixfly-c77eac2e-72ca-4dbb-9d52-2ce4e17c0a21';
const firestoreInstancesByDb = new Map();
const failedDatabaseIds = new Set();

function sanitizeDatabaseId(raw) {
  let s = String(raw || '').replace(/[\r\n\t]+/g, '').trim().replace(/^["']|["']$/g, '').trim();
  const match = s.match(/databases\/([^/\s]+)/i);
  if (match && match[1]) s = match[1].trim();
  return s;
}

function isDatabaseNotFoundError(err) {
  if (!err) return false;
  const code = err.code;
  const msg = String(err.message || err.details || '').toLowerCase();
  return code === 5 || code === 'not-found' || /\b5\s+not_found\b/.test(msg) || /database.*does not exist|database.*not found/.test(msg);
}

function getCandidateDatabaseIds() {
  const out = [];
  const envDb = sanitizeDatabaseId(process.env.FIREBASE_DATABASE_ID);
  if (envDb) out.push(envDb);
  if (activeFirestoreProjectId === DEFAULT_PROVISIONED_PROJECT_ID || !envDb) {
    if (!out.includes(DEFAULT_PROVISIONED_DB_ID)) out.push(DEFAULT_PROVISIONED_DB_ID);
  }
  if (!out.includes('(default)')) out.push('(default)');
  return out;
}

function getFirestoreForDbId(dbId) {
  const cleanId = sanitizeDatabaseId(dbId) || '(default)';
  if (firestoreInstancesByDb.has(cleanId)) {
    return firestoreInstancesByDb.get(cleanId);
  }
  let inst = null;
  if (cleanId && cleanId !== '(default)') {
    const { getFirestore } = require('firebase-admin/firestore');
    inst = getFirestore(adminSdk.app(), cleanId);
  } else {
    inst = adminSdk.firestore();
  }
  try {
    inst.settings({ ignoreUndefinedProperties: true });
  } catch (e) {}
  firestoreInstancesByDb.set(cleanId, inst);
  return inst;
}

function advanceFirestoreDatabase(failedDbId) {
  if (!adminSdk) return false;
  const candidates = getCandidateDatabaseIds();
  const failedKey = sanitizeDatabaseId(failedDbId) || '(default)';
  if (activeFirestoreDatabaseId && activeFirestoreDatabaseId !== failedKey && !failedDatabaseIds.has(activeFirestoreDatabaseId)) {
    return true;
  }
  failedDatabaseIds.add(failedKey);
  const nextDbId = candidates.find(id => !failedDatabaseIds.has(id));
  if (!nextDbId) return false;
  try {
    firestoreInstance = getFirestoreForDbId(nextDbId);
    activeFirestoreDatabaseId = nextDbId;
    lastFirestoreError = '';
    console.warn(`[Fixfly DB] Firestore database "${failedKey}" returned NOT_FOUND; auto-switched to "${nextDbId}"`);
    return true;
  } catch (e) {
    failedDatabaseIds.add(nextDbId);
    return advanceFirestoreDatabase(nextDbId);
  }
}

async function runWithDbFallback(opFn) {
  const maxAttempts = 4;
  let lastErr = null;
  for (let i = 0; i < maxAttempts; i++) {
    const usedDbId = activeFirestoreDatabaseId || '(default)';
    const usedInst = firestoreInstance;
    if (!usedInst) break;
    try {
      return await opFn(usedInst);
    } catch (err) {
      lastErr = err;
      if (isDatabaseNotFoundError(err) && advanceFirestoreDatabase(usedDbId)) {
        continue;
      }
      if (isDatabaseNotFoundError(err)) {
        const tried = Array.from(failedDatabaseIds).join(', ') || usedDbId;
        const friendly = new Error(`Firestore database not found (tried: ${tried}) in project "${activeFirestoreProjectId || 'unknown'}". Set FIREBASE_DATABASE_ID in Vercel Environment Variables and redeploy.`);
        friendly.code = 5;
        lastFirestoreError = friendly.message;
        throw friendly;
      }
      throw err;
    }
  }
  throw lastErr || new Error('Firestore operation failed.');
}

function parseServiceAccountFromEnv() {
  const rawJson = String(
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.FIREBASE_SERVICE_ACCOUNT ||
    process.env.FIREBASE_ADMIN_SDK_JSON ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON ||
    ''
  ).trim();

  if (rawJson) {
    let candidate = rawJson;
    if ((candidate.startsWith('"') && candidate.endsWith('"')) || (candidate.startsWith("'") && candidate.endsWith("'"))) {
      try {
        const unquoted = JSON.parse(candidate);
        if (typeof unquoted === 'string') candidate = unquoted.trim();
        else if (unquoted && typeof unquoted === 'object') candidate = JSON.stringify(unquoted);
      } catch (e) {
        candidate = candidate.slice(1, -1).trim();
      }
    }
    if (!candidate.startsWith('{')) {
      try {
        const decoded = Buffer.from(candidate, 'base64').toString('utf8').trim();
        if (decoded.startsWith('{')) candidate = decoded;
      } catch (e) {}
    }
    let credObj = null;
    try {
      credObj = JSON.parse(candidate);
    } catch (firstErr) {
      // Handle JSON pasted into Vercel UI with literal unescaped newlines inside private_key
      const sanitized = candidate
        .replace(/\r\n/g, '\\n')
        .replace(/\r/g, '\\n')
        .replace(/\n/g, '\\n');
      credObj = JSON.parse(sanitized);
    }
    if (typeof credObj === 'string') {
      credObj = JSON.parse(credObj);
    }
    if (credObj && typeof credObj === 'object') {
      if (typeof credObj.private_key === 'string') {
        credObj.private_key = credObj.private_key
          .replace(/\\\\n/g, '\n')
          .replace(/\\r\\n/g, '\n')
          .replace(/\\n/g, '\n')
          .replace(/\r\n/g, '\n');
      }
      if (typeof credObj.privateKey === 'string') {
        credObj.privateKey = credObj.privateKey
          .replace(/\\\\n/g, '\n')
          .replace(/\\r\\n/g, '\n')
          .replace(/\\n/g, '\n')
          .replace(/\r\n/g, '\n');
      }
    }
    return credObj;
  }

  if (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
    return {
      projectId: String(process.env.FIREBASE_PROJECT_ID).trim().replace(/^["']|["']$/g, ''),
      clientEmail: String(process.env.FIREBASE_CLIENT_EMAIL).trim().replace(/^["']|["']$/g, ''),
      privateKey: String(process.env.FIREBASE_PRIVATE_KEY)
        .replace(/^["']|["']$/g, '')
        .replace(/\\\\n/g, '\n')
        .replace(/\\r\\n/g, '\n')
        .replace(/\\n/g, '\n')
        .replace(/\r\n/g, '\n')
    };
  }

  return null;
}

function initFirebaseAdmin() {
  if (initialized) return;
  initialized = true;

  let credObj = null;
  try {
    credObj = parseServiceAccountFromEnv();
  } catch (parseErr) {
    lastFirestoreError = 'Invalid FIREBASE_SERVICE_ACCOUNT_JSON format: ' + parseErr.message;
    console.error('[Fixfly DB]', lastFirestoreError);
    return;
  }
  if (!credObj) return;

  try {
    adminSdk = require('firebase-admin');
    if (!adminSdk.apps.length) {
      const opts = { credential: adminSdk.credential.cert(credObj) };
      if (process.env.FIREBASE_STORAGE_BUCKET) opts.storageBucket = process.env.FIREBASE_STORAGE_BUCKET;
      adminSdk.initializeApp(opts);
    }
    activeFirestoreProjectId = String(credObj.project_id || credObj.projectId || process.env.FIREBASE_PROJECT_ID || '').trim();
    const candidates = getCandidateDatabaseIds();
    const primaryDbId = candidates[0] || '(default)';
    try {
      firestoreInstance = getFirestoreForDbId(primaryDbId);
      activeFirestoreDatabaseId = primaryDbId;
    } catch (e) {
      firestoreInstance = getFirestoreForDbId('(default)');
      activeFirestoreDatabaseId = '(default)';
    }
    if (process.env.FIREBASE_STORAGE_BUCKET) {
      storageBucketInstance = adminSdk.storage().bucket(process.env.FIREBASE_STORAGE_BUCKET);
    }
    lastFirestoreError = '';
  } catch (err) {
    lastFirestoreError = err.message || 'Firebase Admin init failed';
    console.error('[Fixfly DB] Firebase Admin init error (falling back to local store):', err.message);
    firestoreInstance = null;
    storageBucketInstance = null;
  }
}

function getFirestoreError() {
  initFirebaseAdmin();
  return lastFirestoreError;
}

function getFirestoreDiagnostics() {
  initFirebaseAdmin();
  return {
    active: Boolean(firestoreInstance),
    mode: firestoreInstance ? 'firestore' : 'temporary_local_fallback',
    projectId: activeFirestoreProjectId || null,
    databaseId: activeFirestoreDatabaseId || null,
    error: lastFirestoreError || null
  };
}

async function verifyFirestoreConnection() {
  initFirebaseAdmin();
  if (!firestoreInstance) {
    return {
      ok: false,
      active: false,
      mode: 'temporary_local_fallback',
      projectId: activeFirestoreProjectId || null,
      databaseId: activeFirestoreDatabaseId || null,
      error: lastFirestoreError || 'FIREBASE_SERVICE_ACCOUNT_JSON is not set in Vercel Environment Variables.'
    };
  }
  try {
    const now = new Date().toISOString();
    const snap = await runWithDbFallback(async fsInst => {
      const pingRef = fsInst.collection('businessSettings').doc('health_ping');
      await pingRef.set({ ok: true, checkedAt: now }, { merge: true });
      return pingRef.get();
    });
    return {
      ok: snap.exists,
      active: true,
      mode: 'firestore',
      projectId: activeFirestoreProjectId || null,
      databaseId: activeFirestoreDatabaseId || '(default)',
      checkedAt: now,
      error: null
    };
  } catch (err) {
    lastFirestoreError = err.message || 'Firestore read/write failed';
    return {
      ok: false,
      active: true,
      mode: 'firestore_error',
      projectId: activeFirestoreProjectId || null,
      databaseId: activeFirestoreDatabaseId || '(default)',
      error: lastFirestoreError
    };
  }
}

function getLocalStore() {
  try {
    if (fs.existsSync(LOCAL_DB_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_DB_PATH, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        parsed.collections = parsed.collections || {};
        parsed.subcollections = parsed.subcollections || {};
        parsed.counters = parsed.counters || {};
        memoryStore = parsed;
        return parsed;
      }
    }
  } catch (e) {}
  if (memoryStore) return memoryStore;
  memoryStore = { collections: {}, subcollections: {}, counters: {} };
  return memoryStore;
}

function saveLocalStore(store) {
  memoryStore = store;
  try {
    fs.mkdirSync(LOCAL_STORE_DIR, { recursive: true });
    const tmp = LOCAL_DB_PATH + '.tmp-' + process.pid + '-' + Date.now();
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, LOCAL_DB_PATH);
  } catch (err) {
    console.error('[Fixfly DB] Local store write warning (using in-memory store):', err.message);
  }
}

function isFirestoreActive() {
  initFirebaseAdmin();
  return Boolean(firestoreInstance);
}

function getStorageBucket() {
  initFirebaseAdmin();
  return storageBucketInstance;
}

function getAuthAdmin() {
  initFirebaseAdmin();
  if (!adminSdk || !adminSdk.apps || !adminSdk.apps.length) return null;
  try {
    return adminSdk.auth();
  } catch (e) {
    return null;
  }
}

function newId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

// Warm-container Firestore collection, query, doc & subcollection cache + in-flight dedupe
// Drastically reduces Firestore reads on Spark/Blaze tiers while invalidating
// immediately on every write so mutations are always 100% consistent.
const FIRESTORE_CACHE_TTL_MS = 180000;
const STATIC_CACHE_TTL_MS = 1800000;     // 30 min for settings, services, blogs, engineers
const OPERATIONAL_CACHE_TTL_MS = 300000; // 5 min for bookings, customers, invoices, claims, earnings
const SIGNAL_CACHE_TTL_MS = 180000;      // 3 min for engineerAlertSignal (instantly updated on setDoc)
const QUOTA_COOLDOWN_MS = 5 * 60 * 1000; // 5 min circuit-breaker cooldown after RESOURCE_EXHAUSTED

const STATIC_COLLECTIONS = new Set([
  'businessSettings',
  'adminSecrets',
  'services',
  'products',
  'software',
  'cmsBlogs',
  'cmsDeletedBlogs',
  'engineers'
]);
const OPERATIONAL_COLLECTIONS = new Set([
  'bookings',
  'customers',
  'invoices',
  'payments',
  'warrantyClaims',
  'amcEnquiries',
  'adminNotifications',
  'mailMessages',
  'engineerEarnings',
  'notificationLogs',
  'whatsappMessages',
  'shortLinks'
]);

function getTtlForCollection(colKey) {
  if (STATIC_COLLECTIONS.has(colKey)) return STATIC_CACHE_TTL_MS;
  if (OPERATIONAL_COLLECTIONS.has(colKey)) return OPERATIONAL_CACHE_TTL_MS;
  if (colKey === 'engineerAlertSignal') return SIGNAL_CACHE_TTL_MS;
  return FIRESTORE_CACHE_TTL_MS;
}

const collectionCache = new Map();       // col -> { rows, expiresAt }
const inFlightCollections = new Map();   // col -> Promise<Array>
const docCache = new Map();              // "col/id" -> { doc, expiresAt }
const inFlightDocs = new Map();          // "col/id" -> Promise<Object|null>
const queryCache = new Map();            // "col|field|value" -> { rows, expiresAt }
const inFlightQueries = new Map();       // "col|field|value" -> Promise<Array>
const subCollectionCache = new Map();    // "parent/id/sub" -> { rows, expiresAt }
const inFlightSubCollections = new Map();// "parent/id/sub" -> Promise<Array>
let quotaExhaustedUntil = 0;

function isQuotaError(err) {
  const msg = String((err && err.message) || err || '').toLowerCase();
  return msg.includes('resource_exhausted') || msg.includes('quota exceeded') || Number(err && err.code) === 8;
}

function markQuotaExhausted() {
  quotaExhaustedUntil = Date.now() + QUOTA_COOLDOWN_MS;
}

function isQuotaCooldownActive() {
  return quotaExhaustedUntil > Date.now();
}

function buildFriendlyQuotaError() {
  const err = new Error('Firebase daily free read quota reached (50,000 reads/day). Your old tasks are 100% safe in Firestore — auto-refresh is turned OFF. Quota resets daily at 12:30 PM IST (or upgrade Firebase to Blaze).');
  err.statusCode = 429;
  err.code = 'FIRESTORE_QUOTA_EXCEEDED';
  return err;
}

function invalidateCollectionCache(collection, id = null) {
  if (!collection) {
    collectionCache.clear();
    docCache.clear();
    queryCache.clear();
    subCollectionCache.clear();
    return;
  }
  const colKey = String(collection);
  collectionCache.delete(colKey);
  for (const k of Array.from(queryCache.keys())) {
    if (k.startsWith(`${colKey}|`)) queryCache.delete(k);
  }
  if (id != null) {
    docCache.delete(`${colKey}/${String(id)}`);
  } else {
    for (const k of Array.from(docCache.keys())) {
      if (k.startsWith(`${colKey}/`)) docCache.delete(k);
    }
  }
}

function invalidateSubCollectionCache(parentCollection, parentId, subCollection) {
  const key = `${String(parentCollection)}/${String(parentId)}/${String(subCollection)}`;
  subCollectionCache.delete(key);
}

async function getDoc(collection, id) {
  if (!id) return null;
  initFirebaseAdmin();
  const colKey = String(collection);
  const docId = String(id);
  const cacheKey = `${colKey}/${docId}`;
  if (firestoreInstance) {
    const now = Date.now();
    const cached = docCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.doc ? Object.assign({}, cached.doc) : null;
    }
    // Check if full collection cache is already warm & non-expired (0 extra Firestore reads!)
    const colCached = collectionCache.get(colKey);
    if (colCached && colCached.expiresAt > now && Array.isArray(colCached.rows)) {
      const found = colCached.rows.find(r => r && String(r.id) === docId) || null;
      docCache.set(cacheKey, { doc: found, expiresAt: colCached.expiresAt });
      return found ? Object.assign({}, found) : null;
    }
    if (isQuotaCooldownActive()) {
      if (cached) return cached.doc ? Object.assign({}, cached.doc) : null;
      if (colCached && Array.isArray(colCached.rows)) {
        const staleFound = colCached.rows.find(r => r && String(r.id) === docId) || null;
        return staleFound ? Object.assign({}, staleFound) : null;
      }
      throw buildFriendlyQuotaError();
    }
    if (inFlightDocs.has(cacheKey)) {
      const val = await inFlightDocs.get(cacheKey);
      return val ? Object.assign({}, val) : null;
    }
    const fetchPromise = runWithDbFallback(fsInst => fsInst.collection(colKey).doc(docId).get()).then(snap => {
      const val = snap.exists ? Object.assign({ id: snap.id }, snap.data()) : null;
      docCache.set(cacheKey, { doc: val, expiresAt: Date.now() + getTtlForCollection(colKey) });
      inFlightDocs.delete(cacheKey);
      return val;
    }).catch(err => {
      inFlightDocs.delete(cacheKey);
      if (isQuotaError(err)) {
        markQuotaExhausted();
        if (cached) return cached.doc ? Object.assign({}, cached.doc) : null;
        throw buildFriendlyQuotaError();
      }
      throw err;
    });
    inFlightDocs.set(cacheKey, fetchPromise);
    const val = await fetchPromise;
    return val ? Object.assign({}, val) : null;
  }
  const store = getLocalStore();
  const col = store.collections[collection] || {};
  return col[id] ? JSON.parse(JSON.stringify(col[id])) : null;
}

async function setDoc(collection, id, data, merge = false) {
  initFirebaseAdmin();
  const colKey = String(collection);
  const docId = String(id || newId(colKey.slice(0, 3)));
  const cacheKey = `${colKey}/${docId}`;
  const prevCached = docCache.get(cacheKey);
  const prevColCached = collectionCache.get(colKey);
  const prevFromCol = (!prevCached || !prevCached.doc) && prevColCached && Array.isArray(prevColCached.rows)
    ? prevColCached.rows.find(r => r && String(r.id) === docId) || null
    : null;
  const prevDoc = (prevCached && prevCached.doc) || prevFromCol || null;

  invalidateCollectionCache(colKey, docId);
  const payload = stripUndefined(Object.assign({}, data, { id: docId }));
  if (firestoreInstance) {
    const resultDoc = await runWithDbFallback(async fsInst => {
      await fsInst.collection(colKey).doc(docId).set(payload, { merge });
      if (!merge) return Object.assign({}, payload);
      if (prevDoc) return Object.assign({}, prevDoc, payload);
      const snap = await fsInst.collection(colKey).doc(docId).get();
      return snap.exists ? Object.assign({ id: snap.id }, snap.data()) : Object.assign({}, payload);
    });
    invalidateCollectionCache(colKey, docId);
    docCache.set(cacheKey, { doc: resultDoc, expiresAt: Date.now() + getTtlForCollection(colKey) });
    return Object.assign({}, resultDoc);
  }
  const store = getLocalStore();
  store.collections[collection] = store.collections[collection] || {};
  if (merge && store.collections[collection][docId]) {
    store.collections[collection][docId] = Object.assign({}, store.collections[collection][docId], payload);
  } else {
    store.collections[collection][docId] = payload;
  }
  saveLocalStore(store);
  return JSON.parse(JSON.stringify(store.collections[collection][docId]));
}

async function deleteDoc(collection, id) {
  if (!id) return false;
  initFirebaseAdmin();
  invalidateCollectionCache(collection, id);
  if (firestoreInstance) {
    await runWithDbFallback(fsInst => fsInst.collection(collection).doc(String(id)).delete());
    invalidateCollectionCache(collection, id);
    return true;
  }
  const store = getLocalStore();
  if (store.collections[collection] && store.collections[collection][id]) {
    delete store.collections[collection][id];
    saveLocalStore(store);
    return true;
  }
  return false;
}

async function listCollection(collection, filterFn = null, options = null) {
  initFirebaseAdmin();
  const colKey = String(collection);
  const bypassCache = Boolean(options && options.fresh);
  let rows = [];
  if (firestoreInstance) {
    const now = Date.now();
    const cached = collectionCache.get(colKey);
    if (!bypassCache && cached && cached.expiresAt > now) {
      rows = cached.rows;
    } else if (!bypassCache && isQuotaCooldownActive()) {
      if (cached && Array.isArray(cached.rows)) {
        rows = cached.rows;
      } else {
        throw buildFriendlyQuotaError();
      }
    } else if (!bypassCache && inFlightCollections.has(colKey)) {
      rows = await inFlightCollections.get(colKey);
    } else {
      const fetchPromise = runWithDbFallback(fsInst => fsInst.collection(colKey).get()).then(snap => {
        const list = snap.docs.map(d => Object.assign({ id: d.id }, d.data()));
        const exp = Date.now() + getTtlForCollection(colKey);
        collectionCache.set(colKey, { rows: list, expiresAt: exp });
        // Warm individual docCache entries so subsequent getDoc() calls cost 0 reads
        const limit = Math.min(list.length, 500);
        for (let i = 0; i < limit; i++) {
          const item = list[i];
          if (item && item.id) {
            docCache.set(`${colKey}/${item.id}`, { doc: item, expiresAt: exp });
          }
        }
        inFlightCollections.delete(colKey);
        return list;
      }).catch(err => {
        inFlightCollections.delete(colKey);
        if (isQuotaError(err)) {
          markQuotaExhausted();
          if (cached && Array.isArray(cached.rows)) {
            return cached.rows;
          }
          throw buildFriendlyQuotaError();
        }
        throw err;
      });
      inFlightCollections.set(colKey, fetchPromise);
      rows = await fetchPromise;
    }
  } else {
    const store = getLocalStore();
    const col = store.collections[collection] || {};
    rows = Object.values(col).map(r => JSON.parse(JSON.stringify(r)));
  }
  return typeof filterFn === 'function' ? rows.filter(filterFn) : rows.slice();
}

/**
 * Indexed equality query (`where(field, '==', value)`) with full cache reuse.
 * Reads ONLY matching documents instead of scanning the entire collection!
 */
async function queryWhere(collection, field, value, options = null) {
  initFirebaseAdmin();
  if (value === undefined || value === null || value === '') return [];
  const colKey = String(collection);
  const fieldKey = String(field);
  const bypassCache = Boolean(options && options.fresh);

  if (!firestoreInstance) {
    const store = getLocalStore();
    const col = store.collections[colKey] || {};
    return Object.values(col)
      .filter(r => r && r[fieldKey] === value)
      .map(r => JSON.parse(JSON.stringify(r)));
  }

  const now = Date.now();
  // 1) If the entire collection is already cached & fresh, filter in memory (0 Firestore reads!)
  const colCached = collectionCache.get(colKey);
  if (!bypassCache && colCached && colCached.expiresAt > now && Array.isArray(colCached.rows)) {
    return colCached.rows.filter(r => r && r[fieldKey] === value).map(r => Object.assign({}, r));
  }

  const qKey = `${colKey}|${fieldKey}|${String(value)}`;
  const qCached = queryCache.get(qKey);
  if (!bypassCache && qCached && qCached.expiresAt > now) {
    return qCached.rows.map(r => Object.assign({}, r));
  }

  if (!bypassCache && isQuotaCooldownActive()) {
    if (qCached && Array.isArray(qCached.rows)) return qCached.rows.map(r => Object.assign({}, r));
    if (colCached && Array.isArray(colCached.rows)) {
      return colCached.rows.filter(r => r && r[fieldKey] === value).map(r => Object.assign({}, r));
    }
    throw buildFriendlyQuotaError();
  }

  if (!bypassCache && inFlightQueries.has(qKey)) {
    const resRows = await inFlightQueries.get(qKey);
    return resRows.map(r => Object.assign({}, r));
  }

  const fetchPromise = runWithDbFallback(fsInst =>
    fsInst.collection(colKey).where(fieldKey, '==', value).get()
  ).then(snap => {
      const list = snap.docs.map(d => Object.assign({ id: d.id }, d.data()));
      const exp = Date.now() + getTtlForCollection(colKey);
      queryCache.set(qKey, { rows: list, expiresAt: exp });
      for (const item of list) {
        if (item && item.id) {
          docCache.set(`${colKey}/${item.id}`, { doc: item, expiresAt: exp });
        }
      }
      inFlightQueries.delete(qKey);
      return list;
    })
    .catch(err => {
      inFlightQueries.delete(qKey);
      if (isQuotaError(err)) {
        markQuotaExhausted();
        if (qCached && Array.isArray(qCached.rows)) return qCached.rows;
        if (colCached && Array.isArray(colCached.rows)) {
          return colCached.rows.filter(r => r && r[fieldKey] === value);
        }
        throw buildFriendlyQuotaError();
      }
      throw err;
    });

  inFlightQueries.set(qKey, fetchPromise);
  const rows = await fetchPromise;
  return rows.map(r => Object.assign({}, r));
}

async function setSubDoc(parentCollection, parentId, subCollection, docId, data, merge = false) {
  initFirebaseAdmin();
  const id = String(docId || newId(subCollection.slice(0, 3)));
  const payload = stripUndefined(Object.assign({}, data, { id }));
  invalidateSubCollectionCache(parentCollection, parentId, subCollection);
  if (firestoreInstance) {
    const outDoc = await runWithDbFallback(async fsInst => {
      const ref = fsInst.collection(parentCollection).doc(String(parentId)).collection(subCollection).doc(id);
      await ref.set(payload, { merge });
      if (!merge) return Object.assign({}, payload);
      const snap = await ref.get();
      return snap.exists ? Object.assign({ id: snap.id }, snap.data()) : payload;
    });
    invalidateSubCollectionCache(parentCollection, parentId, subCollection);
    return outDoc;
  }
  const store = getLocalStore();
  const key = `${parentCollection}/${parentId}/${subCollection}`;
  store.subcollections[key] = store.subcollections[key] || {};
  if (merge && store.subcollections[key][id]) {
    store.subcollections[key][id] = Object.assign({}, store.subcollections[key][id], payload);
  } else {
    store.subcollections[key][id] = payload;
  }
  saveLocalStore(store);
  return JSON.parse(JSON.stringify(store.subcollections[key][id]));
}

async function listSubCollection(parentCollection, parentId, subCollection, options = null) {
  initFirebaseAdmin();
  const subKey = `${String(parentCollection)}/${String(parentId)}/${String(subCollection)}`;
  const bypassCache = Boolean(options && options.fresh);
  if (firestoreInstance) {
    const now = Date.now();
    const cached = subCollectionCache.get(subKey);
    if (!bypassCache && cached && cached.expiresAt > now) {
      return cached.rows.map(r => Object.assign({}, r));
    }
    if (!bypassCache && isQuotaCooldownActive()) {
      if (cached && Array.isArray(cached.rows)) return cached.rows.map(r => Object.assign({}, r));
      throw buildFriendlyQuotaError();
    }
    if (!bypassCache && inFlightSubCollections.has(subKey)) {
      const resRows = await inFlightSubCollections.get(subKey);
      return resRows.map(r => Object.assign({}, r));
    }
    const fetchPromise = runWithDbFallback(fsInst =>
      fsInst.collection(parentCollection).doc(String(parentId)).collection(subCollection).get()
    ).then(snap => {
        const list = snap.docs.map(d => Object.assign({ id: d.id }, d.data()));
        subCollectionCache.set(subKey, { rows: list, expiresAt: Date.now() + OPERATIONAL_CACHE_TTL_MS });
        inFlightSubCollections.delete(subKey);
        return list;
      })
      .catch(err => {
        inFlightSubCollections.delete(subKey);
        if (isQuotaError(err)) {
          markQuotaExhausted();
          if (cached && Array.isArray(cached.rows)) return cached.rows;
          throw buildFriendlyQuotaError();
        }
        throw err;
      });
    inFlightSubCollections.set(subKey, fetchPromise);
    const rows = await fetchPromise;
    return rows.map(r => Object.assign({}, r));
  }
  const store = getLocalStore();
  const col = store.subcollections[subKey] || {};
  return Object.values(col).map(r => JSON.parse(JSON.stringify(r)));
}

async function deleteSubCollection(parentCollection, parentId, subCollection) {
  if (!parentId) return 0;
  initFirebaseAdmin();
  invalidateSubCollectionCache(parentCollection, parentId, subCollection);
  if (firestoreInstance) {
    const deletedCount = await runWithDbFallback(async fsInst => {
      const snap = await fsInst.collection(parentCollection).doc(String(parentId)).collection(subCollection).get();
      if (!snap.empty) {
        await Promise.all(snap.docs.map(d => d.ref.delete()));
      }
      return snap.docs.length;
    });
    invalidateSubCollectionCache(parentCollection, parentId, subCollection);
    return deletedCount;
  }
  const store = getLocalStore();
  const key = `${parentCollection}/${parentId}/${subCollection}`;
  const existing = store.subcollections[key];
  if (existing && typeof existing === 'object') {
    const count = Object.keys(existing).length;
    delete store.subcollections[key];
    saveLocalStore(store);
    return count;
  }
  return 0;
}

async function nextCounter(counterName) {
  initFirebaseAdmin();
  if (firestoreInstance) {
    return runWithDbFallback(async fsInst => {
      const ref = fsInst.collection('counters').doc(String(counterName));
      return fsInst.runTransaction(async tx => {
        const snap = await tx.get(ref);
        const current = snap.exists ? Number(snap.data().value || 0) : 0;
        const updated = current + 1;
        tx.set(ref, { value: updated, updatedAt: new Date().toISOString() }, { merge: true });
        return updated;
      });
    });
  }
  const store = getLocalStore();
  const current = Number(store.counters[counterName] || 0);
  const updated = current + 1;
  store.counters[counterName] = updated;
  saveLocalStore(store);
  return updated;
}

async function getPublicSettings() {
  const doc = await getDoc('businessSettings', 'public');
  return Object.assign({}, DEFAULT_PUBLIC_SETTINGS, doc || {});
}

async function ensureSeedServices() {
  const existing = await listCollection('services');
  if (existing.length > 0) return existing;
  const seed = readLocalSeedServices();
  for (let i = 0; i < seed.length; i++) {
    const s = seed[i];
    const id = s.id || s.key || `svc_${i + 1}`;
    await setDoc('services', id, Object.assign({ active: true, sortOrder: i + 1 }, s, { id }), true);
  }
  return listCollection('services');
}

function readLocalJsonSeed(relPath) {
  try {
    const raw = fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

async function ensureSeedProducts(opts) {
  const existing = await listCollection('products', null, opts);
  if (existing.length > 0) return existing;
  const seed = readLocalJsonSeed('data/amazon_products.json');
  for (let i = 0; i < seed.length; i++) {
    const p = seed[i];
    if (!p || !p.title) continue;
    const id = String(p.id || `prod-${i + 1}`);
    await setDoc('products', id, Object.assign({ itemType: 'hardware', sortOrder: i + 1 }, p, { id }), true);
  }
  return listCollection('products');
}

async function ensureSeedSoftware(opts) {
  const existing = await listCollection('software', null, opts);
  if (existing.length > 0) return existing;
  const seed = readLocalJsonSeed('data/software_products.json');
  for (let i = 0; i < seed.length; i++) {
    const s = seed[i];
    if (!s || !s.title) continue;
    const id = String(s.id || `sw-${i + 1}`);
    await setDoc('software', id, Object.assign({ sortOrder: i + 1 }, s, { id }), true);
  }
  return listCollection('software');
}

async function getIdempotencyRecord(key) {
  if (!key) return null;
  const hash = crypto.createHash('sha256').update(String(key)).digest('hex');
  return getDoc('idempotencyKeys', hash);
}

async function saveIdempotencyRecord(key, payload) {
  if (!key) return null;
  const hash = crypto.createHash('sha256').update(String(key)).digest('hex');
  return setDoc('idempotencyKeys', hash, {
    response: payload,
    createdAt: new Date().toISOString()
  });
}

async function getIntegrationSecrets() {
  try {
    const doc = await getDoc('adminSecrets', 'integrations');
    return doc && typeof doc === 'object' ? doc : {};
  } catch (e) {
    return {};
  }
}

async function saveIntegrationSecrets(patch) {
  const existing = await getIntegrationSecrets();
  const merged = Object.assign({}, existing, patch || {}, {
    updatedAt: new Date().toISOString()
  });
  return setDoc('adminSecrets', 'integrations', merged, true);
}

module.exports = {
  isFirestoreActive,
  getFirestoreError,
  getFirestoreDiagnostics,
  verifyFirestoreConnection,
  getStorageBucket,
  getAuthAdmin,
  newId,
  getDoc,
  setDoc,
  deleteDoc,
  listCollection,
  queryWhere,
  invalidateCollectionCache,
  setSubDoc,
  listSubCollection,
  deleteSubCollection,
  nextCounter,
  getPublicSettings,
  getIntegrationSecrets,
  saveIntegrationSecrets,
  ensureSeedServices,
  ensureSeedProducts,
  ensureSeedSoftware,
  getIdempotencyRecord,
  saveIdempotencyRecord,
  LOCAL_STORE_DIR
};
