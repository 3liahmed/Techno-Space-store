const helmet = require('helmet');
const config = require('../config');

// 1) Force HTTPS. Uses the configured PUBLIC_URL host (never the request's Host
//    header) so attackers can't turn this into an open redirect.
function forceHttps(req, res, next) {
  if (!config.forceHttps || req.secure) return next();
  const target = new URL(req.originalUrl, config.publicUrl);
  target.protocol = 'https:';
  return res.redirect(301, target.toString());
}

// 2) Security headers (CSP, HSTS, no-sniff, frame protection …)
function securityHeaders() {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", 'https://fonts.googleapis.com'],
        'img-src': ["'self'", 'data:', 'blob:', 'https://*.public.blob.vercel-storage.com'],
        'connect-src': ["'self'"],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'form-action': ["'self'"],
        'frame-ancestors': ["'none'"],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        'upgrade-insecure-requests': config.forceHttps ? [] : null,
      },
    },
    strictTransportSecurity: config.forceHttps
      ? { maxAge: 63072000, includeSubDomains: true, preload: true }
      : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginEmbedderPolicy: false,
  });
}

module.exports = { forceHttps, securityHeaders };
