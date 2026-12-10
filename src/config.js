require('dotenv').config();

const env = process.env;
const isProd = env.NODE_ENV === 'production';
// Running on Vercel? Vercel always serves HTTPS and sits behind its own proxy.
const onVercel = Boolean(env.VERCEL);
const vercelUrl = env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '';

function required(name) {
  const v = env[name];
  if (!v || v === 'change-me') {
    throw new Error(`Missing required setting ${name} in .env`);
  }
  return v;
}

// Session-signing key. Uses JWT_SECRET if you set one (at least 32 characters).
// Otherwise it is derived from DATABASE_URL, which is already secret – so on
// Vercel nothing extra has to be typed in. Anyone who knows DATABASE_URL could
// read the whole database anyway, so this adds no new risk.
function resolveJwtSecret() {
  const explicit = env.JWT_SECRET;
  if (explicit && explicit !== 'change-me') {
    if (explicit.length < 32) throw new Error('JWT_SECRET must be at least 32 characters long.');
    return explicit;
  }
  if (env.DATABASE_URL) {
    return require('crypto').createHash('sha256').update(`techno-space-session:${env.DATABASE_URL}`).digest('hex');
  }
  return required('JWT_SECRET');
}

const config = {
  isProd,
  port: parseInt(env.PORT || '3000', 10),
  onVercel,
  publicUrl: (env.PUBLIC_URL || vercelUrl || `http://localhost:${env.PORT || 3000}`).replace(/\/+$/, ''),
  forceHttps: onVercel ? env.FORCE_HTTPS !== 'false' : env.FORCE_HTTPS === 'true',
  trustProxy: onVercel ? 1 : env.TRUST_PROXY ? Number(env.TRUST_PROXY) || env.TRUST_PROXY : 0,
  ssl: {
    keyPath: env.SSL_KEY_PATH || '',
    certPath: env.SSL_CERT_PATH || '',
    redirectPort: parseInt(env.HTTP_REDIRECT_PORT || '80', 10),
  },
  jwtSecret: resolveJwtSecret(),
  adminUsername: (env.ADMIN_USERNAME || '').trim(),
  // Where product pictures are saved. On a host, point this at a persistent disk.
  // Vercel Blob storage for pictures (needed on Vercel, where files on disk are not kept).
  blobEnabled: Boolean(env.BLOB_READ_WRITE_TOKEN),
  uploadDir: env.UPLOAD_DIR || require('path').join(__dirname, '..', 'public', 'uploads'),
  store: {
    name: env.STORE_NAME || 'Techno Space',
    whatsapp: (env.STORE_WHATSAPP || '201558420517').replace(/\D/g, ''),
  },
  socials: [
    { key: 'instagram', label: 'Instagram', url: env.SOCIAL_INSTAGRAM },
    { key: 'facebook', label: 'Facebook', url: env.SOCIAL_FACEBOOK },
    { key: 'tiktok', label: 'TikTok', url: env.SOCIAL_TIKTOK },
    { key: 'youtube', label: 'YouTube', url: env.SOCIAL_YOUTUBE },
  ].filter((s) => s.url && /^https:\/\//.test(s.url)),
  notify: {
    provider: (env.NOTIFY_PROVIDER || 'none').toLowerCase(),
    callmebotKey: env.CALLMEBOT_API_KEY || '',
    cloudToken: env.WHATSAPP_CLOUD_TOKEN || '',
    cloudPhoneNumberId: env.WHATSAPP_CLOUD_PHONE_NUMBER_ID || '',
  },
};


// HTTPS is mandatory in production.
if (onVercel && !config.blobEnabled) {
  console.warn('⚠ BLOB_READ_WRITE_TOKEN is not set – product pictures cannot be uploaded on Vercel. Add Vercel Blob storage to the project.');
}

if (isProd && !config.forceHttps) {
  throw new Error('In production FORCE_HTTPS must be "true". Refusing to start over plain HTTP.');
}
if (isProd && !config.publicUrl.startsWith('https://')) {
  throw new Error('In production PUBLIC_URL must start with https://');
}

module.exports = config;
