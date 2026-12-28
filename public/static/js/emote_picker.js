(function () {
  'use strict';

  var CDN = 'https://cdn.7tv.app/emote/';
  var LS_PREFIX = '7tv_v1_';
  var LS_TTL = 3600000;

  var emoteList = [];
  var emoteMap = Object.create(null);
  var _ready = false;
  var _readyCbs = [];

  function _fireReady() {
    _ready = true;
    for (var i = 0; i < _readyCbs.length; i++) _readyCbs[i]();
    _readyCbs = [];
    document.dispatchEvent(new CustomEvent('emotes-ready'));
    var titleEl = document.getElementById('post-title');
    if (titleEl && titleEl.getAttribute('contenteditable') !== 'true') {
      var t = titleEl.textContent;
      if (t) applyRender(titleEl, t);
    }
    var descEl = document.getElementById('post-desc');
    if (descEl && descEl.getAttribute('contenteditable') !== 'true') {
      renderInPlace(descEl);
    }
  }

  function setEmotes(list) {
    emoteList = [];
    emoteMap = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (e && typeof e.id === 'string' && typeof e.name === 'string') {
        emoteList.push(e);
        emoteMap[e.name] = e;
      }
    }
  }

  function storeEmotes(list, key) {
    setEmotes(list);
    try { localStorage.setItem(key, JSON.stringify({ ts: Date.now(), d: list })); } catch (_) {}
    _fireReady();
  }

  function loadEmotes(channelId) {
    var cacheKey = LS_PREFIX + (channelId || 'global');
    try {
      var raw = localStorage.getItem(cacheKey);
      if (raw) {
        var c = JSON.parse(raw);
        if (c && c.ts && Date.now() - c.ts < LS_TTL && Array.isArray(c.d) && c.d.length) {
          storeEmotes(c.d, cacheKey);
          return;
        }
      }
    } catch (_) {}

    var norm = function (list) {
      if (!Array.isArray(list)) return null;
      var out = list.map(function (e) { return { id: String(e.id || ''), name: String(e.name || '') }; })
        .filter(function (e) { return e.id && e.name; });
      return out.length ? out : null;
    };

    var fallback = function () {
      fetch('/api/7tv/emotes' + (channelId ? '?twitch_id=' + encodeURIComponent(channelId) : ''), { credentials: 'same-origin' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          var list = d && d.success ? norm(d.emotes) : null;
          if (list) storeEmotes(list, cacheKey);
          else _fireReady();
        })
        .catch(function () { _fireReady(); });
    };

    var directUrl = channelId
      ? 'https://7tv.io/v3/users/twitch/' + encodeURIComponent(channelId)
      : 'https://7tv.io/v3/emote-sets/global';
    fetch(directUrl)
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var list = norm(channelId ? (j && j.emote_set && j.emote_set.emotes) : (j && j.emotes));
        if (list) storeEmotes(list, cacheKey);
        else fallback();
      })
      .catch(fallback);
  }

  function searchEmotes(q, limit) {
    var max = limit || 24;
    if (!q) return emoteList.slice(0, max);
    var ql = q.toLowerCase();
    var starts = [], contains = [];
    for (var i = 0; i < emoteList.length; i++) {
      var nl = emoteList[i].name.toLowerCase();
      if (nl.indexOf(ql) === 0) starts.push(emoteList[i]);
      else if (nl.indexOf(ql) !== -1) contains.push(emoteList[i]);
    }
    return starts.concat(contains).slice(0, max);
  }

  function makeEmoteImg(emote, alt) {
    var img = document.createElement('img');
    img.className = 'emote-inline';
    img.src = CDN + emote.id + '/2x.webp';
    img.alt = alt;
    // Имя для кастомного тултипа (см. делегированный hover ниже). Нативный
    // title не ставим — иначе браузер покажет вторую подсказку поверх нашей.
    img.setAttribute('data-emote-name', emote.name);
    img.loading = 'lazy';
    return img;
  }

  function makeStvImg(id, alt) {
    var img = document.createElement('img');
    img.className = 'emote-inline stv-sticker';
    img.src = CDN + id + '/2x.webp';
    img.alt = alt;
    img.setAttribute('data-emote-name', alt);
    img.loading = 'lazy';
    // Неизвестный id — стикер не загрузится; возвращаем исходный текст.
    img.addEventListener('error', function () {
      if (img.parentNode) img.parentNode.replaceChild(document.createTextNode(alt), img);
    });
    return img;
  }

  // Второй проход — слово-в-слово, как в Twitch. Текст режется по пробелам, и
  // токен, ТОЧНО совпавший с именем эмоута (регистр учитывается), становится
  // картинкой. "база" -> эмоут, а "базой"/"база." -> текст (это другой токен),
  // ссылка (один токен без пробелов) с именем не совпадёт и остаётся текстом.
  // Совпадение идёт по ключу emoteMap, поэтому спецсимволы в имени безопасны.
  function bareNodes(text) {
    if (!text) return [];
    var out = [];
    var parts = text.split(/(\s+)/);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p === '') continue;
      var e = emoteMap[p];
      if (e) out.push(makeEmoteImg(e, p));
      else out.push(document.createTextNode(p));
    }
    return out;
  }

  function renderNodes(text) {
    // Первый проход — явный синтаксис :имя: (работает даже без пробелов вокруг
    // и покрывает имена, которые нельзя выразить словом). Имя ищется как ключ в
    // emoteMap, а не подставляется в регулярку. Шаблон совпадает с _7TV_NAME_RE
    // (api.py) и _EMOTE_RE (__init__.py).
    var segs = [], re = /:([^\s:/]{1,64}):/g, last = 0, m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) segs.push({ text: text.slice(last, m.index) });
      var emote = emoteMap[m[1]];
      if (emote) segs.push({ emote: emote, alt: m[0] });
      else if (/^[A-Za-z0-9]{1,32}$/.test(m[1])) segs.push({ stv: m[1], alt: m[0] });
      else segs.push({ text: m[0] });
      last = re.lastIndex;
    }
    if (last < text.length) segs.push({ text: text.slice(last) });

    // Второй проход — слово-в-слово по оставшимся текстовым кускам.
    var out = [];
    for (var i = 0; i < segs.length; i++) {
      if (segs[i].emote) {
        out.push(makeEmoteImg(segs[i].emote, segs[i].alt));
      } else if (segs[i].stv) {
        out.push(makeStvImg(segs[i].stv, segs[i].alt));
      } else {
        var nodes = bareNodes(segs[i].text);
        for (var j = 0; j < nodes.length; j++) out.push(nodes[j]);
      }
    }
    return out;
  }

  function applyRender(el, text) {
    while (el.firstChild) el.removeChild(el.firstChild);
    var nodes = renderNodes(text);
    for (var i = 0; i < nodes.length; i++) el.appendChild(nodes[i]);
  }

  // Хэштег-чип — это <a class="hashtag hashtag-link">#Тег</a>, и его текст И ЕСТЬ
  // имя тега. Если внутри такого узла подменить слово картинкой, видимое имя тега
  // разъедется с href, который по-прежнему ведёт на этот тег.
  //
  // Отвергаем ТОЛЬКО хэштег-контейнеры, а не любой <a>: <img> внутри <a> —
  // валидный HTML, и эмоуты в обычных ссылках ничему не мешают. Расширять
  // исключение без необходимости нельзя — это молча убрало бы рендер эмоутов там,
  // где он сейчас работает.
  function isHashtagContainer(node) {
    return !!(node && node.nodeType === 1 && node.classList &&
      (node.classList.contains('hashtag') || node.classList.contains('hashtag-link')));
  }

  function renderInPlace(el) {
    if (isHashtagContainer(el)) return;
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var p = n.parentNode;
        while (p && p !== el) {
          if (isHashtagContainer(p)) return NodeFilter.FILTER_REJECT;
          p = p.parentNode;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    }, false);
    var textNodes = [];
    var n;
    while ((n = walker.nextNode())) textNodes.push(n);
    for (var i = 0; i < textNodes.length; i++) {
      var node = textNodes[i];
      var val = node.nodeValue;
      // Пропускаем только пустые/пробельные узлы — в них эмоута быть не может.
      // Остальное прогоняем целиком: слова-эмоуты работают без двоеточий.
      if (!val || !val.trim()) continue;
      var replaced = renderNodes(val);
      var hasEmote = false;
      for (var j = 0; j < replaced.length; j++) {
        if (replaced[j].nodeType !== Node.TEXT_NODE) { hasEmote = true; break; }
      }
      if (!hasEmote) continue;
      var frag = document.createDocumentFragment();
      for (var k = 0; k < replaced.length; k++) frag.appendChild(replaced[k]);
      node.parentNode.replaceChild(frag, node);
    }
  }

  // ── Тултип с названием эмоута при наведении ────────────────────────────────
  // Плавающий (position: fixed), привязан к body — поэтому НЕ обрезается
  // overflow'ом карточек ленты. Один делегированный обработчик покрывает все
  // .emote-inline, включая добавленные динамически. Сверху нет места —
  // разворачивается вниз; по горизонтали не вылезает за экран.
  var tipEl = null;

  function ensureTip() {
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.className = 'emote-tip';
      tipEl.style.display = 'none';
      document.body.appendChild(tipEl);
    }
    return tipEl;
  }

  function showTip(img) {
    var name = img.getAttribute('data-emote-name');
    if (!name) return;
    var t = ensureTip();
    t.textContent = name;
    t.style.display = 'block';
    var r = img.getBoundingClientRect();
    var w = t.offsetWidth, h = t.offsetHeight;
    var left = r.left + r.width / 2 - w / 2;
    left = Math.max(4, Math.min(left, window.innerWidth - w - 4));
    var top = r.top - h - 6;
    if (top < 4) top = r.bottom + 6;
    t.style.left = left + 'px';
    t.style.top = top + 'px';
  }

  function hideTip() {
    if (tipEl) tipEl.style.display = 'none';
  }

  document.addEventListener('mouseover', function (e) {
    var t = e.target;
    if (t && t.classList && t.classList.contains('emote-inline')) showTip(t);
  });
  document.addEventListener('mouseout', function (e) {
    var t = e.target;
    if (t && t.classList && t.classList.contains('emote-inline')) hideTip();
  });
  document.addEventListener('scroll', hideTip, true);

  var acEl = null;
  var acList = [];
  var acIdx = -1;

  function ensureAC() {
    if (!acEl) {
      acEl = document.createElement('div');
      acEl.className = 'emote-ac';
      acEl.style.display = 'none';
      document.body.appendChild(acEl);
    }
    return acEl;
  }

  function hideAC() {
    if (acEl) acEl.style.display = 'none';
    acList = [];
    acIdx = -1;
  }

  function colonQuery(ta) {
    var pos = ta.selectionStart;
    // Кириллица и символы — см. комментарий в renderNodes.
    var m = ta.value.slice(0, pos).match(/:([^\s:/]*)$/);
    if (!m) return null;
    return { query: m[1], start: pos - m[0].length, end: pos };
  }

  function pickAC(ta, name, q) {
    ta.value = ta.value.slice(0, q.start) + ':' + name + ': ' + ta.value.slice(q.end);
    var p = q.start + name.length + 3;
    ta.selectionStart = ta.selectionEnd = p;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    hideAC();
    ta.focus();
  }

  function acSetIdx(idx) {
    if (!acEl) return;
    var items = acEl.querySelectorAll('.emote-ac-item');
    for (var i = 0; i < items.length; i++) items[i].classList.toggle('active', i === idx);
    acIdx = idx;
  }

  function showAC(ta, list) {
    var d = ensureAC();
    acList = list;
    acIdx = -1;
    d.innerHTML = '';
    var f = document.createDocumentFragment();
    for (var i = 0; i < list.length; i++) {
      (function (emote) {
        var row = document.createElement('div');
        row.className = 'emote-ac-item';
        var img = document.createElement('img');
        img.src = CDN + emote.id + '/1x.webp';
        img.alt = emote.name;
        img.loading = 'lazy';
        var sp = document.createElement('span');
        sp.textContent = emote.name;
        row.appendChild(img);
        row.appendChild(sp);
        row.addEventListener('mousedown', function (e) {
          e.preventDefault();
          var q = colonQuery(ta);
          if (q) pickAC(ta, emote.name, q);
        });
        f.appendChild(row);
      })(list[i]);
    }
    d.appendChild(f);
    var r = ta.getBoundingClientRect();
    var acHeight = 224; // 14rem
    var spaceBelow = window.innerHeight - r.bottom;
    if (spaceBelow < acHeight + 10 && r.top > acHeight + 10) {
      d.style.top = 'auto';
      d.style.bottom = (window.innerHeight - r.top + 4) + 'px';
      d.style.maxHeight = '14rem';
    } else {
      d.style.top = (r.bottom + 4) + 'px';
      d.style.bottom = 'auto';
      if (spaceBelow < acHeight + 10) {
        d.style.maxHeight = Math.max(100, spaceBelow - 12) + 'px';
      } else {
        d.style.maxHeight = '14rem';
      }
    }
    d.style.left = r.left + 'px';
    d.style.maxWidth = r.width + 'px';
    d.style.display = 'block';
  }

  function attachAC(ta) {
    ta.addEventListener('input', function () {
      if (!emoteList.length) { hideAC(); return; }
      var q = colonQuery(ta);
      if (!q) { hideAC(); return; }
      var matches = q.query.length ? searchEmotes(q.query, 20) : searchEmotes('', 20);
      if (!matches.length) { hideAC(); return; }
      showAC(ta, matches);
    });

    ta.addEventListener('keydown', function (e) {
      if (!acEl || acEl.style.display === 'none') return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        acSetIdx(Math.min(acIdx + 1, acList.length - 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        acSetIdx(Math.max(acIdx - 1, 0));
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        var q = colonQuery(ta);
        var name = (acIdx >= 0 && acList[acIdx]) ? acList[acIdx].name : (acList.length ? acList[0].name : null);
        if (q && name) pickAC(ta, name, q);
      } else if (e.key === 'Tab' && acIdx < 0 && acList.length) {
        e.preventDefault();
        var q = colonQuery(ta);
        if (q) pickAC(ta, acList[0].name, q);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        hideAC();
      }
    });

    ta.addEventListener('blur', function () {
      setTimeout(hideAC, 150);
    });
  }

  // ── Contenteditable autocomplete helpers ─────────────────────────────────

  function colonQueryCE() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var range = sel.getRangeAt(0);
    if (range.startContainer.nodeType !== Node.TEXT_NODE) return null;
    var node = range.startContainer;
    var text = node.nodeValue.slice(0, range.startOffset);
    // Кириллица и символы — см. комментарий в renderNodes.
    var m = text.match(/:([^\s:/]*)$/);
    if (!m) return null;
    return { query: m[1], node: node, startOff: range.startOffset - m[0].length, endOff: range.startOffset };
  }

  function pickACCE(name, q) {
    var range = document.createRange();
    range.setStart(q.node, q.startOff);
    range.setEnd(q.node, q.endOff);
    range.deleteContents();
    var t = document.createTextNode(':' + name + ': ');
    range.insertNode(t);
    var sel = window.getSelection();
    sel.collapse(t, t.length);
    hideAC();
  }

  function showACCE(list, caretRect) {
    var d = ensureAC();
    acList = list;
    acIdx = -1;
    d.innerHTML = '';
    var f = document.createDocumentFragment();
    for (var i = 0; i < list.length; i++) {
      (function (emote) {
        var row = document.createElement('div');
        row.className = 'emote-ac-item';
        var img = document.createElement('img');
        img.src = CDN + emote.id + '/1x.webp';
        img.alt = emote.name;
        img.loading = 'lazy';
        var sp = document.createElement('span');
        sp.textContent = emote.name;
        row.appendChild(img);
        row.appendChild(sp);
        row.addEventListener('mousedown', function (e) {
          e.preventDefault();
          var q = colonQueryCE();
          if (q) pickACCE(emote.name, q);
        });
        f.appendChild(row);
      })(list[i]);
    }
    d.appendChild(f);
    var acHeight = 224; // 14rem
    var spaceBelow = window.innerHeight - caretRect.bottom;
    if (spaceBelow < acHeight + 10 && caretRect.top > acHeight + 10) {
      d.style.top = 'auto';
      d.style.bottom = (window.innerHeight - caretRect.top + 4) + 'px';
      d.style.maxHeight = '14rem';
    } else {
      d.style.top = (caretRect.bottom + 4) + 'px';
      d.style.bottom = 'auto';
      if (spaceBelow < acHeight + 10) {
        d.style.maxHeight = Math.max(100, spaceBelow - 12) + 'px';
      } else {
        d.style.maxHeight = '14rem';
      }
    }
    d.style.left = caretRect.left + 'px';
    d.style.maxWidth = '';
    d.style.display = 'block';
  }

  function attachACContentEditable(div) {
    if (div._acCeAttached) return;
    div._acCeAttached = true;

    div.addEventListener('input', function () {
      if (!emoteList.length) { hideAC(); return; }
      var q = colonQueryCE();
      if (!q || !q.query.length) { hideAC(); return; }
      var matches = searchEmotes(q.query, 20);
      if (!matches.length) { hideAC(); return; }
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) { hideAC(); return; }
      var r = sel.getRangeAt(0).cloneRange();
      r.collapse(true);
      var rect = r.getBoundingClientRect();
      if (!rect || (!rect.left && !rect.bottom)) { hideAC(); return; }
      showACCE(matches, rect);
    });

    // Capture phase — fires before preview.js keydown handlers on same element
    div.addEventListener('keydown', function (e) {
      if (!acEl || acEl.style.display === 'none') return;
      if (e.key === 'ArrowDown') {
        e.preventDefault(); e.stopImmediatePropagation();
        acSetIdx(Math.min(acIdx + 1, acList.length - 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault(); e.stopImmediatePropagation();
        acSetIdx(Math.max(acIdx - 1, 0));
      } else if ((e.key === 'Enter' || e.key === 'Tab') && acIdx >= 0) {
        e.preventDefault(); e.stopImmediatePropagation();
        var q = colonQueryCE();
        if (q && acList[acIdx]) pickACCE(acList[acIdx].name, q);
      } else if (e.key === 'Tab' && acIdx < 0 && acList.length) {
        e.preventDefault(); e.stopImmediatePropagation();
        var q = colonQueryCE();
        if (q) pickACCE(acList[0].name, q);
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopImmediatePropagation();
        hideAC();
      }
    }, true /* capture */);

    div.addEventListener('blur', function () {
      setTimeout(hideAC, 150);
    });
  }

  // ─────────────────────────────────────────────────────────────────────────

  var pickerEl = null;
  var pickerTA = null;

  function buildPickerGrid(grid, q) {
    grid.innerHTML = '';
    var list = searchEmotes(q, 120);
    var f = document.createDocumentFragment();
    for (var i = 0; i < list.length; i++) {
      (function (emote) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'emote-picker-item';
        btn.title = emote.name;
        var img = document.createElement('img');
        img.src = CDN + emote.id + '/1x.webp';
        img.alt = emote.name;
        img.loading = 'lazy';
        btn.appendChild(img);
        btn.addEventListener('mousedown', function (e) {
          e.preventDefault();
          if (!pickerTA) return;
          var pos = typeof pickerTA._lastPos === 'number' ? pickerTA._lastPos : pickerTA.value.length;
          var before = pickerTA.value.slice(0, pos);
          var after = pickerTA.value.slice(pos);
          var insert = ':' + emote.name + ': ';
          pickerTA.value = before + insert + after;
          pickerTA._lastPos = pos + insert.length;
          pickerTA.selectionStart = pickerTA.selectionEnd = pickerTA._lastPos;
          pickerTA.dispatchEvent(new Event('input', { bubbles: true }));
          btn.classList.add('just-added');
          setTimeout(function () { btn.classList.remove('just-added'); }, 300);
          pickerTA.focus();
          pickerTA.selectionStart = pickerTA.selectionEnd = pickerTA._lastPos;
        });
        f.appendChild(btn);
      })(list[i]);
    }
    grid.appendChild(f);
  }

  function ensurePicker() {
    if (pickerEl) return pickerEl;
    var panel = document.createElement('div');
    panel.className = 'emote-picker';
    panel.style.display = 'none';

    var search = document.createElement('input');
    search.type = 'text';
    search.className = 'emote-picker-search';
    search.placeholder = 'Поиск смайлика...';
    search.autocomplete = 'off';

    var grid = document.createElement('div');
    grid.className = 'emote-picker-grid';

    search.addEventListener('input', function () { buildPickerGrid(grid, search.value.trim()); });
    search.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        hidePicker();
        if (pickerTA) pickerTA.focus();
      }
    });

    panel.appendChild(search);
    panel.appendChild(grid);
    document.body.appendChild(panel);

    document.addEventListener('click', function (e) {
      if (!pickerEl || pickerEl.style.display === 'none') return;
      if (!pickerEl.contains(e.target) && !e.target.closest('.emote-btn')) {
        hidePicker();
      }
    });

    pickerEl = panel;
    return panel;
  }

  function showPicker(btn, ta) {
    pickerTA = ta;
    ta._lastPos = ta.selectionStart || ta.value.length;
    ta.addEventListener('keyup', function () { ta._lastPos = ta.selectionStart; }, { passive: true });
    ta.addEventListener('click', function () { ta._lastPos = ta.selectionStart; }, { passive: true });
    var panel = ensurePicker();
    var grid = panel.querySelector('.emote-picker-grid');
    var searchEl = panel.querySelector('.emote-picker-search');
    searchEl.value = '';
    buildPickerGrid(grid, '');
    var r = btn.getBoundingClientRect();
    var pw = 280;
    var left = r.left;
    if (left + pw > window.innerWidth) left = window.innerWidth - pw - 8;
    
    var spaceBelow = window.innerHeight - r.bottom;
    var pickerHeight = 352; // 22rem max-height
    if (spaceBelow < pickerHeight + 12 && r.top > pickerHeight + 12) {
      panel.style.top = 'auto';
      panel.style.bottom = (window.innerHeight - r.top + 6) + 'px';
      panel.style.maxHeight = '22rem';
    } else {
      panel.style.top = (r.bottom + 6) + 'px';
      panel.style.bottom = 'auto';
      if (spaceBelow < pickerHeight + 12) {
        panel.style.maxHeight = Math.max(150, spaceBelow - 16) + 'px';
      } else {
        panel.style.maxHeight = '22rem';
      }
    }
    
    panel.style.left = Math.max(8, left) + 'px';
    panel.style.display = 'flex';
    searchEl.focus();
  }

  function hidePicker() {
    if (pickerEl) pickerEl.style.display = 'none';
  }

  window.EmotePicker = {
    get loaded() { return _ready; },

    onReady: function (cb) {
      if (_ready) cb();
      else _readyCbs.push(cb);
    },

    init: function (channelId) {
      loadEmotes(channelId || '');
    },

    applyRender: applyRender,

    attach: function (ta) {
      attachAC(ta);
    },

    attachCE: function (div) {
      attachACContentEditable(div);
    },

    renderInPlace: renderInPlace,

    attachPickerBtn: function (btn, ta) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (pickerEl && pickerEl.style.display !== 'none' && pickerTA === ta) {
          hidePicker();
        } else {
          showPicker(btn, ta);
        }
      });
    },
  };
})();
