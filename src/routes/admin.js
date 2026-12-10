const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const prisma = require('../lib/prisma');
const { requireAdmin, verifyCsrf, issueSession, clearSession } = require('../middleware/auth');
const { ORDER_STATUSES, parseMoney, centsToInput, clean, slugify } = require('../lib/helpers');

const router = express.Router();
const config = require('../config');
const UPLOAD_DIR = config.uploadDir;
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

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
  saved: 'Saved.',
  deleted: 'Deleted.',
  pwchanged: 'Password changed. Please log in again.',
  pwwrong: 'Current password is incorrect.',
  pwweak: 'New password must be at least 10 characters and both fields must match.',
  catinuse: 'Category saved.',
  final: 'Cancelled orders cannot be changed.',
};
router.use((req, res, next) => {
  res.locals.flash = FLASH[req.query.m] || '';
  next();
});

/* ───────────── Image uploads ───────────── */
const MIME_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + MIME_EXT[file.mimetype]),
  }),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => cb(null, Boolean(MIME_EXT[file.mimetype])),
});

// Check real file bytes, not just the browser-supplied type.
function isRealImage(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(12);
  fs.readSync(fd, buf, 0, 12, 0);
  fs.closeSync(fd);
  const jpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp = buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  return jpg || png || webp;
}

function removeUpload(publicPath) {
  if (!publicPath || !publicPath.startsWith('/uploads/')) return;
  const file = path.join(UPLOAD_DIR, path.basename(publicPath));
  fs.promises.unlink(file).catch(() => {});
}

/* ───────────── Login / logout ───────────── */
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false });
// Dummy hash so a wrong username takes the same time as a wrong password.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

router.get('/login', (req, res) => res.render('admin/login', { error: '' }));

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const username = clean(req.body.username, 100);
    const password = String(req.body.password || '').slice(0, 200);
    const admin = await prisma.admin.findUnique({ where: { username } });
    const ok = await bcrypt.compare(password, admin ? admin.passwordHash : DUMMY_HASH);
    if (!admin || !ok) {
      return res.status(401).render('admin/login', { error: 'Wrong username or password.' });
    }
    issueSession(res, admin);
    res.redirect('/admin');
  } catch (err) {
    next(err);
  }
});

router.post('/logout', requireAdmin, verifyCsrf, (req, res) => {
  clearSession(res);
  res.redirect('/admin/login');
});

/* Everything below requires login */
router.use(requireAdmin);

/* ───────────── Dashboard ───────────── */
router.get('/', async (req, res, next) => {
  try {
    const [products, activeProducts, lowStock, newOrders, totalOrders, revenue, recent, customers] = await Promise.all([
      prisma.product.count(),
      prisma.product.count({ where: { isActive: true } }),
      prisma.product.count({ where: { isActive: true, stock: { lte: 3 } } }),
      prisma.order.count({ where: { status: 'NEW' } }),
      prisma.order.count(),
      prisma.order.aggregate({ _sum: { totalCents: true }, where: { status: 'DELIVERED' } }),
      prisma.order.findMany({ orderBy: { createdAt: 'desc' }, take: 8 }),
      prisma.user.count(),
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
      },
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

function readProductForm(body) {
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
  if (!data.nameEn && !data.nameAr) errors.push('Enter a product name (English or Arabic).');
  if (data.priceCents == null || data.priceCents <= 0) errors.push('Enter a valid price.');
  if (body.oldPrice && data.oldPriceCents == null) errors.push('Old price is not a valid number.');
  if (data.oldPriceCents != null && data.oldPriceCents <= data.priceCents) {
    errors.push('Old price must be higher than the current price (or leave it empty).');
  }
  if (!Number.isInteger(data.stock) || data.stock < 0 || data.stock > 100000) errors.push('Enter a valid stock quantity.');
  if (!data.nameEn) data.nameEn = data.nameAr;
  if (!data.nameAr) data.nameAr = data.nameEn;
  return { data, errors };
}

async function renderProductForm(res, product, errors = [], status = 200) {
  const categories = await prisma.category.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
  res.status(status).render('admin/product-form', { product, categories, errors });
}

const handleUpload = (req, res, next) =>
  upload.single('image')(req, res, (err) => {
    if (err) {
      req.uploadError = err.code === 'LIMIT_FILE_SIZE' ? 'Image is larger than 3 MB.' : 'Image upload failed.';
    } else if (req.file && !isRealImage(req.file.path)) {
      fs.promises.unlink(req.file.path).catch(() => {});
      req.file = undefined;
      req.uploadError = 'File is not a valid JPG, PNG or WEBP image.';
    }
    next();
  });

router.get('/products/new', async (req, res, next) => {
  try {
    await renderProductForm(res, { isActive: true, stock: 0 });
  } catch (err) {
    next(err);
  }
});

router.post('/products', handleUpload, verifyCsrf, async (req, res, next) => {
  try {
    const { data, errors } = readProductForm(req.body);
    if (req.uploadError) errors.push(req.uploadError);
    if (errors.length) {
      if (req.file) removeUpload(`/uploads/${req.file.filename}`);
      return renderProductForm(res, { ...data, price: req.body.price, oldPrice: req.body.oldPrice }, errors, 400);
    }
    if (req.file) data.imagePath = `/uploads/${req.file.filename}`;
    await prisma.product.create({ data });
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
    const { data, errors } = readProductForm(req.body);
    if (req.uploadError) errors.push(req.uploadError);
    if (errors.length) {
      if (req.file) removeUpload(`/uploads/${req.file.filename}`);
      return renderProductForm(
        res,
        { ...existing, ...data, price: req.body.price, oldPrice: req.body.oldPrice },
        errors,
        400
      );
    }
    if (req.file) {
      data.imagePath = `/uploads/${req.file.filename}`;
      removeUpload(existing.imagePath);
    } else if (req.body.removeImage === 'on') {
      data.imagePath = null;
      removeUpload(existing.imagePath);
    }
    await prisma.product.update({ where: { id }, data });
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
      removeUpload(p.imagePath);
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
    res.redirect(`/admin/orders/${id}?m=saved`);
  } catch (err) {
    next(err);
  }
});

/* ───────────── Customers ───────────── */
router.get('/customers', async (req, res, next) => {
  try {
    const q = clean(req.query.q, 60);
    const customers = await prisma.user.findMany({
      where: q ? { OR: [{ name: { contains: q } }, { phone: { contains: q } }] } : {},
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
    }
    res.redirect('/admin/customers?m=saved');
  } catch (err) {
    next(err);
  }
});

/* ───────────── Settings: change password ───────────── */
router.get('/settings', (req, res) => res.render('admin/settings'));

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
    clearSession(res);
    res.redirect('/admin/login?m=pwchanged');
  } catch (err) {
    next(err);
  }
});

module.exports = router;
