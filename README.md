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
  - Customers register with their mobile number and a password.
  - They see their orders and status in **My account**, and the checkout form is pre-filled.
- **Admin panel** (`/admin`):
  - Dashboard.
  - Products: add, edit and delete, with name and description in EN/AR, picture, price, old price, stock and category.
  - Categories.
  - Orders: filter and change status. Cancelling returns items to stock.
  - Customers: search, see their orders, block or unblock.
  - Change your password.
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

## Run it on your PC (Windows)

Requirements: [Node.js 20+](https://nodejs.org). Open a terminal in this folder and run **one line at a time**:

```
npm install
npm run init
npm run setup
npm start
```

- `npm run init` fills in `.env` for local testing and makes a random secret key.
- `npm run setup` creates the database, then asks for your admin username and password. The password is typed hidden and never saved in a file.

Then open these:

- Store: http://localhost:3000
- Admin: http://localhost:3000/admin
- Customer accounts: http://localhost:3000/account

If you change `prisma/schema.prisma` later, run `npm run db:push`.

## Put it online

GitHub only stores the code. It can't run a server with a database, so the site needs a host. The project includes ready-made settings for **Render.com** (`render.yaml` + `Dockerfile`), and the Dockerfile also works on Railway, Fly.io or any VPS.

**Render (simplest):**

1. Create an account at render.com and connect your GitHub.
2. Click **New + → Blueprint** and pick this repository. Render reads `render.yaml`.
3. When asked, fill in these settings:
   - `PUBLIC_URL`: for example `https://techno-space.onrender.com`, or your own domain later.
   - `ADMIN_USERNAME` and `ADMIN_PASSWORD`: used once to create your admin account. Delete `ADMIN_PASSWORD` afterwards.
4. Deploy. Render gives the site free HTTPS. The database and product pictures are kept on a 1 GB persistent disk, which needs Render's paid "Starter" plan (about $7 a month). Without a disk, data would be lost on every restart.
5. To use your own domain, add it in Render under **Settings → Custom Domains** and update `PUBLIC_URL`.

## How orders reach your phone

1. The customer places an order, and it appears in **Admin → Orders**.
2. The thank-you page has a **"Send order on WhatsApp"** button. It opens WhatsApp to 01558420517 with the order already written.
3. *(Optional)* Automatic message for every order:
   - **CallMeBot (free):** follow the setup on callmebot.com, then set `NOTIFY_PROVIDER=callmebot` and `CALLMEBOT_API_KEY=...`.
   - **WhatsApp Business Cloud API:** set `NOTIFY_PROVIDER=cloud`, `WHATSAPP_CLOUD_TOKEN` and `WHATSAPP_CLOUD_PHONE_NUMBER_ID`.

---

### بالعربي باختصار

1. ثبّت Node.js، وافتح التيرمنال في الفولدر ده.
2. اكتب الأوامر دي سطر سطر: `npm install` ثم `npm run init` ثم `npm run setup` ثم `npm start`.
3. `npm run setup` هيسألك على اسم المستخدم وكلمة السر بتوع الأدمن، وانت اللي بتكتبهم.
4. ادخل `/admin` واضف منتجاتك (الصورة والوصف والسعر والكمية).
5. العملاء يقدروا يعملوا حساب من `/account` ويتابعوا طلباتهم.
6. علشان الموقع يشتغل أونلاين لازم استضافة زي Render، لأن GitHub بيحفظ الكود بس. الخطوات في الجزء الإنجليزي فوق.
