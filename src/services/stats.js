// Counts page views and unique visitors per day for the admin "Visitors" page.
const crypto = require('crypto');
const prisma = require('../lib/prisma');
const config = require('../config');

const COOKIE = 'ts_vid';
const BOT_RE = /bot|crawl|spider|slurp|facebookexternalhit|whatsapp|telegram|preview|headless|lighthouse|vercel|monitor|curl|wget|python|axios|node-fetch/i;
const SKIP_RE = /^\/(admin|api|css|js|uploads|lang|favicon|robots)/;

const cairoDay = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

function shouldCount(req) {
  if (req.method !== 'GET') return false;
  if (SKIP_RE.test(req.path)) return false;
  if (!req.accepts('html')) return false;
  if (BOT_RE.test(req.get('user-agent') || '')) return false;
  if (req.get('purpose') === 'prefetch' || req.get('sec-purpose')) return false;
  return true;
}

async function recordVisit(req, res) {
  let vid = req.cookies[COOKIE];
  if (!vid || !/^[a-f0-9-]{36}$/.test(vid)) {
    vid = crypto.randomUUID();
    res.cookie(COOKIE, vid, { httpOnly: true, sameSite: 'lax', secure: config.forceHttps, maxAge: 365 * 24 * 60 * 60 * 1000 });
  }
  const day = cairoDay();
  const path = (/^\/product\/\d+/.test(req.path) ? req.path.match(/^\/product\/\d+/)[0] : req.path).slice(0, 100);

  let isNew = true;
  try {
    await prisma.dailyVisitor.create({ data: { day, visitorId: vid } });
  } catch (err) {
    if (err && err.code === 'P2002') isNew = false; // already counted today
    else throw err;
  }
  await Promise.all([
    prisma.dailyStat.upsert({
      where: { day },
      create: { day, views: 1, visitors: isNew ? 1 : 0 },
      update: { views: { increment: 1 }, visitors: { increment: isNew ? 1 : 0 } },
    }),
    prisma.pageStat.upsert({
      where: { day_path: { day, path } },
      create: { day, path, views: 1 },
      update: { views: { increment: 1 } },
    }),
  ]);
}

// Express middleware. Stats must never break the shop, so errors are only logged.
async function trackVisits(req, res, next) {
  if (shouldCount(req)) {
    try {
      await recordVisit(req, res);
    } catch (err) {
      console.error('[stats]', err.message);
    }
  }
  next();
}

module.exports = { trackVisits, cairoDay };
