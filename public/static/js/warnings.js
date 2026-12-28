/**
 * Модалка предупреждений от модерации.
 *
 * Показывается при заходе на любую страницу, если у пользователя есть
 * непрочитанные предупреждения, и по виду повторяет подсказку раздела «Видосы»:
 * тот же тёмный оверлей, та же карточка, та же кнопка с заливкой и задержкой —
 * пользователь просил именно этот образец.
 *
 * Ключевое отличие от подсказки: её можно закрыть навсегда через localStorage,
 * а предупреждение — нельзя. Отметка о прочтении живёт на сервере, привязана к
 * логину и ставится только владельцем. Очистка localStorage не заставит
 * предупреждение исчезнуть, а чужое подтвердить невозможно: сервер берёт логин
 * из сессии и не смотрит на тело запроса.
 *
 * Предупреждения показываются по одному, от старых к новым: пачка из пяти
 * карточек сразу — это стена текста, которую никто не читает.
 */
(function () {
    'use strict';

    var COOLDOWN_MS = 2000;
    var SEVERITY = {
        info: { label: 'УВЕДОМЛЕНИЕ', color: '#56cfff' },
        warning: { label: 'ПРЕДУПРЕЖДЕНИЕ', color: '#fb932b' },
        severe: { label: 'СТРОГОЕ ПРЕДУПРЕЖДЕНИЕ', color: '#ed2b3b' }
    };

    function csrf() {
        return (document.body && document.body.getAttribute('data-csrf-token')) ||
            window.__CSRF_TOKEN || '';
    }

    function esc(value) {
        if (window.EscapeUtils && typeof window.EscapeUtils.escapeHtml === 'function') {
            return window.EscapeUtils.escapeHtml(value);
        }
        return String(value === null || value === undefined ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function formatDate(ts) {
        var n = Number(ts) || 0;
        if (!n) return '';
        return new Date(n * 1000).toLocaleString('ru-RU', {
            day: '2-digit', month: '2-digit', year: 'numeric',
            hour: '2-digit', minute: '2-digit'
        });
    }

    // Блокировка прокрутки берётся из общего счётчика, а не своим флагом:
    // два независимых «замка» на body развязывают друг друга при закрытии.
    function lock() {
        if (window.lockScroll) { window.lockScroll('warning-modal'); return; }
        document.body.style.overflow = 'hidden';
    }
    function unlock() {
        if (window.unlockScroll) { window.unlockScroll('warning-modal'); return; }
        document.body.style.overflow = '';
    }

    function build() {
        var modal = document.createElement('div');
        modal.className = 'warning-modal';
        modal.id = 'warning-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.innerHTML =
            '<div class="warning-modal-content">' +
                '<div class="warning-modal-header">' +
                    '<div class="warning-modal-icon-box"><span class="warning-modal-icon" aria-hidden="true"></span></div>' +
                    '<div class="warning-modal-title-block">' +
                        '<div class="warning-modal-label" id="warning-modal-label"></div>' +
                        '<h2 class="warning-modal-title" id="warning-modal-title"></h2>' +
                    '</div>' +
                '</div>' +
                '<div class="warning-modal-separator"></div>' +
                '<div class="warning-modal-body">' +
                    '<div class="warning-modal-alert"><p class="warning-modal-text" id="warning-modal-text"></p></div>' +
                    '<p class="warning-modal-meta" id="warning-modal-meta"></p>' +
                '</div>' +
                '<div class="warning-modal-footer">' +
                    '<button class="warning-modal-btn" id="warning-modal-btn" type="button" disabled>' +
                        '<span class="warning-modal-btn-fill" id="warning-modal-btn-fill"></span>' +
                        '<span class="warning-modal-btn-text">ОЗНАКОМЛЕН</span>' +
                    '</button>' +
                '</div>' +
            '</div>';
        document.body.appendChild(modal);
        return modal;
    }

    function show(queue, index) {
        if (index >= queue.length) { unlock(); return; }

        var item = queue[index];
        var modal = document.getElementById('warning-modal') || build();
        var meta = SEVERITY[item.severity] || SEVERITY.warning;

        modal.style.setProperty('--warning-accent', meta.color);
        document.getElementById('warning-modal-label').textContent = meta.label;
        document.getElementById('warning-modal-title').textContent = item.title || 'Предупреждение';
        document.getElementById('warning-modal-text').innerHTML = esc(item.text).replace(/\n/g, '<br>');

        var from = item.anonymous_to_user ? 'от модерации' :
            (item.issued_by ? ('от ' + esc(item.issued_by)) : '');
        var when = formatDate(item.issued_at);
        document.getElementById('warning-modal-meta').innerHTML =
            [from, when].filter(Boolean).join(' · ');

        var btn = document.getElementById('warning-modal-btn');
        var fill = document.getElementById('warning-modal-btn-fill');
        btn.disabled = true;
        fill.classList.remove('animate');

        modal.classList.add('show');
        lock();

        // Задержка перед активацией кнопки — та же, что у подсказки раздела:
        // предупреждение не должно прокликиваться вслепую.
        setTimeout(function () { fill.classList.add('animate'); }, 50);
        setTimeout(function () { btn.disabled = false; }, COOLDOWN_MS + 50);

        btn.onclick = function () {
            if (btn.disabled) return;
            btn.disabled = true;
            fetch('/api/warnings/ack', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf() },
                credentials: 'same-origin',
                body: JSON.stringify({ id: item.id })
            }).then(function (r) { return r.json().catch(function () { return null; }); })
              .then(function (data) {
                  if (!data || !data.success) {
                      // Не удалось отметить — модалку не убираем: иначе
                      // предупреждение считалось бы прочитанным без записи.
                      btn.disabled = false;
                      if (window.Notify) window.Notify.show('error', 'Не удалось отметить прочтение');
                      return;
                  }
                  modal.classList.remove('show');
                  setTimeout(function () { show(queue, index + 1); }, 200);
              })
              .catch(function () {
                  btn.disabled = false;
                  if (window.Notify) window.Notify.show('error', 'Сервер недоступен');
              });
        };
    }

    function init() {
        // Счётчик приходит из шаблона: пустой запрос на каждой странице для
        // подавляющего большинства пользователей не нужен.
        var pending = Number(window.__UNREAD_WARNINGS) || 0;
        if (pending <= 0) return;

        // Стили подгружаются только когда модалка реально понадобится: у
        // подавляющего большинства заходов предупреждений нет, и платить за них
        // лишним запросом на каждой странице незачем. head.html — партиал тела,
        // <link> ему не место, поэтому вставляем в document.head отсюда.
        if (!document.getElementById('warning-modal-styles')) {
            var link = document.createElement('link');
            link.id = 'warning-modal-styles';
            link.rel = 'stylesheet';
            link.href = '/static/css/warnings.css';
            document.head.appendChild(link);
        }

        fetch('/api/warnings/unread', {
            credentials: 'same-origin',
            headers: { 'Accept': 'application/json' }
        }).then(function (r) { return r.json(); })
          .then(function (data) {
              var list = (data && data.warnings) || [];
              if (list.length) show(list, 0);
          })
          .catch(function () { /* модалка не критична для страницы */ });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
