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

  /* ---------- Welcome window: log in or continue as guest ----------
     Shown once to visitors who are not logged in. "Continue as guest" is remembered
     in this browser for 30 days, so it doesn't keep popping up. */
  var welcome = document.getElementById('welcomeDialog');
  if (welcome && typeof welcome.showModal === 'function') {
    var KEY = 'ts_welcome_dismissed';
    var dismissed = 0;
    try { dismissed = parseInt(localStorage.getItem(KEY), 10) || 0; } catch (e) { dismissed = Date.now(); }
    if (Date.now() - dismissed > 30 * 24 * 60 * 60 * 1000) {
      var closeWelcome = function () {
        try { localStorage.setItem(KEY, String(Date.now())); } catch (e) { /* ignore */ }
        welcome.classList.add('closing');
        setTimeout(function () { welcome.classList.remove('closing'); welcome.close(); }, 220);
      };
      welcome.querySelector('[data-welcome-guest]').addEventListener('click', closeWelcome);
      welcome.addEventListener('cancel', function (e) { e.preventDefault(); closeWelcome(); }); // Esc key
      welcome.addEventListener('click', function (e) { if (e.target === welcome) closeWelcome(); }); // click outside
      setTimeout(function () { welcome.showModal(); }, 500);
    }
  }

  /* ---------- Admin visitors chart: grow the bars ---------- */
  document.querySelectorAll('.bar[data-h]').forEach(function (bar) {
    bar.style.setProperty('--h', (parseInt(bar.getAttribute('data-h'), 10) || 0) + '%');
    bar.style.setProperty('--d', (parseInt(bar.getAttribute('data-d'), 10) || 0) + 'ms');
  });

  /* ---------- Confirm dialogs for delete forms ---------- */
  document.querySelectorAll('form.confirm-form').forEach(function (f) {
    f.addEventListener('submit', function (e) {
      if (!window.confirm(f.getAttribute('data-confirm') || 'Are you sure?')) e.preventDefault();
    });
  });

  /* ---------- Admin picture: shrink before upload + preview ----------
     Phone photos are often 5–12 MB, but the host (Vercel) refuses uploads over ~4.5 MB.
     So the browser resizes the picture to max 1600 px and re-saves it as JPEG first. */
  var imgInput = document.getElementById('imageInput');
  var imgPreview = document.getElementById('imagePreview');
  var MAX_SIDE = 1600;
  var pendingResize = null;

  function shrinkImage(file) {
    return new Promise(function (resolve) {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return resolve(file);
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight;
        var scale = Math.min(1, MAX_SIDE / Math.max(w, h));
        // Small enough already: keep the original file untouched.
        if (scale === 1 && file.size <= 1.5 * 1024 * 1024) { URL.revokeObjectURL(url); return resolve(file); }
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff'; // JPEG has no transparency: put PNG cut-outs on white
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob(function (blob) {
          if (!blob || blob.size >= file.size) return resolve(file);
          var name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
          resolve(new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() }));
        }, 'image/jpeg', 0.85);
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }

  if (imgInput && imgPreview) {
    var imgForm = imgInput.form;
    var submitBtn = imgForm && imgForm.querySelector('button[type="submit"]');
    imgInput.addEventListener('change', function () {
      var file = imgInput.files && imgInput.files[0];
      if (!file) return;
      if (submitBtn) submitBtn.disabled = true;
      pendingResize = shrinkImage(file).then(function (small) {
        if (small !== file && window.DataTransfer) {
          try {
            var dt = new DataTransfer();
            dt.items.add(small);
            imgInput.files = dt.files;
          } catch (e) { /* very old browser: keep the original */ }
        }
        var shown = (imgInput.files && imgInput.files[0]) || file;
        var img = document.createElement('img');
        img.alt = 'Preview';
        img.src = URL.createObjectURL(shown);
        imgPreview.replaceChildren(img);
        var note = document.createElement('small');
        note.className = 'muted img-size';
        note.textContent = Math.round(shown.size / 1024) + ' KB';
        imgPreview.appendChild(note);
      }).finally(function () {
        pendingResize = null;
        if (submitBtn) submitBtn.disabled = false;
      });
    });
    if (imgForm) {
      imgForm.addEventListener('submit', function (e) {
        if (pendingResize) { e.preventDefault(); pendingResize.then(function () { imgForm.requestSubmit ? imgForm.requestSubmit() : imgForm.submit(); }); return; }
        var f = imgInput.files && imgInput.files[0];
        if (f && f.size > 3 * 1024 * 1024) {
          e.preventDefault();
          window.alert('This picture is still larger than 3 MB. Please choose a smaller picture (JPG, PNG or WEBP).');
        }
      });
    }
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

  /* ---------- 6-digit code boxes ---------- */
  function setupOtp(root, onComplete) {
    var boxes = [].slice.call(root.querySelectorAll('.otp-box'));
    var hidden = root.querySelector('input[name="code"]');
    function value() { return boxes.map(function (b) { return b.value; }).join(''); }
    function sync() {
      hidden.value = value();
      boxes.forEach(function (b) { b.classList.toggle('filled', b.value !== ''); });
      if (hidden.value.length === boxes.length && onComplete) onComplete(hidden.value);
    }
    function fill(digits, from) {
      var i = from;
      digits.split('').forEach(function (d) { if (i < boxes.length) { boxes[i].value = d; i++; } });
      boxes[Math.min(i, boxes.length - 1)].focus();
      sync();
    }
    function toEnglish(s) { return String(s).replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); }); }
    boxes.forEach(function (box, i) {
      box.addEventListener('input', function () {
        var digits = toEnglish(box.value).replace(/\D/g, '');
        box.value = '';
        if (digits) fill(digits, i); else sync();
      });
      box.addEventListener('keydown', function (e) {
        if (e.key === 'Backspace' && !box.value && i > 0) { boxes[i - 1].value = ''; boxes[i - 1].focus(); sync(); e.preventDefault(); }
        else if (e.key === 'ArrowLeft') { (boxes[document.dir === 'rtl' ? i + 1 : i - 1] || box).focus(); }
        else if (e.key === 'ArrowRight') { (boxes[document.dir === 'rtl' ? i - 1 : i + 1] || box).focus(); }
      });
      box.addEventListener('paste', function (e) {
        var text = toEnglish((e.clipboardData || window.clipboardData).getData('text')).replace(/\D/g, '');
        if (text) { e.preventDefault(); fill(text.slice(0, boxes.length), 0); }
      });
      box.addEventListener('focus', function () { box.select(); });
    });
    return {
      value: value,
      focus: function () { (boxes.find(function (b) { return !b.value; }) || boxes[0]).focus(); },
      clear: function () { boxes.forEach(function (b) { b.value = ''; }); sync(); boxes[0].focus(); },
      shake: function () {
        root.classList.remove('shake'); void root.offsetWidth; root.classList.add('shake');
        if (navigator.vibrate) { try { navigator.vibrate(120); } catch (e) { /* ignore */ } }
      },
      success: function () { root.classList.add('ok'); }
    };
  }

  function setBusy(btn, busy) {
    if (!btn) return;
    btn.disabled = busy;
    btn.classList.toggle('busy', busy);
  }

  // Admin code page: plain form that submits itself when 6 digits are typed.
  document.querySelectorAll('form.otp-auto-submit').forEach(function (form) {
    var root = form.querySelector('[data-otp]');
    var btn = form.querySelector('button[type="submit"]');
    var otp = setupOtp(root, function () { setBusy(btn, true); form.submit(); });
    form.addEventListener('submit', function (e) {
      if (otp.value().length !== 6) { e.preventDefault(); otp.shake(); }
      else setBusy(btn, true);
    });
    if (document.querySelector('[data-shake]')) otp.shake();
    otp.focus();
  });

  // Customer login: phone -> code -> (name) -> done, with animated steps.
  var flow = document.getElementById('otpFlow');
  if (flow && flow.querySelector('[data-step="phone"]')) {
    var OT = {};
    try { OT = JSON.parse(document.getElementById('otp-i18n').textContent); } catch (e) { OT = {}; }
    var steps = {};
    flow.querySelectorAll('.otp-step').forEach(function (s) { steps[s.getAttribute('data-step')] = s; });
    var state = { phone: '', timer: null };
    var codeForm = steps.code;
    var otpCtl = setupOtp(codeForm.querySelector('[data-otp]'), function () { submitCode(); });
    var resendBtn = codeForm.querySelector('.otp-resend');

    function show(name) {
      Object.keys(steps).forEach(function (k) { steps[k].classList.toggle('active', k === name); });
      var first = steps[name].querySelector('input:not([type=hidden])');
      if (name === 'code') setTimeout(function () { otpCtl.focus(); }, 50);
      else if (first) setTimeout(function () { first.focus(); }, 50);
    }
    function err(step, key, extra) {
      var box = steps[step].querySelector('.otp-error');
      if (!key) { box.hidden = true; return; }
      var msg = OT[key] || OT.generic;
      if (key === 'wait' && extra) msg = OT.wait;
      box.textContent = msg;
      box.hidden = false;
      box.classList.remove('pop'); void box.offsetWidth; box.classList.add('pop');
    }
    function post(url, body) {
      body.next = flow.getAttribute('data-next') || '/account';
      return fetch(url, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body)
      }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { d._ok = r.ok; return d; }); });
    }
    function countdown(seconds) {
      clearInterval(state.timer);
      var left = seconds;
      function tick() {
        if (left <= 0) { clearInterval(state.timer); resendBtn.disabled = false; resendBtn.textContent = OT.resend; return; }
        resendBtn.disabled = true;
        resendBtn.textContent = (OT.resendIn || '{s}').replace('{s}', left);
        left--;
      }
      tick();
      state.timer = setInterval(tick, 1000);
    }
    function afterSend(d) {
      state.phone = d.phone;
      codeForm.querySelector('.otp-masked').textContent = d.masked;
      var dev = codeForm.querySelector('.dev-note');
      if (dev && d.devCode) { dev.textContent = OT.devNote + ' ' + d.devCode; dev.hidden = false; }
      countdown(d.resendIn || 60);
    }
    function finish(next) {
      show('done');
      setTimeout(function () { window.location.href = next || '/account'; }, 900);
    }

    steps.phone.addEventListener('submit', function (e) {
      e.preventDefault();
      err('phone');
      var btn = steps.phone.querySelector('button');
      var phone = steps.phone.elements.phone.value;
      setBusy(btn, true);
      post('/account/otp/send', { phone: phone }).then(function (d) {
        setBusy(btn, false);
        if (!d._ok) { err('phone', d.error === 'phone' ? 'phone' : d.error); return; }
        otpCtl.clear();
        err('code');
        afterSend(d);
        show('code');
      }).catch(function () { setBusy(btn, false); err('phone', 'generic'); });
    });

    function submitCode() {
      var btn = codeForm.querySelector('button[type="submit"]');
      if (otpCtl.value().length !== 6) { otpCtl.shake(); return; }
      if (btn.disabled) return;
      err('code');
      setBusy(btn, true);
      post('/account/otp/verify', { phone: state.phone, code: otpCtl.value() }).then(function (d) {
        setBusy(btn, false);
        if (!d._ok) { otpCtl.shake(); err('code', d.error); if (d.error !== 'wrong') return; setTimeout(otpCtl.clear, 350); return; }
        otpCtl.success();
        if (d.status === 'needName') setTimeout(function () { show('name'); }, 350);
        else finish(d.next);
      }).catch(function () { setBusy(btn, false); err('code', 'generic'); });
    }
    codeForm.addEventListener('submit', function (e) { e.preventDefault(); submitCode(); });

    resendBtn.addEventListener('click', function () {
      setBusy(resendBtn, true);
      post('/account/otp/send', { phone: state.phone }).then(function (d) {
        setBusy(resendBtn, false);
        if (!d._ok) { err('code', d.error); if (d.retryIn) countdown(d.retryIn); return; }
        err('code');
        otpCtl.clear();
        afterSend(d);
      }).catch(function () { setBusy(resendBtn, false); err('code', 'generic'); });
    });
    codeForm.querySelector('.otp-change').addEventListener('click', function () { clearInterval(state.timer); show('phone'); });

    steps.name.addEventListener('submit', function (e) {
      e.preventDefault();
      err('name');
      var f = steps.name.elements;
      var btn = steps.name.querySelector('button');
      if (f.name.value.trim().length < 2) { err('name', 'name'); return; }
      setBusy(btn, true);
      post('/account/otp/complete', { name: f.name.value, city: f.city.value, address: f.address.value }).then(function (d) {
        setBusy(btn, false);
        if (!d._ok) { err('name', d.error === 'expired' ? 'expired' : d.error); if (d.error === 'expired') setTimeout(function () { show('phone'); }, 1200); return; }
        finish(d.next);
      }).catch(function () { setBusy(btn, false); err('name', 'generic'); });
    });

    show('phone');
  }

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
