// Sends the store owner a WhatsApp message for every new order.
// API keys come ONLY from .env and are never sent to the browser.
const config = require('../config');
const { formatMoney } = require('../lib/helpers');

function buildOrderMessage(order, { forCustomer = false } = {}) {
  const lines = [];
  lines.push(forCustomer ? `New order #${order.id} – ${config.store.name}` : `🛒 New order #${order.id}`);
  lines.push('');
  for (const it of order.items) {
    lines.push(`• ${it.nameAr || it.nameEn} / ${it.nameEn} × ${it.quantity} = ${formatMoney(it.priceCents * it.quantity, 'en')}`);
  }
  lines.push('');
  lines.push(`Total: ${formatMoney(order.totalCents, 'en')}`);
  lines.push(`Name: ${order.customerName}`);
  lines.push(`Phone: ${order.phone}`);
  lines.push(`City: ${order.city}`);
  lines.push(`Address: ${order.address}`);
  if (order.notes) lines.push(`Notes: ${order.notes}`);
  if (!forCustomer) lines.push('', `${config.publicUrl}/admin/orders/${order.id}`);
  return lines.join('\n');
}

function whatsappLink(order) {
  const text = buildOrderMessage(order, { forCustomer: true });
  return `https://wa.me/${config.store.whatsapp}?text=${encodeURIComponent(text)}`;
}

async function notifyOwner(order) {
  const { provider } = config.notify;
  const text = buildOrderMessage(order);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    if (provider === 'callmebot' && config.notify.callmebotKey) {
      const url = new URL('https://api.callmebot.com/whatsapp.php');
      url.searchParams.set('phone', `+${config.store.whatsapp}`);
      url.searchParams.set('text', text);
      url.searchParams.set('apikey', config.notify.callmebotKey);
      const r = await fetch(url, { signal: controller.signal });
      return r.ok;
    }

    if (provider === 'cloud' && config.notify.cloudToken && config.notify.cloudPhoneNumberId) {
      const r = await fetch(
        `https://graph.facebook.com/v20.0/${encodeURIComponent(config.notify.cloudPhoneNumberId)}/messages`,
        {
          method: 'POST',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${config.notify.cloudToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: config.store.whatsapp,
            type: 'text',
            text: { body: text },
          }),
        }
      );
      return r.ok;
    }
    return false;
  } catch (err) {
    console.error('[notify] failed:', err.message); // never log the key
    return false;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { notifyOwner, whatsappLink, buildOrderMessage };
