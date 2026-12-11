// Database-backed attempt limits + admin activity log.
const prisma = require('./prisma');

/** True if `key` already has `limit` or more events in the last `windowMs`. */
async function isLimited(key, limit, windowMs) {
  const count = await prisma.rateEvent.count({ where: { key, createdAt: { gt: new Date(Date.now() - windowMs) } } });
  return count >= limit;
}

async function hit(key) {
  await prisma.rateEvent.create({ data: { key } });
  // Occasional clean-up of old events.
  if (Math.random() < 0.02) {
    prisma.rateEvent.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } }).catch(() => {});
  }
}

async function clear(key) {
  await prisma.rateEvent.deleteMany({ where: { key } });
}

function clientIp(req) {
  return String(req.ip || '').slice(0, 64);
}

/** Records an admin action. Never throws (the log must not break the panel). */
async function audit(req, action, detail = '') {
  try {
    const actor = (req.admin && req.admin.username) || 'unknown';
    await prisma.auditLog.create({ data: { actor: actor.slice(0, 100), action: action.slice(0, 60), detail: String(detail).slice(0, 300), ip: clientIp(req) } });
  } catch (err) {
    console.error('[audit]', err.message);
  }
}

module.exports = { isLimited, hit, clear, clientIp, audit };
