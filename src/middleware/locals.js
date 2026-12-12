const config = require('../config');
const { LANGS, translator } = require('../lib/i18n');
const { formatMoney, localized } = require('../lib/helpers');

const cookieOpts = {
  httpOnly: false, // read by the front-end for the theme toggle; holds no secrets
  sameSite: 'lax',
  secure: config.forceHttps,
  maxAge: 365 * 24 * 60 * 60 * 1000,
};

function locals(req, res, next) {
  const lang = LANGS.includes(req.cookies.lang) ? req.cookies.lang : 'ar';
  const theme = req.cookies.theme === 'dark' ? 'dark' : 'light'; // white by default

  req.lang = lang;
  res.locals.lang = lang;
  res.locals.dir = lang === 'ar' ? 'rtl' : 'ltr';
  res.locals.theme = theme;
  res.locals.t = translator(lang);
  res.locals.money = (cents) => formatMoney(cents, lang);
  res.locals.L = (obj, field) => localized(obj, field, lang);
  res.locals.store = config.store;
  res.locals.socials = config.socials;
  res.locals.currentPath = req.path;
  res.locals.currentUrl = req.originalUrl.slice(0, 300);
  res.locals.year = new Date().getFullYear();
  next();
}

module.exports = { locals, cookieOpts };
