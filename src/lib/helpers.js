const ORDER_STATUSES = ['NEW', 'CONFIRMED', 'SHIPPED', 'DELIVERED', 'CANCELLED'];

function formatMoney(cents, lang) {
  const locale = lang === 'ar' ? 'ar-EG' : 'en-EG';
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'EGP',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

// "149.5" -> 14950 ; returns null if invalid
function parseMoney(input) {
  const s = String(input ?? '').trim().replace(',', '.');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}

function centsToInput(cents) {
  if (cents == null) return '';
  return (cents / 100).toFixed(2).replace(/\.00$/, '');
}

function localized(obj, field, lang) {
  const ar = obj[`${field}Ar`];
  const en = obj[`${field}En`];
  return lang === 'ar' ? ar || en : en || ar;
}

function slugify(text) {
  return String(text)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9؀-ۿ]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || `cat-${Date.now()}`;
}

function clean(str, max = 500) {
  return String(str ?? '').trim().slice(0, max);
}

// Egyptian mobile: 01xxxxxxxxx (11 digits). Arabic-Indic digits accepted.
function normalizeEgPhone(input) {
  const arabic = '٠١٢٣٤٥٦٧٨٩';
  let s = String(input ?? '').replace(/[٠-٩]/g, (d) => String(arabic.indexOf(d)));
  s = s.replace(/[\s\-()]/g, '');
  if (s.startsWith('+20')) s = '0' + s.slice(3);
  else if (s.startsWith('0020')) s = '0' + s.slice(4);
  else if (s.startsWith('20') && s.length === 12) s = '0' + s.slice(2);
  return /^01[0125]\d{8}$/.test(s) ? s : null;
}

// Only allow redirects to local paths (prevents open-redirect attacks)
function safeLocalPath(p, fallback = '/') {
  if (typeof p !== 'string') return fallback;
  if (!p.startsWith('/') || p.startsWith('//') || p.startsWith('/\\')) return fallback;
  return p;
}

module.exports = {
  ORDER_STATUSES,
  formatMoney,
  parseMoney,
  centsToInput,
  localized,
  slugify,
  clean,
  normalizeEgPhone,
  safeLocalPath,
};
