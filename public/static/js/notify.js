(function () {
  if (window.Notify && window.Notify.__ready) return;

  var EXIT_MS = 220;
  var CSS_HREF = '/static/css/notify.css';

  var TITLES = {
    success: 'Успешно',
    error: 'Ошибка',
    warn: 'Внимание',
    info: 'Инфо'
  };

  var ICONS = {
    success: '<polyline points="20 6 9 17 4 12"/>',
    error: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
    warn: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>'
  };

  function normalizeType(type) {
    if (ICONS[type]) return type;
    return type === 'warning' ? 'warn' : 'info';
  }

  function cssUrl() {
    var tag = document.querySelector('script[src*="notify.js"]');
    var m = tag && tag.getAttribute('src').match(/[?&]v=([^&]+)/);
    return m ? CSS_HREF + '?v=' + m[1] : CSS_HREF;
  }

  function ensureStylesheet() {
    if (document.querySelector('link[data-notify-css], link[href*="css/notify.css"]')) return;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = cssUrl();
    link.setAttribute('data-notify-css', '');
    document.head.appendChild(link);
  }

  function container() {
    var c = document.getElementById('notify-container-root');
    if (!c) {
      c = document.createElement('div');
      c.id = 'notify-container-root';
      c.className = 'notify-container';
      document.body.appendChild(c);
    }
    return c;
  }

  function remove(el) {
    if (!el || !el.parentNode || el.__leaving) return;
    el.__leaving = true;
    clearTimeout(el.__ttl);
    el.style.transform = '';
    el.style.opacity = '';
    el.classList.remove('show');
    el.classList.add('hide');
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, EXIT_MS);
  }

  function addSwipe(el) {
    var x0 = 0, y0 = 0, dx = 0, dy = 0, active = false;

    el.addEventListener('touchstart', function (e) {
      var t = e.touches[0];
      x0 = t.clientX; y0 = t.clientY; dx = dy = 0;
      active = true;
      el.classList.add('dragging');
    }, { passive: true });

    el.addEventListener('touchmove', function (e) {
      if (!active) return;
      var t = e.touches[0];
      dx = t.clientX - x0;
      dy = t.clientY - y0;
      el.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      el.style.opacity = Math.max(0, 1 - Math.max(Math.abs(dx), Math.abs(dy)) / 200);
    }, { passive: true });

    function end() {
      if (!active) return;
      active = false;
      el.classList.remove('dragging');
      if (Math.max(Math.abs(dx), Math.abs(dy)) > 80 || dy < -40) {
        remove(el);
      } else {
        el.style.transform = '';
        el.style.opacity = '';
      }
    }

    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', function () {
      active = false;
      el.classList.remove('dragging');
      el.style.transform = '';
      el.style.opacity = '';
    });
  }

  function build(type, title, body, ttl) {
    var el = document.createElement('div');
    el.className = 'notify ' + type;
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');

    var icon = document.createElement('div');
    icon.className = 'notify-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">' + ICONS[type] + '</svg>';
    el.appendChild(icon);

    var content = document.createElement('div');
    content.className = 'notify-content';
    if (title) {
      var t = document.createElement('div');
      t.className = 'notify-title';
      t.textContent = title;
      content.appendChild(t);
    }
    if (body) {
      var b = document.createElement('div');
      b.className = 'notify-body';
      b.textContent = body;
      content.appendChild(b);
    }
    el.appendChild(content);

    if (ttl > 0) {
      var bar = document.createElement('div');
      bar.className = 'notify-bar';
      bar.style.setProperty('--n-duration', ttl + 'ms');
      el.appendChild(bar);
    }

    el.dismiss = function () { remove(el); };
    el.addEventListener('click', function () { remove(el); });
    addSwipe(el);
    return el;
  }

  function show(type, message, meta) {
    try {
      type = normalizeType(type);

      var title = null, body = '';
      if (message && typeof message === 'object') {
        title = message.title || null;
        body = message.message || message.body || JSON.stringify(message);
      } else {
        body = message || '';
      }
      if (!title) title = TITLES[type];

      var ttl = meta && meta.timeout != null ? parseInt(meta.timeout, 10) : 3000;
      if (!(ttl > 0)) ttl = 0;

      ensureStylesheet();
      var el = build(type, title, body, ttl);
      container().appendChild(el);
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { el.classList.add('show'); });
      });
      if (ttl > 0) el.__ttl = setTimeout(function () { remove(el); }, ttl);
      return el;
    } catch (e) {
      console.error('notify.show error', e);
    }
  }

  window.Notify = window.Notify || {};

  window.Notify.show = function (titleOrType, message, extra) {
    try {
      var p = window.parent;
      if (p && p !== window && p.Notify && typeof p.Notify.show === 'function' && p.Notify.show !== window.Notify.show) {
        return p.Notify.show(titleOrType, message, extra);
      }
    } catch (e) {}

    if (!message) return show('info', titleOrType, extra);
    if (titleOrType === 'warning' || TITLES[titleOrType]) return show(titleOrType, message, extra);
    return show('info', { title: titleOrType, message: message }, extra);
  };

  window.Notify.dismissAll = function () {
    var list = document.querySelectorAll('#notify-container-root .notify');
    for (var i = 0; i < list.length; i++) remove(list[i]);
  };

  window.Notify.__ready = true;

  var queued = window.__notify_queue || [];
  if (queued.length) {
    setTimeout(function () {
      queued.forEach(function (args) {
        try { window.Notify.show.apply(window.Notify, args); } catch (e) {}
      });
      window.__notify_queue = [];
    }, 0);
  }
})();
