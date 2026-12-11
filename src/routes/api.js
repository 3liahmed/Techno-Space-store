const express = require('express');
const rateLimit = require('express-rate-limit');
const prisma = require('../lib/prisma');
const { clean, normalizeEgPhone, localized } = require('../lib/helpers');
const { notifyOwner, whatsappLink } = require('../services/notify');

const { isLimited, hit, clientIp } = require('../lib/throttle');

const router = express.Router();

const orderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many orders from this device. Please try again later.' },
});

// Current price/stock for items in the browser cart.
router.get('/products', async (req, res, next) => {
  try {
    const ids = String(req.query.ids || '')
      .split(',')
      .map((x) => parseInt(x, 10))
      .filter((x) => Number.isInteger(x) && x > 0)
      .slice(0, 50);
    if (!ids.length) return res.json({ products: [] });
    const products = await prisma.product.findMany({ where: { id: { in: ids }, isActive: true } });
    res.json({
      products: products.map((p) => ({
        id: p.id,
        name: localized(p, 'name', req.lang),
        priceCents: p.priceCents,
        stock: p.stock,
        image: p.imagePath,
      })),
    });
  } catch (err) {
    next(err);
  }
});

class OrderError extends Error {}

router.post('/orders', orderLimiter, async (req, res, next) => {
  // Requiring JSON blocks cross-site form posts (they can't send this content type without CORS).
  if (!req.is('application/json')) return res.status(415).json({ error: 'Unsupported content type' });

  const b = req.body || {};
  const customerName = clean(b.name, 80);
  const phone = normalizeEgPhone(b.phone);
  const city = clean(b.city, 60);
  const address = clean(b.address, 300);
  const notes = clean(b.notes, 500);

  const errors = {};
  if (customerName.length < 2) errors.name = true;
  if (!phone) errors.phone = true;
  if (city.length < 2) errors.city = true;
  if (address.length < 5) errors.address = true;

  // Merge duplicate lines, validate quantities.
  const qtyById = new Map();
  if (Array.isArray(b.items)) {
    for (const it of b.items.slice(0, 50)) {
      const id = parseInt(it && it.id, 10);
      const qty = parseInt(it && it.qty, 10);
      if (Number.isInteger(id) && id > 0 && Number.isInteger(qty) && qty > 0 && qty <= 99) {
        qtyById.set(id, Math.min(99, (qtyById.get(id) || 0) + qty));
      }
    }
  }
  if (!qtyById.size) errors.items = true;
  if (Object.keys(errors).length) return res.status(400).json({ error: 'validation', fields: errors });

  // Spam protection kept in the database: max 10 orders per hour per network, 5 per phone number.
  const ipKey = `order:ip:${clientIp(req)}`;
  const phoneKey = `order:phone:${phone}`;
  if ((await isLimited(ipKey, 10, 60 * 60 * 1000)) || (await isLimited(phoneKey, 5, 60 * 60 * 1000))) {
    return res.status(429).json({ error: 'Too many orders. Please try again later or contact us on WhatsApp.' });
  }

  try {
    const order = await prisma.$transaction(async (tx) => {
      const products = await tx.product.findMany({
        where: { id: { in: [...qtyById.keys()] }, isActive: true },
      });
      if (products.length !== qtyById.size) throw new OrderError('Some products are no longer available.');

      let totalCents = 0;
      const items = [];
      for (const p of products) {
        const quantity = qtyById.get(p.id);
        // Atomic stock check + decrement (safe against two people buying the last item).
        const updated = await tx.product.updateMany({
          where: { id: p.id, stock: { gte: quantity } },
          data: { stock: { decrement: quantity } },
        });
        if (updated.count !== 1) throw new OrderError(`Not enough stock for "${p.nameEn}".`);
        // Prices always come from the database, never from the browser.
        totalCents += p.priceCents * quantity;
        items.push({ productId: p.id, nameEn: p.nameEn, nameAr: p.nameAr, priceCents: p.priceCents, quantity });
      }

      return tx.order.create({
        data: {
          customerName, phone, city, address, notes, totalCents,
          userId: req.user ? req.user.id : null,
          items: { create: items },
        },
        include: { items: true },
      });
    });

    await Promise.all([hit(ipKey), hit(phoneKey)]);

    // Fire-and-forget notification to the owner's phone.
    notifyOwner(order).then((ok) => {
      if (ok) prisma.order.update({ where: { id: order.id }, data: { notifiedAt: new Date() } }).catch(() => {});
    });

    res.status(201).json({ id: order.publicId, number: order.id, whatsapp: whatsappLink(order) });
  } catch (err) {
    if (err instanceof OrderError) return res.status(409).json({ error: err.message });
    next(err);
  }
});

module.exports = router;
