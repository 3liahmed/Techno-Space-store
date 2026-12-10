// Prepares .env for running on your own PC:
//  - creates .env from .env.example if it doesn't exist
//  - generates a strong JWT_SECRET if it's missing or still "change-me"
//  - switches to local-testing mode (http://localhost, no forced HTTPS)
// Run with:  npm run init        (safe to run again; keeps your other settings)
// For production use:  npm run init -- --production https://your-domain.com
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const envPath = path.join(root, '.env');
const examplePath = path.join(root, '.env.example');

const args = process.argv.slice(2);
const production = args.includes('--production');
const domain = args.find((a) => a.startsWith('https://'));
if (production && !domain) {
  console.error('Usage: npm run init -- --production https://your-domain.com');
  process.exit(1);
}

let text = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : fs.readFileSync(examplePath, 'utf8');
const lines = text.split(/\r?\n/);

function get(key) {
  const line = lines.find((l) => l.startsWith(`${key}=`));
  return line === undefined ? undefined : line.slice(key.length + 1);
}
function set(key, value) {
  const i = lines.findIndex((l) => l.startsWith(`${key}=`));
  if (i >= 0) lines[i] = `${key}=${value}`;
  else lines.push(`${key}=${value}`);
}

const secret = get('JWT_SECRET');
if (!secret || secret === 'change-me' || secret.length < 32) {
  set('JWT_SECRET', crypto.randomBytes(48).toString('hex'));
  console.log('✔ Generated a new JWT_SECRET');
}

if (production) {
  set('NODE_ENV', 'production');
  set('FORCE_HTTPS', 'true');
  set('PUBLIC_URL', domain.replace(/\/+$/, ''));
  set('TRUST_PROXY', '1');
  console.log(`✔ Production mode for ${domain} (HTTPS required)`);
} else {
  set('NODE_ENV', 'development');
  set('FORCE_HTTPS', 'false');
  set('PUBLIC_URL', `http://localhost:${get('PORT') || 3000}`);
  set('TRUST_PROXY', '0');
  console.log('✔ Local testing mode (http://localhost)');
}

const db = get('DATABASE_URL') || '';
if (!db.startsWith('"postgres') && !db.startsWith('postgres')) {
  console.log('⚠ Put your Neon PostgreSQL links in .env: DATABASE_URL and DATABASE_URL_UNPOOLED (see README).');
}

fs.writeFileSync(envPath, lines.join('\n'));
console.log('✔ .env is ready. Next: npm run setup');
