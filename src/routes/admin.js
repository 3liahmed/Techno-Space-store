const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const prisma = require('../lib/prisma');
const { requireAdmin, verifyCsrf, issueSession, clearSession } = require('../middleware/auth');
const { ORDER_STATUSES, parseMoney, centsToInput, clean, slugify } = require('../lib/helpers');
const { handleUpload, saveImage, removeImage } = require('../services/images');
const { isLimited, hit, clear, clientIp, audit } = require('../lib/throttle');
const jwt = require('jsonwebtoken');
const { sendCode, checkCode, maskEmail } = require('../services/otp');

const router = express.Router();

// Admin pages must never be cached or indexed.
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.locals.centsToInput = centsToInput;
  res.locals.ORDER_STATUSES = ORDER_STATUSES;
  next();
});

// Short, fixed messages (we never echo user text back from the URL).
const FLASH = {
  saved: 'a.f.saved',
  deleted: 'a.f.deleted',
  pwchanged: 'a.f.pwchanged',
  pwwrong: 'a.f.pwwrong',
  pwweak: 'a.f.pwweak',
  catinuse: 'a.f.saved',
  final: 'a.f.final',
  sent: 'a.f.sent',
};
router.use((req, res, next) => {
  res.locals.flash = FLASH[req.query.m] ? res.locals.t(FLASH[req.query.m]) : '';
  next();
});

/* ───────────── Login / logout ───────────── */
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false });
// Dummy hash so a wrong username takes the same time as a wrong password.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

/* First-time setup: create the admin account from the browser.
   Only works while NO admin exists, and only for the username set in the
   ADMIN_USERNAME setting – so a stranger can't take over the panel. */
const config = require('../config');
const setupLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false });

router.get('/setup', async (req, res, next) => {
  try {
    if ((await prisma.admin.count()) > 0) return res.redirect('/admin/login');
    res.render('admin/setup', { error: '', ready: Boolean(config.adminUsername) });
  } catch (err) {
    next(err);
  }
});

router.post('/setup', setupLimiter, async (req, res, next) => {
  try {
    if ((await prisma.admin.count()) > 0) return res.redirect('/admin/login');
    const fail = (error) => res.status(400).render('admin/setup', { error, ready: Boolean(config.adminUsername) });
    if (!config.adminUsername) return fail(res.locals.t('a.su.err.noUser'));
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    // Same message for a wrong username as for other problems, so it can't be guessed.
    if (username !== config.adminUsername) return fail(res.locals.t('a.su.err.user'));
    if (password.length < 10 || password.length > 200) return fail(res.locals.t('a.su.err.pw'));
    if (password !== String(req.body.confirm || '')) return fail(res.locals.t('a.su.err.match'));
    const admin = await prisma.admin.create({ data: { username, passwordHash: await bcrypt.hash(password, 12) } });
    issueSession(res, admin);
    res.redirect('/admin');
  } catch (err) {
    if (err && err.code === 'P2002') return res.redirect('/admin/login');
    next(err);
  }
});

router.get('/login', async (req, res, next) => {
  try {
    if ((await prisma.admin.count()) === 0) return res.redirect('/admin/setup');
    res.render('admin/login', { error: '' });
  } catch (err) {
    next(err);
  }
});

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const username = clean(req.body.username, 100);
    const password = String(req.body.password || '').slice(0, 200);
    // Lock out after repeated failures – per network address and per username (kept in the database).
    const ipKey = `admin-login:ip:${clientIp(req)}`;
    const userKey = `admin-login:user:${username.toLowerCase()}`;
    if ((await isLimited(ipKey, 20, 15 * 60 * 1000)) || (await isLimited(userKey, 8, 15 * 60 * 1000))) {
      return res.status(429).render('admin/login', { error: res.locals.t('a.l.tooMany') });
    }
    const admin = await prisma.admin.findUnique({ where: { username } });
    const ok = await bcrypt.compare(password, admin ? admin.passwordHash : DUMMY_HASH);
    if (!admin || !ok) {
      await Promise.all([hit(ipKey), hit(userKey)]);
      console.warn(`[security] failed admin login for "${username.slice(0, 40)}" from ${clientIp(req)}`);
      return res.status(401).render('admin/login', { error: res.locals.t('a.l.wrong') });
    }
    await clear(userKey);
    req.admin = admin;
    await audit(req, 'login');
    // Step 2: a 6-digit code to the admin email (when email is set up).
    if (!config.email.available) {
      issueSession(res, admin);
      return res.redirect('/admin');
    }
    setPending(res, admin);
    const sent = await sendCode(adminTarget(), 'admin');
    res.redirect(`/admin/verify${sent.ok ? '' : `?e=${sent.error}`}`);
  } catch (err) {
    next(err);
  }
});

/* ───────────── Step 2: email code ───────────── */
const PENDING_COOKIE = 'ts_admin_2fa';
const pendingOpts = () => ({ httpOnly: true, secure: config.forceHttps, sameSite: 'strict', path: '/admin', maxAge: 10 * 60 * 1000 });
const adminTarget = () => config.adminEmail || 'admin@localhost';

function setPending(res, admin) {
  const token = jwt.sign({ sub: admin.id, tv: admin.tokenVersion, kind: 'admin2fa' }, config.jwtSecret, {
    expiresIn: '10m',
    algorithm: 'HS256',
  });
  res.cookie(PENDING_COOKIE, token, pendingOpts());
}

async function getPendingAdmin(req) {
  try {
    const p = jwt.verify(req.cookies[PENDING_COOKIE] || '', config.jwtSecret, { algorithms: ['HS256'] });
    if (p.kind !== 'admin2fa') return null;
    const admin = await prisma.admin.findUnique({ where: { id: Number(p.sub) } });
    return admin && admin.tokenVersion === p.tv ? admin : null;
  } catch {
    return null;
  }
}

const CODE_ERRORS = ['wrong', 'expired', 'too_many', 'wait', 'limit', 'send_failed', 'unavailable'];
const codeError = (res, key) => (CODE_ERRORS.includes(key) ? res.locals.t(`a.code.${key}`) : '');

function renderVerify(res, error, status = 200) {
  res.status(status).render('admin/verify', {
    error,
    masked: maskEmail(adminTarget()),
    devMode: !config.email.ready,
  });
}

router.get('/verify', async (req, res, next) => {
  try {
    if (!(await getPendingAdmin(req))) return res.redirect('/admin/login');
    renderVerify(res, codeError(res, req.query.e));
  } catch (err) {
    next(err);
  }
});

router.post('/verify', loginLimiter, async (req, res, next) => {
  try {
    const admin = await getPendingAdmin(req);
    if (!admin) return res.redirect('/admin/login');
    const result = await checkCode(adminTarget(), 'admin', req.body.code);
    if (result !== 'ok') return renderVerify(res, codeError(res, result), 400);
    res.clearCookie(PENDING_COOKIE, { path: '/admin' });
    issueSession(res, admin);
    res.redirect('/admin');
  } catch (err) {
    next(err);
  }
});

router.post('/verify/resend', loginLimiter, async (req, res, next) => {
  try {
    if (!(await getPendingAdmin(req))) return res.redirect('/admin/login');
    const sent = await sendCode(adminTarget(), 'admin');
    res.redirect(`/admin/verify${sent.ok ? '?m=sent' : `?e=${sent.error}`}`);
  } catch (err) {
    next(err);
  }
});

router.post('/logout', requireAdmin, verifyCsrf, async (req, res) => {
  await audit(req, 'logout');
  clearSession(res);
  res.redirect('/admin/login');
});

/* Everything below requires login */
router.use(requireAdmin);

/* ───────────── Dashboard ───────────── */
router.get('/', async (req, res, next) => {
  try {
    const [products, activeProducts, lowStock, newOrders, totalOrders, revenue, recent, customers, todayStat] = await Promise.all([
      prisma.product.count(),
      prisma.product.count({ where: { isActive: true } }),
      prisma.product.count({ where: { isActive: true, stock: { lte: 3 } } }),
      prisma.order.count({ where: { status: 'NEW' } }),
      prisma.order.count(),
      prisma.order.aggregate({ _sum: { totalCents: true }, where: { status: 'DELIVERED' } }),
      prisma.order.findMany({ orderBy: { createdAt: 'desc' }, take: 8 }),
      prisma.user.count(),
      prisma.dailyStat.findUnique({ where: { day: require('../services/stats').cairoDay() } }),
    ]);
    res.render('admin/dashboard', {
      stats: {
        products,
        activeProducts,
        lowStock,
        newOrders,
        totalOrders,
        deliveredRevenue: revenue._sum.totalCents || 0,
        customers,
        visitorsToday: (todayStat && todayStat.visitors) || 0,
        viewsToday: (todayStat && todayStat.views) || 0,
      },
      twoStepOff: config.adminTwoStep && config.isProd && !config.email.ready,
      recent,
    });
  } catch (err) {
    next(err);
  }
});

/* ───────────── Products ───────────── */
router.get('/products', async (req, res, next) => {
  try {
    const products = await prisma.product.findMany({ include: { category: true }, orderBy: { createdAt: 'desc' } });
    res.render('admin/products', { products });
  } catch (err) {
    next(err);
  }
});

function readProductForm(body, t) {
  const data = {
    nameEn: clean(body.nameEn, 120),
    nameAr: clean(body.nameAr, 120),
    descriptionEn: clean(body.descriptionEn, 3000),
    descriptionAr: clean(body.descriptionAr, 3000),
    priceCents: parseMoney(body.price),
    oldPriceCents: body.oldPrice ? parseMoney(body.oldPrice) : null,
    stock: parseInt(body.stock, 10),
    isActive: body.isActive === 'on',
    categoryId: body.categoryId ? parseInt(body.categoryId, 10) || null : null,
  };
  const errors = [];
  if (!data.nameEn && !data.nameAr) errors.push(t('a.p.err.name'));
  if (data.priceCents == null || data.priceCents <= 0) errors.push(t('a.p.err.price'));
  if (body.oldPrice && data.oldPriceCents == null) errors.push(t('a.p.err.oldPrice'));
  if (data.oldPriceCents != null && data.oldPriceCents <= data.priceCents) {
    errors.push(t('a.p.err.oldPriceLow'));
  }
  if (!Number.isInteger(data.stock) || data.stock < 0 || data.stock > 100000) errors.push(t('a.p.err.stock'));
  if (!data.nameEn) data.nameEn = data.nameAr;
  if (!data.nameAr) data.nameAr = data.nameEn;
  return { data, errors };
}

async function renderProductForm(res, product, errors = [], status = 200) {
  const categories = await prisma.category.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
  res.status(status).render('admin/product-form', { product, categories, errors });
}

router.get('/products/new', async (req, res, next) => {
  try {
    await renderProductForm(res, { isActive: true, stock: 0 });
  } catch (err) {
    next(err);
  }
});

router.post('/products', handleUpload, verifyCsrf, async (req, res, next) => {
  try {
    const { data, errors } = readProductForm(req.body, res.locals.t);
    if (req.uploadError) errors.push(res.locals.t(req.uploadError));
    if (errors.length) {
      return renderProductForm(res, { ...data, price: req.body.price, oldPrice: req.body.oldPrice }, errors, 400);
    }
    if (req.file) data.imagePath = await saveImage(req.file);
    const created = await prisma.product.create({ data });
    await audit(req, 'product.create', `#${created.id} ${created.nameEn}`);
    res.redirect('/admin/products?m=saved');
  } catch (err) {
    next(err);
  }
});

router.get('/products/:id/edit', async (req, res, next) => {
  try {
    const product = await prisma.product.findUnique({ where: { id: parseInt(req.params.id, 10) || 0 } });
    if (!product) return next();
    await renderProductForm(res, product);
  } catch (err) {
    next(err);
  }
});

router.post('/products/:id', handleUpload, verifyCsrf, async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10) || 0;
    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) return next();
    const { data, errors } = readProductForm(req.body, res.locals.t);
    if (req.uploadError) errors.push(res.locals.t(req.uploadError));
    if (errors.length) {
      return renderProductForm(
        res,
        { ...existing, ...data, price: req.body.price, oldPrice: req.body.oldPrice },
        errors,
        400
      );
    }
    let oldImage = null;
    if (req.file) {
      data.imagePath = await saveImage(req.file);
      oldImage = existing.imagePath;
    } else if (req.body.removeImage === 'on') {
      data.imagePath = null;
      oldImage = existing.imagePath;
    }
    await prisma.product.update({ where: { id }, data });
    await audit(req, 'product.update', `#${id} ${data.nameEn}`);
    await removeImage(oldImage);
    res.redirect('/admin/products?m=saved');
  } catch (err) {
    next(err);
  }
});

router.post('/products/:id/delete', verifyCsrf, async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10) || 0;
    const p = await prisma.product.findUnique({ where: { id } });
    if (p) {
      await prisma.product.delete({ where: { id } }); // past orders keep their name/price snapshot
      await audit(req, 'product.delete', `#${id} ${p.nameEn}`);
      await removeImage(p.imagePath);
    }
    res.redirect('/admin/products?m=deleted');
  } catch (err) {
    next(err);
  }
});

/* ───────────── Categories ───────────── */
router.get('/categories', async (req, res, next) => {
  try {
    const categories = await prisma.category.findMany({
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      include: { _count: { select: { products: true } } },
    });
    res.render('admin/categories', { categories, error: '' });
  } catch (err) {
    next(err);
  }
});

async function uniqueSlug(base, ignoreId) {
  let slug = slugify(base);
  for (let i = 2; ; i++) {
    const hit = await prisma.category.findUnique({ where: { slug } });
    if (!hit || hit.id === ignoreId) return slug;
    slug = `${slugify(base)}-${i}`;
  }
}

router.post('/categories', verifyCsrf, async (req, res, next) => {
  try {
    const nameEn = clean(req.body.nameEn, 60);
    const nameAr = clean(req.body.nameAr, 60);
    const sortOrder = parseInt(req.body.sortOrder, 10) || 0;
    if (!nameEn && !nameAr) return res.redirect('/admin/categories');
    await prisma.category.create({
      data: { nameEn: nameEn || nameAr, nameAr: nameAr || nameEn, sortOrder, slug: await uniqueSlug(nameEn || nameAr) },
    });
    await audit(req, 'category.create', nameEn || nameAr);
    res.redirect('/admin/categories?m=saved');
  } catch (err) {
    next(err);
  }
});

router.post('/categories/:id', verifyCsrf, async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10) || 0;
    const nameEn = clean(req.body.nameEn, 60);
    const nameAr = clean(req.body.nameAr, 60);
    if (!nameEn && !nameAr) return res.redirect('/admin/categories');
    await prisma.category.update({
      where: { id },
      data: {
        nameEn: nameEn || nameAr,
        nameAr: nameAr || nameEn,
        sortOrder: parseInt(req.body.sortOrder, 10) || 0,
        slug: await uniqueSlug(nameEn || nameAr, id),
      },
    });
    res.redirect('/admin/categories?m=saved');
  } catch (err) {
    next(err);
  }
});

router.post('/categories/:id/delete', verifyCsrf, async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10) || 0;
    await prisma.category.deleteMany({ where: { id } }); // products keep existing, just uncategorised
    await audit(req, 'category.delete', `#${id}`);
    res.redirect('/admin/categories?m=deleted');
  } catch (err) {
    next(err);
  }
});

/* ───────────── Orders ───────────── */
router.get('/orders', async (req, res, next) => {
  try {
    const status = ORDER_STATUSES.includes(req.query.status) ? req.query.status : '';
    const customerId = parseInt(req.query.customer, 10) || null;
    const where = {};
    if (status) where.status = status;
    if (customerId) where.userId = customerId;
    const customer = customerId ? await prisma.user.findUnique({ where: { id: customerId } }) : null;
    const orders = await prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { _count: { select: { items: true } } },
    });
    res.render('admin/orders', { orders, status, customer });
  } catch (err) {
    next(err);
  }
});

router.get('/orders/:id', async (req, res, next) => {
  try {
    const order = await prisma.order.findUnique({
      where: { id: parseInt(req.params.id, 10) || 0 },
      include: { items: true, user: true },
    });
    if (!order) return next();
    const customerWa = `https://wa.me/2${order.phone}`;
    res.render('admin/order', { order, customerWa });
  } catch (err) {
    next(err);
  }
});

router.post('/orders/:id/status', verifyCsrf, async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10) || 0;
    const status = req.body.status;
    if (!ORDER_STATUSES.includes(status)) return res.redirect(`/admin/orders/${id}`);
    const order = await prisma.order.findUnique({ where: { id }, include: { items: true } });
    if (!order) return next();
    if (order.status === 'CANCELLED') return res.redirect(`/admin/orders/${id}?m=final`);

    await prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id }, data: { status } });
      // Cancelling puts the items back in stock.
      if (status === 'CANCELLED') {
        for (const it of order.items) {
          if (it.productId) {
            await tx.product.updateMany({ where: { id: it.productId }, data: { stock: { increment: it.quantity } } });
          }
        }
      }
    });
    await audit(req, 'order.status', `#${id} ${order.status} → ${status}`);
    res.redirect(`/admin/orders/${id}?m=saved`);
  } catch (err) {
    next(err);
  }
});

/* ───────────── Visitors (stats) ───────────── */
const { cairoDay } = require('../services/stats');

function lastDays(n) {
  const days = [];
  for (let i = n - 1; i >= 0; i--) days.push(cairoDay(new Date(Date.now() - i * 86400000)));
  return days;
}

router.get('/stats', async (req, res, next) => {
  try {
    const days30 = lastDays(30);
    const days14 = days30.slice(-14);
    const today = days30[days30.length - 1];
    const from30 = days30[0];

    const [daily, allTime, topPages, recentOrders] = await Promise.all([
      prisma.dailyStat.findMany({ where: { day: { gte: from30 } } }),
      prisma.dailyStat.aggregate({ _sum: { views: true, visitors: true } }),
      prisma.pageStat.groupBy({
        by: ['path'],
        where: { day: { gte: from30 } },
        _sum: { views: true },
        orderBy: { _sum: { views: 'desc' } },
        take: 10,
      }),
      prisma.order.findMany({
        where: { createdAt: { gte: new Date(Date.now() - 31 * 86400000) } },
        select: { createdAt: true, status: true },
      }),
    ]);

    const byDay = Object.fromEntries(daily.map((d) => [d.day, d]));
    const ordersByDay = {};
    for (const o of recentOrders) {
      if (o.status === 'CANCELLED') continue;
      const d = cairoDay(o.createdAt);
      ordersByDay[d] = (ordersByDay[d] || 0) + 1;
    }
    const sum = (days, key) => days.reduce((s, d) => s + ((byDay[d] && byDay[d][key]) || 0), 0);
    const chart = days14.map((d) => ({
      day: d,
      visitors: (byDay[d] && byDay[d].visitors) || 0,
      views: (byDay[d] && byDay[d].views) || 0,
      orders: ordersByDay[d] || 0,
    }));

    // Product names for "/product/12" paths.
    const ids = topPages.map((p) => (p.path.match(/^\/product\/(\d+)$/) || [])[1]).filter(Boolean).map(Number);
    const products = ids.length ? await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, nameEn: true } }) : [];
    const names = Object.fromEntries(products.map((p) => [`/product/${p.id}`, p.nameEn]));
    const t = res.locals.t;
    const label = (path) => names[path] || { '/': t('a.st.home'), '/cart': t('a.st.cart'), '/account': t('a.st.account'), '/account/login': t('a.st.login'), '/account/register': t('a.st.register') }[path] || path;

    // Keep the database small: unique-visitor ids older than 60 days are no longer needed.
    prisma.dailyVisitor.deleteMany({ where: { day: { lt: lastDays(60)[0] } } }).catch(() => {});

    res.render('admin/stats', {
      cards: {
        today: (byDay[today] && byDay[today].visitors) || 0,
        todayViews: (byDay[today] && byDay[today].views) || 0,
        week: sum(days30.slice(-7), 'visitors'),
        month: sum(days30, 'visitors'),
        monthViews: sum(days30, 'views'),
        allVisitors: allTime._sum.visitors || 0,
        allViews: allTime._sum.views || 0,
        monthOrders: Object.values(ordersByDay).reduce((a, b) => a + b, 0),
      },
      chart,
      maxVisitors: Math.max(1, ...chart.map((c) => c.visitors)),
      topPages: topPages.map((p) => ({ path: p.path, label: label(p.path), views: p._sum.views || 0 })),
    });
  } catch (err) {
    next(err);
  }
});

/* ───────────── Customers ───────────── */
router.get('/customers', async (req, res, next) => {
  try {
    const q = clean(req.query.q, 60);
    const customers = await prisma.user.findMany({
      where: q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { phone: { contains: q } }] } : {},
      orderBy: { createdAt: 'desc' },
      take: 300,
      include: { _count: { select: { orders: true } } },
    });
    res.render('admin/customers', { customers, q });
  } catch (err) {
    next(err);
  }
});

router.post('/customers/:id/block', verifyCsrf, async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10) || 0;
    const u = await prisma.user.findUnique({ where: { id } });
    if (u) {
      // Blocking also logs the customer out everywhere.
      await prisma.user.update({ where: { id }, data: { isBlocked: !u.isBlocked, tokenVersion: { increment: 1 } } });
      await audit(req, u.isBlocked ? 'customer.unblock' : 'customer.block', `#${id} ${u.phone}`);
    }
    res.redirect('/admin/customers?m=saved');
  } catch (err) {
    next(err);
  }
});

/* ───────────── Settings: change password ───────────── */
router.get('/settings', async (req, res, next) => {
  try {
    const logs = await prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 40 });
    res.render('admin/settings', { logs });
  } catch (err) {
    next(err);
  }
});

router.post('/settings/password', verifyCsrf, async (req, res, next) => {
  try {
    const current = String(req.body.current || '');
    const next1 = String(req.body.newPassword || '');
    const next2 = String(req.body.confirm || '');
    if (!(await bcrypt.compare(current, req.admin.passwordHash))) return res.redirect('/admin/settings?m=pwwrong');
    if (next1.length < 10 || next1.length > 200 || next1 !== next2) return res.redirect('/admin/settings?m=pwweak');
    await prisma.admin.update({
      where: { id: req.admin.id },
      data: { passwordHash: await bcrypt.hash(next1, 12), tokenVersion: { increment: 1 } },
    });
    await audit(req, 'password.change');
    clearSession(res);
    res.redirect('/admin/login?m=pwchanged');
  } catch (err) {
    next(err);
  }
});

module.exports = router;
