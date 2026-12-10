// Customer login sessions (separate from the admin session).
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');
const prisma = require('../lib/prisma');

const COOKIE = 'ts_user';
const SESSION_DAYS = 30;

function issueUserSession(res, user) {
  const token = jwt.sign({ sub: user.id, tv: user.tokenVersion, kind: 'user' }, config.jwtSecret, {
    expiresIn: `${SESSION_DAYS}d`,
    algorithm: 'HS256',
  });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    secure: config.forceHttps,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
  });
}

function clearUserSession(res) {
  res.clearCookie(COOKIE, { path: '/' });
}

function userCsrfFor(token) {
  return crypto.createHmac('sha256', config.jwtSecret).update(`user-csrf:${token}`).digest('hex');
}

// Runs on every request: if a customer is logged in, attach them to req/res.locals.
async function loadUser(req, res, next) {
  res.locals.user = null;
  const token = req.cookies[COOKIE];
  if (!token) return next();
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    if (payload.kind !== 'user') throw new Error('wrong token kind');
    const user = await prisma.user.findUnique({ where: { id: Number(payload.sub) } });
    if (!user || user.isBlocked || user.tokenVersion !== payload.tv) throw new Error('stale');
    req.user = user;
    res.locals.user = { id: user.id, name: user.name, phone: user.phone, city: user.city, address: user.address };
    res.locals.userCsrf = userCsrfFor(token);
  } catch {
    clearUserSession(res);
  }
  next();
}

function requireUser(req, res, next) {
  if (!req.user) return res.redirect(`/account/login?next=${encodeURIComponent(req.originalUrl)}`);
  next();
}

function verifyUserCsrf(req, res, next) {
  const token = req.cookies[COOKIE];
  const sent = String((req.body && req.body._csrf) || '');
  const expected = token ? userCsrfFor(token) : '';
  const ok =
    expected.length > 0 &&
    sent.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected));
  if (!ok) return res.status(403).send('Invalid form token. Go back, refresh the page and try again.');
  next();
}

module.exports = { issueUserSession, clearUserSession, loadUser, requireUser, verifyUserCsrf };
