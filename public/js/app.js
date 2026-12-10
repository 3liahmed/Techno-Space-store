
(function () {
  'use strict';

  var root = document.documentElement;
  var CART_KEY = 'ts_cart';
  var i18nEl = document.getElementById('i18n');
  var T = {};
  try { T = i18nEl ? JSON.parse(i18nEl.textContent) : {}; } catch (e) { T = {}; }
  var lang = T.lang || root.lang || 'en';

  /* ---------- Theme (dark / light) ---------- */
  function setTheme(theme) {
    root.setAttribute('data-theme', theme);
    var secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = 'theme=' + theme + '; Path=/; Max-Age=31536000; SameSite=Lax' + secure;
  }
  var themeBtn = document.getElementById('themeToggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      setTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
    });
  }

  /* ---------- Confirm dialogs for delete forms ---------- */
  document.querySelectorAll('form.confirm-form').forEach(function (f) {
    f.addEventListener('submit', function (e) {
      if (!window.confirm(f.getAttribute('data-confirm') || 'Are you sure?')) e.preventDefault();
    });
  });

  /* ---------- Admin image preview ---------- */
  var imgInput = document.getElementById('imageInput');
  var imgPreview = document.getElementById('imagePreview');
  if (imgInput && imgPreview) {
    imgInput.addEventListener('change', function () {
      var file = imgInput.files && imgInput.files[0];
      if (!file) return;
      var img = document.createElement('img');
      img.alt = 'Preview';
      img.src = URL.createObjectURL(file);
      imgPreview.replaceChildren(img);
    });
  }

  /* ---------- Cart (stored in this browser) ---------- */
  function readCart() {
    try {
      var c = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
      return Array.isArray(c) ? c.filter(function (x) { return x && x.id > 0 && x.qty > 0; }) : [];
    } catch (e) { return []; }
  }
  function writeCart(cart) {
    try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (e) { /* storage blocked */ }
    updateBadge();
  }
  function updateBadge() {
    var badge = document.getElementById('cartCount');
    if (!badge) return;
    var n = readCart().reduce(function (s, x) { return s + x.qty; }, 0);
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.hidden = n === 0;
  }
  function addToCart(id, qty) {
    var cart = readCart();
    var line = cart.find(function (x) { return x.id === id; });
    if (line) line.qty = Math.min(99, line.qty + qty);
    else cart.push({ id: id, qty: Math.min(99, qty) });
    writeCart(cart);
  }

  var toastTimer;
  function toast(msg) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 1800);
  }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('.add-to-cart');
    if (!btn || btn.disabled) return;
    var id = parseInt(btn.getAttribute('data-id'), 10);
    var qtyInputId = btn.getAttribute('data-qty-input');
    var qty = 1;
    if (qtyInputId) {
      var input = document.getElementById(qtyInputId);
      qty = Math.max(1, Math.min(parseInt(input.max, 10) || 99, parseInt(input.value, 10) || 1));
    }
    addToCart(id, qty);
    toast(T.added || 'Added');
  });

  updateBadge();

  /* ---------- Cart page ---------- */
  var cartList = document.getElementById('cartList');
  if (!cartList) return;

  var fmt = new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-EG', { style: 'currency', currency: 'EGP', maximumFractionDigits: 2 });
  function money(cents) { return fmt.format(cents / 100); }

  var products = {};

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function render() {
    var cart = readCart();
    // Drop products that no longer exist in the store.
    var known = cart.filter(function (x) { return products[x.id]; });
    if (known.length !== cart.length) { cart = known; writeCart(cart); }

    document.getElementById('cartEmpty').hidden = cart.length > 0;
    document.getElementById('cartFull').hidden = cart.length === 0;
    cartList.replaceChildren();
    var total = 0;

    cart.forEach(function (line) {
      var p = products[line.id];
      if (p.stock > 0 && line.qty > p.stock) line.qty = Math.min(p.stock, 99);
      total += p.priceCents * line.qty;

      var li = el('li', 'cart-line' + (p.stock <= 0 ? ' unavailable' : ''));
      if (p.image) { var img = el('img'); img.src = p.image; img.alt = ''; li.appendChild(img); }
      else li.appendChild(el('span', 'ph'));

      var info = el('div');
      info.appendChild(el('div', 'name', p.name));
      info.appendChild(el('div', 'muted small', money(p.priceCents)));
      var controls = el('div', 'controls');
      if (p.stock > 0) {
        var q = el('input');
        q.type = 'number'; q.min = '1'; q.max = String(Math.min(p.stock, 99)); q.value = String(line.qty);
        q.setAttribute('aria-label', T.qty || 'Quantity');
        q.addEventListener('change', function () {
          var v = Math.max(1, Math.min(Math.min(p.stock, 99), parseInt(q.value, 10) || 1));
          var c = readCart();
          c.forEach(function (x) { if (x.id === line.id) x.qty = v; });
          writeCart(c); render();
        });
        controls.appendChild(q);
      } else {
        controls.appendChild(el('span', 'small', T.outOfStock || 'Out of stock'));
      }
      var rm = el('button', 'link-btn', T.remove || 'Remove');
      rm.type = 'button';
      rm.addEventListener('click', function () {
        writeCart(readCart().filter(function (x) { return x.id !== line.id; }));
        render();
      });
      controls.appendChild(rm);
      info.appendChild(controls);
      li.appendChild(info);
      li.appendChild(el('div', 'line-total', money(p.priceCents * line.qty)));
      cartList.appendChild(li);
    });

    writeCartSilently(cart);
    document.getElementById('cartTotal').textContent = money(total);
    var anyOut = cart.some(function (x) { return products[x.id].stock <= 0; });
    document.getElementById('checkoutBtn').disabled = cart.length === 0 || anyOut;
  }

  function writeCartSilently(cart) {
    try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (e) { /* ignore */ }
    updateBadge();
  }

  function load() {
    var cart = readCart();
    if (!cart.length) { products = {}; render(); return; }
    var ids = cart.map(function (x) { return x.id; }).join(',');
    fetch('/api/products?ids=' + encodeURIComponent(ids), { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        products = {};
        (data.products || []).forEach(function (p) { products[p.id] = p; });
        render();
      })
      .catch(function () { showError(T.error); });
  }

  var form = document.getElementById('checkoutForm');
  var errBox = document.getElementById('checkoutError');
  var submitBtn = document.getElementById('checkoutBtn');
  function showError(msg) { errBox.textContent = msg || T.error; errBox.hidden = false; }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    errBox.hidden = true;
    form.querySelectorAll('[aria-invalid]').forEach(function (x) { x.removeAttribute('aria-invalid'); });
    if (!form.checkValidity()) { form.reportValidity(); return; }

    var fd = new FormData(form);
    var body = {
      name: fd.get('name'), phone: fd.get('phone'), city: fd.get('city'),
      address: fd.get('address'), notes: fd.get('notes'),
      items: readCart().map(function (x) { return { id: x.id, qty: x.qty }; })
    };
    submitBtn.disabled = true;
    submitBtn.textContent = T.sending || '…';

    fetch('/api/orders', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body)
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (res) {
        if (res.ok && res.data.id) {
          writeCart([]);
          window.location.href = '/order/' + encodeURIComponent(res.data.id);
          return;
        }
        if (res.data && res.data.fields) {
          Object.keys(res.data.fields).forEach(function (k) {
            var f = form.elements[k];
            if (f) f.setAttribute('aria-invalid', 'true');
          });
          showError(T.error);
        } else {
          showError(res.data && res.data.error);
          load();
        }
        submitBtn.disabled = false;
        submitBtn.textContent = T.submit;
      })
      .catch(function () {
        showError(T.error);
        submitBtn.disabled = false;
        submitBtn.textContent = T.submit;
      });
  });

  load();
})();
