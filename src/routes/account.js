// Customer accounts: register, log in, profile, order history.
const express = require('express');
const rateLimit = require('express-rate-limit');
const prisma = require('../lib/prisma');
const { clean, normalizeEgPhone, safeLocalPath } = require('../lib/helpers');
const {
  issueUserSession,
  clearUserSession,
  requireUser,
  verifyUserCsrf,
} = require('../middleware/userAuth');

const router = express.Router();

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false });

function nextPath(req) {
  const p = safeLocalPath(req.query.next || (req.body && req.body.next), '/account');
  return p.startsWith('/account/login') || p.startsWith('/account/register') ? '/account' : p;
}

/* Log in / sign up with an SMS code (no passwords for customers) */
const jwt = require('jsonwebtoken');
const config = require('../config');
const { sendCode, checkCode, maskPhone } = require('../services/otp');

const SIGNUP_COOKIE = 'ts_signup';

function wantsJson(req, res) {
  // Requiring JSON blocks cross-site form posts (CSRF) on these endpoints.
  if (!req.is('application/json')) {
    res.status(415).json({ error: 'unsupported' });
    return false;
  }
  return true;
}

function jsonNext(req) {
  return safeLocalPath(req.body && req.body.next, '/account');
}

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/account');
  res.render('account/login', { next: nextPath(req), smsAvailable: config.sms.available, devMode: config.sms.consoleMode });
});

// Old links to the register page now go to the same phone + code screen.
router.get('/register', (req, res) => res.redirect(`/account/login?next=${encodeURIComponent(nextPath(req))}`));

router.post('/otp/send', authLimiter, async (req, res, next) => {
  try {
    if (!wantsJson(req, res)) return;
    const phone = normalizeEgPhone(req.body.phone);
    if (!phone) return res.status(400).json({ error: 'phone' });
    const r = await sendCode(phone, 'user');
    if (!r.ok) return res.status(r.error === 'wait' ? 429 : 400).json({ error: r.error, retryIn: r.retryIn });
    const out = { ok: true, phone, masked: maskPhone(phone), resendIn: r.resendIn };
    if (config.sms.consoleMode && r.devCode) out.devCode = r.devCode; // local testing only
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.post('/otp/verify', authLimiter, async (req, res, next) => {
  try {
    if (!wantsJson(req, res)) return;
    const phone = normalizeEgPhone(req.body.phone);
    if (!phone) return res.status(400).json({ error: 'phone' });
    const result = await checkCode(phone, 'user', req.body.code);
    if (result !== 'ok') return res.status(400).json({ error: result });

    const user = await prisma.user.findUnique({ where: { phone } });
    if (user && user.isBlocked) return res.status(403).json({ error: 'blocked' });
    if (user) {
      issueUserSession(res, user);
      return res.json({ status: 'ok', next: jsonNext(req) });
    }
    // New customer: remember the verified number for 15 minutes while they type their name.
    const token = jwt.sign({ phone, kind: 'signup' }, config.jwtSecret, { expiresIn: '15m', algorithm: 'HS256' });
    res.cookie(SIGNUP_COOKIE, token, { httpOnly: true, secure: config.forceHttps, sameSite: 'strict', path: '/account', maxAge: 15 * 60 * 1000 });
    res.json({ status: 'needName' });
  } catch (err) {
    next(err);
  }
});

router.post('/otp/complete', authLimiter, async (req, res, next) => {
  try {
    if (!wantsJson(req, res)) return;
    let phone;
    try {
      const p = jwt.verify(req.cookies[SIGNUP_COOKIE] || '', config.jwtSecret, { algorithms: ['HS256'] });
      if (p.kind !== 'signup') throw new Error('kind');
      phone = p.phone;
    } catch {
      return res.status(401).json({ error: 'expired' });
    }
    const name = clean(req.body.name, 80);
    if (name.length < 2) return res.status(400).json({ error: 'name' });
    const user =
      (await prisma.user.findUnique({ where: { phone } })) ||
      (await prisma.user.create({
        data: { phone, name, city: clean(req.body.city, 60), address: clean(req.body.address, 300) },
      }));
    if (user.isBlocked) return res.status(403).json({ error: 'blocked' });
    res.clearCookie(SIGNUP_COOKIE, { path: '/account' });
    issueUserSession(res, user);
    res.json({ status: 'ok', next: jsonNext(req) });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', requireUser, verifyUserCsrf, (req, res) => {
  clearUserSession(res);
  res.redirect('/');
});

/* Account page: profile + orders */
router.get('/', requireUser, async (req, res, next) => {
  try {
    const orders = await prisma.order.findMany({
      where: { userId: req.user.id },
      orderBy: { createdAt: 'desc' },
      include: { items: true },
      take: 100,
    });
    const msg = { saved: 'acc.saved' }[req.query.m];
    res.render('account/index', { orders, msg: msg ? res.locals.t(msg) : '', isError: false });
  } catch (err) {
    next(err);
  }
});

router.post('/profile', requireUser, verifyUserCsrf, async (req, res, next) => {
  try {
    const name = clean(req.body.name, 80);
    await prisma.user.update({
      where: { id: req.user.id },
      data: {
        name: name.length >= 2 ? name : req.user.name,
        city: clean(req.body.city, 60),
        address: clean(req.body.address, 300),
      },
    });
    res.redirect('/account?m=saved');
  } catch (err) {
    next(err);
  }
});

module.exports = router;
