'use strict';

const fs = require('fs');
const path = require('path');
const db = require('./db');

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_MIME = new Map([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['application/pdf', 'pdf']
]);

function getLocalFilesDir() {
  return path.join(db.LOCAL_STORE_DIR, 'private-files');
}

function parseDataUrlImage(input, fallbackName = 'attachment') {
  const dataUrl = typeof input === 'string' ? input : (input && input.dataUrl);
  const fileName = (input && input.fileName) || fallbackName;
  if (!dataUrl || typeof dataUrl !== 'string') {
    throw new Error('Invalid image payload.');
  }
  const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    throw new Error('Only JPG, PNG, or WEBP images are allowed.');
  }
  const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length) throw new Error('Uploaded image is empty.');
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error('Each uploaded image must be 5 MB or smaller.');
  }
  return { mime, buffer, fileName: String(fileName).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) };
}

async function savePrivateBuffer({ buffer, mime, fileName, ownerCustomerId, bookingId, purpose }) {
  const ext = ALLOWED_MIME.get(mime) || 'bin';
  const fileId = db.newId('file');
  const safeName = (fileName || `${fileId}.${ext}`).replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `private/${purpose || 'files'}/${bookingId || 'general'}/${fileId}.${ext}`;

  const bucket = db.getStorageBucket();
  let backend = 'local';
  if (bucket) {
    const file = bucket.file(storagePath);
    await file.save(buffer, {
      contentType: mime,
      resumable: false,
      metadata: {
        cacheControl: 'private, max-age=3600',
        metadata: { ownerCustomerId: ownerCustomerId || '', bookingId: bookingId || '', purpose: purpose || '' }
      }
    });
    backend = 'gcs';
  } else {
    const localAbs = path.join(getLocalFilesDir(), `${fileId}.${ext}`);
    fs.mkdirSync(path.dirname(localAbs), { recursive: true });
    fs.writeFileSync(localAbs, buffer);
    backend = 'local';
  }

  const meta = await db.setDoc('privateFiles', fileId, {
    fileName: safeName,
    mime,
    size: buffer.length,
    ext,
    storagePath,
    backend,
    ownerCustomerId: ownerCustomerId || null,
    bookingId: bookingId || null,
    purpose: purpose || 'attachment',
    createdAt: new Date().toISOString()
  });

  return Object.assign({}, meta, { url: `/api/files?id=${encodeURIComponent(fileId)}` });
}

async function readPrivateFile(fileId) {
  const meta = await db.getDoc('privateFiles', fileId);
  if (!meta) return null;

  let buffer = null;
  if (meta.backend === 'gcs') {
    const bucket = db.getStorageBucket();
    if (!bucket) return null;
    const [downloaded] = await bucket.file(meta.storagePath).download();
    buffer = downloaded;
  } else {
    const localAbs = path.join(getLocalFilesDir(), `${meta.id}.${meta.ext || 'bin'}`);
    if (!fs.existsSync(localAbs)) return null;
    buffer = fs.readFileSync(localAbs);
  }
  return { meta, buffer };
}

const crypto = require('crypto');
const cloudinaryHelper = require('../../cloudinary-config');

function getCloudinaryConfig() {
  const baseCfg = (cloudinaryHelper && cloudinaryHelper.config) || {};
  const cloudName = String(process.env.CLOUDINARY_CLOUD_NAME || baseCfg.cloudName || '').trim();
  const uploadPreset = String(process.env.CLOUDINARY_UPLOAD_PRESET || baseCfg.uploadPreset || '').trim();
  const apiKey = String(process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = String(process.env.CLOUDINARY_API_SECRET || '').trim();
  const folder = String(process.env.CLOUDINARY_FOLDER || baseCfg.folder || 'fixfly').trim() || 'fixfly';
  const signedReady = Boolean(cloudName && apiKey && apiSecret);
  const unsignedReady = Boolean(cloudName && uploadPreset);
  return {
    configured: signedReady || unsignedReady,
    mode: signedReady ? 'signed' : (unsignedReady ? 'unsigned' : 'unconfigured'),
    cloudName,
    uploadPreset,
    apiKey,
    apiSecret,
    folder
  };
}

function isValidCloudinaryImageUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /^https:\/\/res\.cloudinary\.com\/[a-z0-9_-]+\/image\/upload\/.+$/i.test(url.trim());
}

async function uploadDataUrlToCloudinary({ dataUrl, fileName = 'reschedule.jpg', folder = 'fixfly/reschedules' }) {
  const cfg = getCloudinaryConfig();
  if (!cfg.configured || !cfg.cloudName) return null;

  const cleanFolder = String(folder || cfg.folder || 'fixfly').replace(/[^a-zA-Z0-9/_-]/g, '') || 'fixfly';
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/upload`;
  const params = new URLSearchParams();
  params.set('file', dataUrl);
  params.set('folder', cleanFolder);

  if (cfg.apiKey && cfg.apiSecret) {
    const timestamp = Math.floor(Date.now() / 1000);
    const sigStr = `folder=${cleanFolder}&timestamp=${timestamp}${cfg.apiSecret}`;
    const signature = crypto.createHash('sha1').update(sigStr).digest('hex');
    params.set('api_key', cfg.apiKey);
    params.set('timestamp', String(timestamp));
    params.set('signature', signature);
  } else if (cfg.uploadPreset) {
    params.set('upload_preset', cfg.uploadPreset);
  } else {
    return null;
  }

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.secure_url) {
    throw new Error((data.error && data.error.message) || `Cloudinary upload failed (${resp.status})`);
  }
  const optimizedUrl = (cloudinaryHelper && typeof cloudinaryHelper.optimizeUrl === 'function')
    ? cloudinaryHelper.optimizeUrl(data.secure_url)
    : data.secure_url;
  return {
    fileId: data.public_id || db.newId('cld'),
    publicId: data.public_id || '',
    url: optimizedUrl,
    rawUrl: data.secure_url,
    fileName: String(fileName || 'photo.jpg').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80),
    provider: 'cloudinary'
  };
}

module.exports = {
  MAX_IMAGE_BYTES,
  parseDataUrlImage,
  savePrivateBuffer,
  readPrivateFile,
  getCloudinaryConfig,
  isValidCloudinaryImageUrl,
  uploadDataUrlToCloudinary
};
