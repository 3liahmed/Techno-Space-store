// Product pictures: saved to Vercel Blob when BLOB_READ_WRITE_TOKEN is set
// (needed on Vercel), otherwise to the local public/uploads folder.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const config = require('../config');

const MIME_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => cb(null, Boolean(MIME_EXT[file.mimetype])),
});

// Check the real file bytes, not just the type the browser claims.
function isRealImage(buf) {
  if (!buf || buf.length < 12) return false;
  const jpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp = buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  return jpg || png || webp;
}

// Express middleware: parses the "image" field and sets req.uploadError on problems.
function handleUpload(req, res, next) {
  upload.single('image')(req, res, (err) => {
    if (err) {
      req.uploadError = err.code === 'LIMIT_FILE_SIZE' ? 'Image is larger than 3 MB.' : 'Image upload failed.';
      req.file = undefined;
    } else if (req.file && !isRealImage(req.file.buffer)) {
      req.file = undefined;
      req.uploadError = 'File is not a valid JPG, PNG or WEBP image.';
    } else if (req.file && config.onVercel && !config.blobEnabled) {
      req.file = undefined;
      req.uploadError = 'Picture storage is not set up yet: in Vercel open Storage → create a Blob store and connect it to this project, then redeploy.';
    }
    next();
  });
}

async function saveImage(file) {
  const name = crypto.randomBytes(16).toString('hex') + MIME_EXT[file.mimetype];
  if (config.blobEnabled) {
    const { put } = require('@vercel/blob');
    const blob = await put(`products/${name}`, file.buffer, {
      access: 'public',
      contentType: file.mimetype,
      addRandomSuffix: false,
    });
    return blob.url;
  }
  if (config.onVercel) {
    throw new Error('Picture storage is not set up. Add Vercel Blob storage to the project.');
  }
  await fs.promises.mkdir(config.uploadDir, { recursive: true });
  await fs.promises.writeFile(path.join(config.uploadDir, name), file.buffer);
  return `/uploads/${name}`;
}

async function removeImage(imagePath) {
  if (!imagePath) return;
  try {
    if (imagePath.startsWith('/uploads/')) {
      await fs.promises.unlink(path.join(config.uploadDir, path.basename(imagePath)));
    } else if (config.blobEnabled && /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\//i.test(imagePath)) {
      const { del } = require('@vercel/blob');
      await del(imagePath);
    }
  } catch (err) {
    console.error('[images] could not remove old picture:', err.message);
  }
}

module.exports = { handleUpload, saveImage, removeImage };
