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
    { key: 'instagram', label: 'Instagram', url: env.SOCIAL_INSTAGRAM || 'https://www.instagram.com/spacetechno' },
    { key: 'facebook', label: 'Facebook', url: env.SOCIAL_FACEBOOK || 'https://www.facebook.com/share/1BQ2SSnfof/' },
    { key: 'tiktok', label: 'TikTok', url: env.SOCIAL_TIKTOK || 'https://www.tiktok.com/@techno.space28' },
    { key: 'youtube', label: 'YouTube', url: env.SOCIAL_YOUTUBE || 'https://www.youtube.com/@TechnoSpace-k3h' },
  ].filter((s) => s.url && /^https:\/\//.test(s.url)),
  // SMS login codes (Twilio Verify). Without these, codes are printed in the terminal
  // on your PC (development only); on the live site SMS login is switched off.
  sms: {
    provider: (env.SMS_PROVIDER || 'twilio_verify').toLowerCase(),
    twilioSid: env.TWILIO_ACCOUNT_SID || '',
    twilioToken: env.TWILIO_AUTH_TOKEN || '',
    twilioVerifySid: env.TWILIO_VERIFY_SERVICE_SID || '',
  },
  // Admin 2-step login: a 6-digit code emailed to this address (via Resend – free).
  adminEmail: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
  email: {
    // Trim spaces/quotes that sneak in when pasting.
    resendKey: (env.RESEND_API_KEY || '').trim().replace(/^['"]+|['"]+$/g, '').replace(/^Bearer\s+/i, ''),
    from: env.EMAIL_FROM || 'Techno Space <onboarding@resend.dev>',
  },
  notify: {
    provider: (env.NOTIFY_PROVIDER || 'none').toLowerCase(),
    callmebotKey: env.CALLMEBOT_API_KEY || '',
    cloudToken: env.WHATSAPP_CLOUD_TOKEN || '',
    cloudPhoneNumberId: env.WHATSAPP_CLOUD_PHONE_NUMBER_ID || '',
  },
};


// HTTPS is mandatory in production.
config.sms.twilioReady = Boolean(config.sms.twilioSid && config.sms.twilioToken && config.sms.twilioVerifySid);
// Codes printed to the terminal: only on your PC, never on the live site.
config.sms.consoleMode = !config.sms.twilioReady && !isProd;
config.sms.available = config.sms.twilioReady || config.sms.consoleMode;
config.email.ready = Boolean(config.email.resendKey && config.adminEmail);
// Admin email codes: on when Resend + ADMIN_EMAIL are set, or printed in the terminal on your PC.
// Admin email code is OFF unless ADMIN_2FA=true (then it needs RESEND_API_KEY + ADMIN_EMAIL).
config.adminTwoStep = env.ADMIN_2FA === 'true';
config.email.available = config.adminTwoStep && (config.email.ready || !isProd);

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
