// 6-digit login codes.
// - Customers (purpose "user"): SMS. On the live site Twilio Verify sends and checks the
//   code (it handles Egyptian SMS senders).
// - Admin (purpose "admin"): the code is made here and emailed to ADMIN_EMAIL via Resend.
// - On your PC without keys: codes are made here and printed in the terminal.
// Limits are kept in the database so they also work on Vercel:
//   wait 60 s between sends · max 5 sends per hour per number · code valid 10 min · max 5 tries.
const crypto = require('crypto');
const config = require('../config');
const prisma = require('../lib/prisma');

const RESEND_SECONDS = 60;
const MAX_SENDS_PER_HOUR = 5;
const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;

// 01xxxxxxxxx -> +201xxxxxxxxx
function toE164(phone) {
  return `+20${phone.slice(1)}`;
}

// 01558420517 -> 015•••••517
function maskPhone(phone) {
  return `${phone.slice(0, 3)}•••••${phone.slice(-3)}`;
}

// someone@gmail.com -> so•••••@gmail.com
function maskEmail(email) {
  const [name, domain] = String(email).split('@');
  return `${(name || '').slice(0, 2)}•••••@${domain || ''}`;
}

async function sendEmailCode(to, code) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.email.resendKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: config.email.from,
      to: [to],
      subject: `${code} is your ${config.store.name} admin code`,
      text: `Your ${config.store.name} admin login code is: ${code}\n\nIt expires in ${CODE_MINUTES} minutes. If you didn't try to log in, change your admin password.`,
      html: `<div style="font-family:Arial,sans-serif;font-size:16px"><p>Your <b>${config.store.name}</b> admin login code:</p><p style="font-size:32px;letter-spacing:8px;font-weight:bold">${code}</p><p style="color:#666">It expires in ${CODE_MINUTES} minutes. If you didn't try to log in, change your admin password.</p></div>`,
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) {
    let detail = '';
    try {
      detail = (await r.json()).message || '';
    } catch {
      /* ignore */
    }
    // Describe the key's shape (never the key itself) to make setup mistakes obvious in the logs.
    const k = config.email.resendKey;
    const shape = `key starts with "re_": ${k.startsWith('re_')}, length: ${k.length}`;
    throw new Error(`Resend ${r.status} ${detail} (${shape})`);
  }
}

function hashCode(phone, purpose, code) {
  return crypto.createHmac('sha256', config.jwtSecret).update(`otp:${purpose}:${phone}:${code}`).digest('hex');
}

async function twilio(path, params) {
  const { twilioSid, twilioToken, twilioVerifySid } = config.sms;
  const url = `https://verify.twilio.com/v2/Services/${encodeURIComponent(twilioVerifySid)}/${path}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(10000),
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  return { status: res.status, data };
}

/**
 * Sends a code. Returns one of:
 *  { ok: true, resendIn, devCode? }  |  { ok: false, error: 'wait', retryIn }
 *  { ok: false, error: 'limit' }      |  { ok: false, error: 'unavailable' | 'send_failed' }
 */
async function sendCode(phone, purpose) {
  // For the admin, "phone" is the admin email address.
  const byEmail = purpose === 'admin';
  if (byEmail ? !config.email.available : !config.sms.available) return { ok: false, error: 'unavailable' };

  const now = Date.now();
  const recent = await prisma.otpCode.findMany({
    where: { phone, purpose, createdAt: { gt: new Date(now - 60 * 60 * 1000) } },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  if (recent[0]) {
    const waited = (now - recent[0].createdAt.getTime()) / 1000;
    if (waited < RESEND_SECONDS) return { ok: false, error: 'wait', retryIn: Math.ceil(RESEND_SECONDS - waited) };
  }
  if (recent.length >= MAX_SENDS_PER_HOUR) return { ok: false, error: 'limit' };

  const expiresAt = new Date(now + CODE_MINUTES * 60 * 1000);

  if (byEmail) {
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    if (config.email.ready) {
      try {
        await sendEmailCode(phone, code);
      } catch (err) {
        console.error('[otp] email send failed:', err.message);
        return { ok: false, error: 'send_failed' };
      }
    } else {
      console.log(`\n  📧 [dev] admin login code: ${code}\n`);
    }
    await prisma.otpCode.create({ data: { phone, purpose, expiresAt, codeHash: hashCode(phone, purpose, code) } });
    return { ok: true, resendIn: RESEND_SECONDS };
  }

  if (config.sms.twilioReady) {
    try {
      const r = await twilio('Verifications', { To: toE164(phone), Channel: 'sms' });
      if (r.status === 429) return { ok: false, error: 'limit' };
      if (r.status >= 300) {
        console.error('[otp] Twilio send failed:', r.status, r.data && r.data.code, r.data && r.data.message);
        return { ok: false, error: 'send_failed' };
      }
    } catch (err) {
      console.error('[otp] Twilio send error:', err.message);
      return { ok: false, error: 'send_failed' };
    }
    await prisma.otpCode.create({ data: { phone, purpose, expiresAt } });
    return { ok: true, resendIn: RESEND_SECONDS };
  }

  // Local testing: make the code here and print it.
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await prisma.otpCode.create({ data: { phone, purpose, expiresAt, codeHash: hashCode(phone, purpose, code) } });
  console.log(`\n  📱 [dev] ${purpose} login code for ${phone}: ${code}\n`);
  return { ok: true, resendIn: RESEND_SECONDS, devCode: code };
}

/** Checks a code. Returns 'ok' | 'wrong' | 'expired' | 'too_many'. */
async function checkCode(phone, purpose, rawCode) {
  const code = String(rawCode || '').replace(/\D/g, '');
  const rec = await prisma.otpCode.findFirst({
    where: { phone, purpose, usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  });
  if (!rec) return 'expired';
  if (rec.attempts >= MAX_ATTEMPTS) return 'too_many';
  if (code.length !== 6) return 'wrong';

  await prisma.otpCode.update({ where: { id: rec.id }, data: { attempts: { increment: 1 } } });

  let approved = false;
  if (rec.codeHash) {
    const expected = Buffer.from(rec.codeHash);
    const given = Buffer.from(hashCode(phone, purpose, code));
    approved = expected.length === given.length && crypto.timingSafeEqual(expected, given);
  } else if (config.sms.twilioReady) {
    try {
      const r = await twilio('VerificationCheck', { To: toE164(phone), Code: code });
      if (r.status === 404) return 'expired';
      if (r.status === 429) return 'too_many';
      approved = r.status < 300 && r.data && r.data.status === 'approved';
    } catch (err) {
      console.error('[otp] Twilio check error:', err.message);
      return 'wrong';
    }
  }

  if (!approved) return rec.attempts + 1 >= MAX_ATTEMPTS ? 'too_many' : 'wrong';
  await prisma.otpCode.update({ where: { id: rec.id }, data: { usedAt: new Date() } });
  return 'ok';
}

module.exports = { sendCode, checkCode, maskPhone, maskEmail, RESEND_SECONDS };
