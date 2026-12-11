// Customer accounts: register, log in, profile, order history.
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const prisma = require('../lib/prisma');
const { clean, normalizeEgPhone, safeLocalPath } = require('../lib/helpers');
const {
  issueUserSession,
  clearUserSession,
  requireUser,
  verifyUserCsrf,
} = require('../middleware/userAuth');

const { isLimited, hit, clear, clientIp } = require('../lib/throttle');

const router = express.Router();

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false });
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

function nextPath(req) {
  const p = safeLocalPath(req.query.next || (req.body && req.body.next), '/account');
  return p.startsWith('/account/login') || p.startsWith('/account/register') ? '/account' : p;
}

/* Register */
router.get('/register', (req, res) => {
  if (req.user) return res.redirect('/account');
  res.render('account/register', { errors: [], values: {}, next: nextPath(req) });
});

router.post('/register', authLimiter, async (req, res, next) => {
  try {
    const regKey = `register:ip:${clientIp(req)}`;
    if (await isLimited(regKey, 10, 60 * 60 * 1000)) {
      return res.status(429).render('account/register', { errors: [res.locals.t('acc.err.tooMany')], values: {}, next: nextPath(req) });
    }
    const values = {
      name: clean(req.body.name, 80),
      phone: clean(req.body.phone, 20),
      city: clean(req.body.city, 60),
      address: clean(req.body.address, 300),
    };
    const t = res.locals.t;
    const password = String(req.body.password || '');
    const confirm = String(req.body.confirm || '');
    const phone = normalizeEgPhone(values.phone);
    const errors = [];
    if (values.name.length < 2) errors.push(t('acc.err.name'));
    if (!phone) errors.push(t('acc.err.phone'));
    if (password.length < 8 || password.length > 200) errors.push(t('acc.err.pwShort'));
    if (password !== confirm) errors.push(t('acc.err.pwMatch'));
    if (phone && (await prisma.user.findUnique({ where: { phone } }))) errors.push(t('acc.err.phoneTaken'));
    if (errors.length) {
      return res.status(400).render('account/register', { errors, values, next: nextPath(req) });
    }
    await hit(regKey);
    const user = await prisma.user.create({
      data: { name: values.name, phone, city: values.city, address: values.address, passwordHash: await bcrypt.hash(password, 12) },
    });
    issueUserSession(res, user);
    res.redirect(nextPath(req));
  } catch (err) {
    next(err);
  }
});

/* Login */
router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/account');
  res.render('account/login', { error: '', phone: '', next: nextPath(req) });
});

router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const phone = normalizeEgPhone(req.body.phone);
    const password = String(req.body.password || '').slice(0, 200);
    const ipKey = `user-login:ip:${clientIp(req)}`;
    const phoneKey = `user-login:phone:${phone || 'invalid'}`;
    if ((await isLimited(ipKey, 30, 15 * 60 * 1000)) || (await isLimited(phoneKey, 10, 15 * 60 * 1000))) {
      return res.status(429).render('account/login', { error: res.locals.t('acc.err.tooMany'), phone: clean(req.body.phone, 20), next: nextPath(req) });
    }
    const user = phone ? await prisma.user.findUnique({ where: { phone } }) : null;
    // Accounts made while SMS login was on may have no password yet.
    const ok = await bcrypt.compare(password, (user && user.passwordHash) || DUMMY_HASH);
    if (!user || !ok || user.isBlocked) {
      await Promise.all([hit(ipKey), hit(phoneKey)]);
      return res.status(401).render('account/login', {
        error: res.locals.t('acc.err.login'),
        phone: clean(req.body.phone, 20),
        next: nextPath(req),
      });
    }
    await clear(phoneKey);
    issueUserSession(res, user);
    res.redirect(nextPath(req));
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
    const msg = { saved: 'acc.saved', pw: 'acc.pwChanged', pwbad: 'acc.err.pwWrong', pwweak: 'acc.err.pwShort' }[req.query.m];
    res.render('account/index', { orders, msg: msg ? res.locals.t(msg) : '', isError: ['pwbad', 'pwweak'].includes(req.query.m) });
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

router.post('/password', requireUser, verifyUserCsrf, async (req, res, next) => {
  try {
    const current = String(req.body.current || '');
    const pw = String(req.body.newPassword || '');
    if (!req.user.passwordHash || !(await bcrypt.compare(current, req.user.passwordHash))) return res.redirect('/account?m=pwbad');
    if (pw.length < 8 || pw.length > 200 || pw !== String(req.body.confirm || '')) return res.redirect('/account?m=pwweak');
    const user = await prisma.user.update({
      where: { id: req.user.id },
      data: { passwordHash: await bcrypt.hash(pw, 12), tokenVersion: { increment: 1 } },
    });
    issueUserSession(res, user); // stay logged in here, log out everywhere else
    res.redirect('/account?m=pw');
  } catch (err) {
    next(err);
  }
});

module.exports = router;
