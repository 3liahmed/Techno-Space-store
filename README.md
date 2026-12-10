# Techno Space – Phone Accessories Store

An online store built with Node.js, Express and Prisma. It has an admin panel, customer accounts, dark/light themes and an English / Arabic switch.

## What's inside

- **Shop:**
  - Products with pictures, descriptions, prices and stock.
  - Categories, search and a cart.
  - Cash on delivery.
- **Orders:**
  - Every order is saved and shown in the admin panel.
  - The customer gets a button that sends the full order to WhatsApp **01558420517**.
  - Optionally, an automatic WhatsApp message reaches your phone for every order (see below).
- **Customer accounts** (optional – guests can still order):
  - Customers log in with their mobile number and a **6-digit SMS code** – no password. New customers just add their name.
  - They see their orders and status in **My account**, and the checkout form is pre-filled.
- **Admin panel** (`/admin`):
  - Dashboard.
  - Products: add, edit and delete, with name and description in EN/AR, picture, price, old price, stock and category.
  - Categories.
  - Orders: filter and change status. Cancelling returns items to stock.
  - Customers: search, see their orders, block or unblock.
  - Change your password.
  - **2-step login:** after the password, a 6-digit code is emailed to the admin Gmail.
- **Dark / light** mode button, plus an **English / العربية** button with full RTL. The site opens in Arabic by default.
- **No fake content:** no fake reviews, ratings, "sold" counters or sample products. The store starts empty.

## Security

- **HTTPS is required in production.** The server refuses to start without it. Plain HTTP is redirected to HTTPS, and an HSTS header is sent.
- **Secrets live only in `.env`** (or the host's environment settings). They are never in the code, never sent to the browser and never pushed to GitHub.
- **Passwords:** admin and customer passwords are stored only as bcrypt hashes. Logins are rate-limited.
- **Sessions:** cookies are `httpOnly`, `Secure` and `SameSite`. Changing a password logs out other sessions.
- **CSRF tokens** protect every form, plus a strict Content-Security-Policy and other security headers.
- **Prices come from the database,** never from the browser. Stock is decremented atomically, so the last item can't be sold twice.
- **Image uploads:** only real JPG/PNG/WEBP files up to 3 MB are accepted, with random file names.

## Put it online on Vercel (free)

The site runs on Vercel. The database is free PostgreSQL (**Prisma Postgres** or **Neon**) and product pictures on **Vercel Blob**, so nothing is lost between requests.

1. Push the code to GitHub. Vercel deploys every push automatically.
2. In your Vercel project, open **Storage**:
   - **Create Database → Prisma Postgres** (or Neon) and connect it to this project. This adds `DATABASE_URL`.
   - **Create → Blob** (public) and connect it. This adds `BLOB_READ_WRITE_TOKEN`.
3. Open **Settings → Environment Variables** and add these three:
   - `JWT_SECRET`: a long random string. Make one with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.
   - `ADMIN_USERNAME`: your admin username.
   - `ADMIN_PASSWORD`: used once to create the admin account. Delete it after the first successful deploy, then change your password in Admin → Settings.
4. **Deployments → Redeploy.** The build creates the database tables and your admin account by itself.
5. HTTPS is automatic on Vercel. To use your own domain, add it under **Settings → Domains**.

Optional settings: `STORE_WHATSAPP` (default 201558420517), the `SOCIAL_*` links and `NOTIFY_PROVIDER`.

## Run it on your PC (Windows)

Requirements: [Node.js 20](https://nodejs.org). Open a terminal in this folder and run **one line at a time**:

```
npm install
npm run init
```

Then open `.env` and paste `DATABASE_URL`. You can copy it from Vercel → Storage → your database → **.env.local** tab. Then run:

```
npm run setup
npm start
```

- Store: http://localhost:3000
- Admin: http://localhost:3000/admin
- Customer accounts: http://localhost:3000/account

The PC and Vercel can share the same database. If you change `prisma/schema.prisma` later, run `npm run db:push`.

## 6-digit login codes

**Admin code by email (Resend, free):**
1. Sign up at resend.com **with the same Gmail** you'll use as `ADMIN_EMAIL` (no domain needed to send to yourself).
2. Create an API key.
3. In Vercel add `ADMIN_EMAIL` (your Gmail) and `RESEND_API_KEY` (type **Secret**), then redeploy.

Until this is set, the admin logs in with the password only and the dashboard shows a warning.

**Customer code by SMS (Twilio Verify, paid per code):**
1. Create a Twilio account, upgrade it (trial accounts can only text numbers you verified), and create a **Verify Service** (code length 6).
2. In Vercel add `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` (Secret) and `TWILIO_VERIFY_SERVICE_SID`, then redeploy.

Until this is set, customer login shows "not available" on the live site, but guests can still order. On your PC, codes are printed in the terminal so you can test.

Limits: one code per 60 seconds, 5 codes per hour per number/email, codes expire after 10 minutes, 5 wrong tries max.

## How orders reach your phone

1. The customer places an order, and it appears in **Admin → Orders**.
2. The thank-you page has a **"Send order on WhatsApp"** button. It opens WhatsApp to 01558420517 with the order already written.
3. *(Optional)* Automatic message for every order:
   - **CallMeBot (free):** follow the setup on callmebot.com, then set `NOTIFY_PROVIDER=callmebot` and `CALLMEBOT_API_KEY=...`.
   - **WhatsApp Business Cloud API:** set `NOTIFY_PROVIDER=cloud`, `WHATSAPP_CLOUD_TOKEN` and `WHATSAPP_CLOUD_PHONE_NUMBER_ID`.

---

### بالعربي باختصار

**على Vercel:** من Storage اعمل قاعدة بيانات (Prisma Postgres أو Neon) واعمل Blob واربطهم بالمشروع. بعدها من Settings → Environment Variables ضيف `JWT_SECRET` و `ADMIN_USERNAME` و `ADMIN_PASSWORD`، واعمل Redeploy.


1. ثبّت Node.js، وافتح التيرمنال في الفولدر ده.
2. اكتب الأوامر دي سطر سطر: `npm install` ثم `npm run init`، بعدها حط `DATABASE_URL` في `.env`، وبعدها `npm run setup` ثم `npm start`.
3. `npm run setup` هيسألك على اسم المستخدم وكلمة السر بتوع الأدمن، وانت اللي بتكتبهم.
4. ادخل `/admin` واضف منتجاتك (الصورة والوصف والسعر والكمية).
5. العملاء يقدروا يعملوا حساب من `/account` ويتابعوا طلباتهم.
6. قبل `npm run setup` على جهازك، حط `DATABASE_URL` في `.env`.
