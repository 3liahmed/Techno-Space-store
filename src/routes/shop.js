const express = require('express');
const prisma = require('../lib/prisma');
const { LANGS } = require('../lib/i18n');
const { safeLocalPath } = require('../lib/helpers');
const { cookieOpts } = require('../middleware/locals');
const { whatsappLink } = require('../services/notify');

const router = express.Router();
const PAGE_SIZE = 24;

router.get('/', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 80);
    const catSlug = String(req.query.cat || '').slice(0, 80);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);

    const categories = await prisma.category.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
    const activeCat = categories.find((c) => c.slug === catSlug) || null;

    const where = { isActive: true };
    if (activeCat) where.categoryId = activeCat.id;
    if (q) {
      where.OR = [
        { nameEn: { contains: q, mode: 'insensitive' } },
        { nameAr: { contains: q, mode: 'insensitive' } },
        { descriptionEn: { contains: q, mode: 'insensitive' } },
        { descriptionAr: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [products, total, anyProducts] = await Promise.all([
      prisma.product.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      prisma.product.count({ where }),
      prisma.product.count({ where: { isActive: true } }),
    ]);

    res.render('shop/home', {
      products,
      categories,
      activeCat,
      q,
      page,
      pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      storeIsEmpty: anyProducts === 0,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/product/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return next();
    const product = await prisma.product.findFirst({
      where: { id, isActive: true },
      include: { category: true },
    });
    if (!product) return next();
    res.render('shop/product', { product });
  } catch (err) {
    next(err);
  }
});

router.get('/cart', (req, res) => res.render('shop/cart'));

router.get('/order/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id).slice(0, 40);
    const order = await prisma.order.findUnique({ where: { publicId: id }, include: { items: true } });
    if (!order) return next();
    res.set('Cache-Control', 'no-store');
    res.render('shop/order', { order, waLink: whatsappLink(order) });
  } catch (err) {
    next(err);
  }
});

router.get('/lang/:lang', (req, res) => {
  const lang = LANGS.includes(req.params.lang) ? req.params.lang : 'ar';
  res.cookie('lang', lang, cookieOpts);
  res.redirect(safeLocalPath(req.query.next));
});

module.exports = router;
