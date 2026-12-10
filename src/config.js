require('dotenv').config();

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function required(name) {
  const v = env[name];
  if (!v || v === 'change-me') {
    throw new Error(`Missing required setting ${name} in .env`);
  }
  return v;
}

const config = {
  isProd,
  port: parseInt(env.PORT || '3000', 10),
  publicUrl: (env.PUBLIC_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/+$/, ''),
  forceHttps: env.FORCE_HTTPS === 'true',
  trustProxy: env.TRUST_PROXY ? Number(env.TRUST_PROXY) || env.TRUST_PROXY : 0,
  ssl: {
    keyPath: env.SSL_KEY_PATH || '',
    certPath: env.SSL_CERT_PATH || '',
    redirectPort: parseInt(env.HTTP_REDIRECT_PORT || '80', 10),
  },
  jwtSecret: required('JWT_SECRET'),
  // Where product pictures are saved. On a host, point this at a persistent disk.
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

if (config.jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters long.');
}

// HTTPS is mandatory in production.
if (isProd && !config.forceHttps) {
  throw new Error('In production FORCE_HTTPS must be "true". Refusing to start over plain HTTP.');
}
if (isProd && !config.publicUrl.startsWith('https://')) {
  throw new Error('In production PUBLIC_URL must start with https://');
}

module.exports = config;
