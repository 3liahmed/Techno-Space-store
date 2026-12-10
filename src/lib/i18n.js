const en = require('../locales/en.json');
const ar = require('../locales/ar.json');

const dictionaries = { en, ar };
const LANGS = ['en', 'ar'];

function translator(lang) {
  const dict = dictionaries[lang] || en;
  return (key, vars) => {
    let s = dict[key] ?? en[key] ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, v);
    return s;
  };
}

module.exports = { LANGS, translator, dictionaries };
