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

module.exports = {
  MAX_IMAGE_BYTES,
  parseDataUrlImage,
  savePrivateBuffer,
  readPrivateFile
};
