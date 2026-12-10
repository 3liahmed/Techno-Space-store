const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');
const prisma = require('../lib/prisma');

const COOKIE = 'ts_admin';
const SESSION_HOURS = 8;

function issueSession(res, admin) {
  const token = jwt.sign({ sub: admin.id, tv: admin.tokenVersion }, config.jwtSecret, {
    expiresIn: `${SESSION_HOURS}h`,
    algorithm: 'HS256',
  });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    secure: config.forceHttps,
    sameSite: 'strict',
    path: '/admin',
    maxAge: SESSION_HOURS * 60 * 60 * 1000,
  });
}

function clearSession(res) {
  res.clearCookie(COOKIE, { path: '/admin' });
}

function csrfFor(token) {
  return crypto.createHmac('sha256', config.jwtSecret).update(`csrf:${token}`).digest('hex');
}

async function requireAdmin(req, res, next) {
  const token = req.cookies[COOKIE];
  if (!token) return res.redirect('/admin/login');
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    const admin = await prisma.admin.findUnique({ where: { id: Number(payload.sub) } });
    if (!admin || admin.tokenVersion !== payload.tv) throw new Error('stale session');
    req.admin = admin;
    res.locals.admin = { id: admin.id, username: admin.username };
    res.locals.csrfToken = csrfFor(token);
    return next();
  } catch {
    clearSession(res);
    return res.redirect('/admin/login');
  }
}

// Must run AFTER the body is parsed (urlencoded or multer).
function verifyCsrf(req, res, next) {
  const token = req.cookies[COOKIE];
  const sent = String((req.body && req.body._csrf) || '');
  const expected = token ? csrfFor(token) : '';
  const ok =
    sent.length === expected.length &&
    expected.length > 0 &&
    crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected));
  if (!ok) return res.status(403).send('Invalid form token. Go back, refresh the page and try again.');
  next();
}

module.exports = { requireAdmin, verifyCsrf, issueSession, clearSession };
