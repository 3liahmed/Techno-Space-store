// Creates (or updates) the admin account.
// Asks for the username and password in the terminal (the password is hidden
// and never saved in any file – only a secure hash goes into the database).
// It does NOT add any products, reviews or fake data – the store starts empty
// and you add your real products from the admin panel.
require('dotenv').config();
const readline = require('readline');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => {
        if (s.includes(question)) rl.output.write(s);
        else rl.output.write('*');
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function main() {
  const ifMissing = process.argv.includes('--if-missing');
  if (ifMissing && (await prisma.admin.count()) > 0) return; // admin already exists – keep it
  let username = (process.env.ADMIN_USERNAME || '').trim();
  let password = process.env.ADMIN_PASSWORD || '';

  if ((!username || !password) && !process.stdin.isTTY) {
    console.log('No ADMIN_USERNAME / ADMIN_PASSWORD set and no terminal to ask – skipping admin creation.');
    return;
  }
  if (!username) username = (await ask('Admin username: ')).trim();
  if (!username) throw new Error('Username is required.');

  if (!password) {
    password = await ask(`Password for "${username}" (min 10 characters): `, { hidden: true });
    const again = await ask('Type the password again: ', { hidden: true });
    if (password !== again) throw new Error('Passwords do not match. Run `npm run db:seed` again.');
  }
  if (password.length < 10) {
    throw new Error('Password must be at least 10 characters. Run `npm run db:seed` again.');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.admin.upsert({
    where: { username },
    update: { passwordHash, tokenVersion: { increment: 1 } },
    create: { username, passwordHash },
  });
  console.log(`✔ Admin "${username}" is ready. Log in at /admin`);
}

main()
  .catch((err) => {
    console.error('✖', err.message);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
