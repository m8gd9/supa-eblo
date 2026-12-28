
// ── Page scroll lock — the single source of truth for "the page behind a modal
// must not move". Reference-counted, not a boolean.
//
// The previous implementation treated the `modal-open` class as the lock state:
// lockScroll() returned early whenever the class was already present, and
// unlockScroll() released unconditionally. Both halves were wrong.
//
//  * Silent no-op: any component that put `modal-open` on <body> by hand made the
//    next lockScroll() a no-op, so `position: fixed` was never applied and the
//    page behind the modal scrolled freely.
//  * Silent release: any component that called unlockScroll() without having
//    locked — closeNotificationMenu() and closeMeModal() below both ran on EVERY
//    document click — tore the freeze off a modal someone else still had open.
//
// Counting holders instead of reading a class fixes the first. Named holders
// (below) plus per-owner flags at each call site fix the second: a release now
// has to name the same holder that took the lock, so a bare unlockScroll() from
// an unrelated component cannot free someone else's modal. `modal-open` is now
// purely a consequence of the lock — nothing outside this block may add or
// remove it.
(function () {
    var savedScrollY = 0;

    // Two kinds of holder share one freeze:
    //
    //  * Named holders — `lockScroll('feed-preview-modal')`. Idempotent, and
    //    releasable ONLY by the same name. This is what stops an outsider's bare
    //    unlockScroll() from stealing a lock it never took. Use a name only when
    //    the matching unlock lives in the same file; a name locked here and
    //    released by a keyless call somewhere else would never be released at all.
    //  * The anonymous holder — `lockScroll()` with no argument. Plain counter, so
    //    the existing keyless callers across head.html, footer.html, admin.js and
    //    turnstile_gate.js keep pairing correctly among themselves.
    //
    // The page is frozen while EITHER kind holds it.
    var anonDepth = 0;
    var named = Object.create(null);
    var namedCount = 0;

    function holders() { return anonDepth + namedCount; }

    // Must be read BEFORE the freeze is applied — once <body> is position:fixed the
    // document no longer overflows and the scrollbar is already gone.
    function measureScrollbar() {
        var w = window.innerWidth - document.documentElement.clientWidth;
        return w > 0 ? w : 0;
    }

    function freeze() {
        savedScrollY = window.scrollY || window.pageYOffset || 0;
        // Freezing <body> removes the document's scrollbar, which reflows the
        // viewport 10px wider and slides the whole page sideways. The fix is
        // `scrollbar-gutter: stable` on <html> (utilities.css), but it must be
        // conditional: on a page short enough to have no scrollbar there is
        // nothing to reserve, and reserving anyway shifts the page the other way
        // (measured: body 1440 -> 1430 at 1440x2400). So the measurement decides,
        // and CSS only keys off the result.
        if (measureScrollbar() > 0) {
            document.documentElement.setAttribute('data-scroll-lock-gutter', '');
        }
        document.body.style.position = 'fixed';
        document.body.style.top = '-' + savedScrollY + 'px';
        document.body.style.left = '0';
        document.body.style.right = '0';
        document.body.classList.add('modal-open');
    }

    function release() {
        document.body.style.position = '';
        document.body.style.top = '';
        document.body.style.left = '';
        document.body.style.right = '';
        document.body.classList.remove('modal-open');
        document.documentElement.removeAttribute('data-scroll-lock-gutter');
        // Restore from savedScrollY, not from body.style.top. Parsing the offset back
        // out of the DOM is what made the old lock unrecoverable once another
        // component had wiped the inline styles.
        window.scrollTo(0, savedScrollY);
    }

    window.lockScroll = function (name) {
        var was = holders();
        if (name) {
            if (named[name]) return;
            named[name] = true;
            namedCount += 1;
        } else {
            anonDepth += 1;
        }
        // Freeze only on the 0 -> 1 transition, so savedScrollY is captured once.
        // A nested lock that recaptured it would read 0 (the frozen document's
        // scrollY) and the final unlock would drop the user at the top of the page.
        if (was === 0) freeze();
    };

    window.unlockScroll = function (name) {
        if (name) {
            if (!named[name]) return;
            delete named[name];
            namedCount -= 1;
        } else {
            // Clamp. An unpaired extra unlock must not drive the counter negative —
            // that would make the NEXT genuine unlock a no-op and strand the page.
            if (anonDepth === 0) return;
            anonDepth -= 1;
        }
        if (holders() === 0) release();
    };

    // Read-only introspection for tests and for call sites that need to know whether
    // anything currently holds the page.
    window.isScrollLocked = function () { return holders() > 0; };
    window.__scrollLockDepth = function () { return holders(); };
})();

document.addEventListener('DOMContentLoaded', function () {
    var avatarBtn = document.getElementById('avatar-btn');
    var dropdownMenu = document.getElementById('dropdown-menu');
    var notifBtn = document.getElementById('notif-btn');
    var notifMenu = document.getElementById('notif-menu');
    var notifList = document.getElementById('notif-list');
    var notifFilters = document.getElementById('notif-filters');
    var notifBadge = document.getElementById('notif-badge');
    var notifClearBtn = document.getElementById('notif-clear-btn');
    var notifAllItems = [];
    var notifKnownMap = {};
    var notifHydrated = false;
    var notifSound = null;
    var notifSoundEnabled = true;
    var NOTIF_SOUND_KEY = 'notif_sound_enabled';
    var notifyReadyPromise = null;
    var notifCurrentFilter = 'all';
    var notifNeedsMarkOpened = false;
    var notifListLoading = false;
    var notifOpenedSending = false;
    var lastNotifListAt = 0;
    var lastNotifOpenedAt = 0;
    var notifAutoTimer = null;
    var NOTIF_LIST_MIN_INTERVAL = 1000;
    var NOTIF_OPENED_MIN_INTERVAL = 2000;
    var NOTIF_POLL_VISIBLE_MS = 20000;
    var NOTIF_POLL_HIDDEN_MS = 60000;
    var NOTIF_POLLER_LOCK_TTL_MS = 45000;
    var NOTIF_POLLER_LOCK_KEY = 'eblo:notif:poller-lock';
    // Ceiling for the error backoff. A server that is down should be probed
    // every few minutes, not every 20 seconds by every open tab at once.
    var NOTIF_POLL_MAX_BACKOFF_MS = 300000;
    // ±20% spread. Without it a restart resynchronises every client onto the
    // same tick and they all come back in one spike.
    var NOTIF_POLL_JITTER = 0.2;
    // A hung request must not take the loop down with it. fetch() has no default
    // timeout, so without this a single socket that never settles would stall
    // the settle-based reschedule forever and the tab would stop polling for the
    // life of the document.
    var NOTIF_REQUEST_TIMEOUT_MS = 15000;
    var notifPollFailures = 0;
    var authSessionExpired = false;
    var NOTIF_TAB_ID = 'tab-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
    var mobileDropdown = document.getElementById('mobile-dropdown');

    function escapeText(value) {
        return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    // WARNING: notification url is a link sink — entity-escaping is NOT a valid control here.
    // Allowlist only same-origin absolute paths (single leading slash, not protocol-relative)
    // or explicit http/https URLs. Everything else (javascript:, data:, vbscript:, //host, ...)
    // is dropped so an admin broadcast cannot store an executable-scheme URI.
    function safeNotifUrl(value) {
        var url = String(value || '').trim();
        if (!url) return '';
        if (/^\/(?!\/)/.test(url) || /^https?:\/\//i.test(url)) return url;
        return '';
    }

    function fmtTime(ts) {
        var t = Number(ts || 0);
        if (!t) return '';
        try {
            return new Date(t * 1000).toLocaleString('ru-RU');
        } catch (e) {
            return '';
        }
    }

    function notifCategory(item) {
        var kind = String((item && item.kind) || '').toLowerCase();
        var scope = String((item && item.scope) || '').toLowerCase();
        if (kind === 'comment_reply' || kind === 'post_comment' || kind === 'comment_pinned') return 'replies';
        if (kind === 'post_like') return 'ratings';
        if (kind === 'video_approved' || kind === 'video_rejected' || kind === 'video_viewed') return 'videos';
        if (scope === 'broadcast' || kind === 'admin_broadcast' || kind === 'system') return 'system';
        return 'system';
    }

    function notifIcon(item) {
        var category = notifCategory(item);
        var kind = String((item && item.kind) || '').toLowerCase();
        if (kind === 'comment_pinned') return '/static/image/pin.svg';
        if (kind === 'video_approved') return '/static/image/approved.svg';
        if (kind === 'video_rejected') return '/static/image/delete-icon.svg';
        if (kind === 'video_viewed') return '/static/image/view-icon.svg';
        if (category === 'ratings') return '/static/image/like.svg';
        if (category === 'replies') return '/static/image/comment.svg';
        return '/static/image/mobile-my-account.svg';
    }

    function renderNotifications(items) {
        if (!notifList) return;
        var source = Array.isArray(items) ? items : [];
        var filtered = source;
        if (notifCurrentFilter !== 'all') {
            filtered = source.filter(function (item) {
                return notifCategory(item) === notifCurrentFilter;
            });
        }

        if (!filtered.length) {
            notifList.innerHTML = '<div class="notif-empty">Пока уведомлений нет</div>';
            return;
        }

        var html = filtered.map(function (item) {
            var title = escapeText(item.title || 'Уведомление');
            var message = escapeText(item.message || '');
            var timeText = fmtTime(item.created_at);
            var stateClass = item.read ? ' read' : ' unread';
            var url = safeNotifUrl(item.url);
            var tag = url ? 'a' : 'div';
            var href = url ? ' href="' + escapeText(url) + '"' : '';
            var icon = escapeText(notifIcon(item));
            var idAttr = ' data-notif-id="' + String(Number(item.id || 0)) + '"';
            var scopeAttr = ' data-notif-scope="' + escapeText(String(item.scope || '')) + '"';
            return '<' + tag + ' class="notif-item' + stateClass + '"' + href + idAttr + scopeAttr + '>' +
                '<div class="notif-item-icon-wrap"><img src="' + icon + '" alt="icon" class="notif-item-icon"></div>' +
                '<div class="notif-item-content">' +
                '<div class="notif-item-title">' + title + '</div>' +
                '<div class="notif-item-message">' + message + '</div>' +
                (timeText ? '<div class="notif-item-time">' + escapeText(timeText) + '</div>' : '') +
                '</div>' +
                '</' + tag + '>';
        }).join('');

        notifList.innerHTML = html;
    }

    function notifKey(item) {
        var scope = String((item && item.scope) || '').toLowerCase();
        var id = Number((item && item.id) || 0);
        return scope + ':' + String(id);
    }

    function notifStamp(item) {
        var title = String((item && item.title) || '');
        var message = String((item && item.message) || '');
        var createdAt = Number((item && item.created_at) || 0);
        var readFlag = item && item.read ? '1' : '0';
        return String(createdAt) + '|' + readFlag + '|' + title + '|' + message;
    }

    function refreshKnownNotifications(items) {
        var next = {};
        var list = Array.isArray(items) ? items : [];
        for (var i = 0; i < list.length; i++) {
            next[notifKey(list[i])] = notifStamp(list[i]);
        }
        notifKnownMap = next;
    }

    function ensureNotifSound() {
        if (notifSound) return notifSound;
        try {
            notifSound = new Audio('/static/sounds/notify.webm');
            notifSound.preload = 'auto';
            notifSound.volume = 0.9;
        } catch (e) {
            notifSound = null;
        }
        return notifSound;
    }

    function readNotifSoundSetting() {
        try {
            var raw = localStorage.getItem(NOTIF_SOUND_KEY);
            if (raw === null || raw === undefined || raw === '') return true;
            return raw === '1' || raw === 'true';
        } catch (e) {
            return true;
        }
    }

    function syncNotifSoundSetting() {
        notifSoundEnabled = readNotifSoundSetting();
        if (!notifSoundEnabled && notifSound) {
            try {
                notifSound.pause();
                notifSound.currentTime = 0;
            } catch (e) { }
        }
    }

    function playNotifSound() {
        try {
            if (!notifSoundEnabled) return;
            var audio = ensureNotifSound();
            if (!audio) return;
            audio.currentTime = 0;
            var p = audio.play();
            if (p && typeof p.catch === 'function') p.catch(function () { });
        } catch (e) { }
    }

    syncNotifSoundSetting();
    window.addEventListener('notif-sound-changed', function () {
        syncNotifSoundSetting();
    });

    function ensureNotifyReady() {
        if (window.Notify && typeof window.Notify.show === 'function' && window.Notify.__ready) {
            return Promise.resolve(true);
        }
        if (notifyReadyPromise) return notifyReadyPromise;

        notifyReadyPromise = new Promise(function (resolve) {
            var existing = document.querySelector('script[src*="/static/js/notify.js"]');
            if (existing) {
                if (window.Notify && typeof window.Notify.show === 'function' && window.Notify.__ready) {
                    resolve(true);
                    return;
                }
                existing.addEventListener('load', function () {
                    resolve(!!(window.Notify && typeof window.Notify.show === 'function'));
                }, { once: true });
                existing.addEventListener('error', function () { resolve(false); }, { once: true });
                setTimeout(function () {
                    resolve(!!(window.Notify && typeof window.Notify.show === 'function'));
                }, 1200);
                return;
            }

            var script = document.createElement('script');
            script.src = '/static/js/notify.js';
            script.async = true;
            script.onload = function () {
                resolve(!!(window.Notify && typeof window.Notify.show === 'function'));
            };
            script.onerror = function () { resolve(false); };
            document.head.appendChild(script);
        });

        return notifyReadyPromise;
    }

    function announceNewNotifications(items) {
        var list = Array.isArray(items) ? items : [];
        if (!list.length) return;

        playNotifSound();

        ensureNotifyReady().then(function (ready) {
            if (!ready || !window.Notify || typeof window.Notify.show !== 'function') return;
            if (list.length === 1) {
                var one = list[0] || {};
                var title = String(one.title || 'Новое уведомление');
                var message = String(one.message || '').trim();
                window.Notify.show('info', message ? (title + ': ' + message) : title);
                return;
            }
            window.Notify.show('info', 'У вас ' + list.length + ' новых уведомлений');
        }).catch(function () { });
    }

    function canUseStorage() {
        try {
            return typeof window.localStorage !== 'undefined';
        } catch (e) {
            return false;
        }
    }

    function readPollerLock() {
        if (!canUseStorage()) return null;
        try {
            var raw = localStorage.getItem(NOTIF_POLLER_LOCK_KEY);
            if (!raw) return null;
            var parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object') return null;
            return parsed;
        } catch (e) {
            return null;
        }
    }

    function writePollerLock(expiresAt) {
        if (!canUseStorage()) return false;
        try {
            localStorage.setItem(
                NOTIF_POLLER_LOCK_KEY,
                JSON.stringify({ tabId: NOTIF_TAB_ID, expiresAt: Number(expiresAt || 0) })
            );
            return true;
        } catch (e) {
            return false;
        }
    }

    function isPollerLeader() {
        var lock = readPollerLock();
        if (!lock) return false;
        var now = Date.now();
        return String(lock.tabId || '') === NOTIF_TAB_ID && Number(lock.expiresAt || 0) > now;
    }

    function tryAcquirePollerLock() {
        if (authSessionExpired) return false;
        if (!canUseStorage()) return true;
        var now = Date.now();
        var lock = readPollerLock();
        var lockOwner = lock ? String(lock.tabId || '') : '';
        var lockExpires = lock ? Number(lock.expiresAt || 0) : 0;
        var canAcquire = !lockOwner || lockExpires <= now || lockOwner === NOTIF_TAB_ID;
        if (!canAcquire) return false;

        var nextExpires = now + NOTIF_POLLER_LOCK_TTL_MS;
        if (!writePollerLock(nextExpires)) return true;
        var after = readPollerLock();
        return !!after && String(after.tabId || '') === NOTIF_TAB_ID;
    }

    function refreshPollerLock() {
        if (!canUseStorage()) return;
        if (!isPollerLeader()) return;
        writePollerLock(Date.now() + NOTIF_POLLER_LOCK_TTL_MS);
    }

    function releasePollerLock() {
        if (!canUseStorage()) return;
        if (!isPollerLeader()) return;
        try {
            localStorage.removeItem(NOTIF_POLLER_LOCK_KEY);
        } catch (e) { }
    }

    function applyNotificationsData(data, source) {
        if (!data || !data.success) return;
        var requestSource = String(source || 'manual').toLowerCase();
        var nextItems = Array.isArray(data.items) ? data.items : [];
        var freshUnread = [];
        if (notifHydrated) {
            for (var i = 0; i < nextItems.length; i++) {
                var item = nextItems[i];
                if (!item || item.read) continue;
                var key = notifKey(item);
                var stamp = notifStamp(item);
                if (!notifKnownMap[key] || notifKnownMap[key] !== stamp) {
                    freshUnread.push(item);
                }
            }
        }

        notifAllItems = nextItems;
        renderNotifications(notifAllItems);
        setUnreadBadge(data.unread || 0);
        notifNeedsMarkOpened = Number(data.unread || 0) > 0;
        if (requestSource === 'auto' && notifHydrated && freshUnread.length > 0) {
            announceNewNotifications(freshUnread);
        }
        refreshKnownNotifications(notifAllItems);
        notifHydrated = true;
    }

    function setUnreadBadge(unread) {
        if (!notifBadge) return;
        var n = Number(unread || 0);
        if (!n || n < 0) {
            notifBadge.style.display = 'none';
            notifBadge.textContent = '0';
            if (notifBtn) notifBtn.classList.remove('has-unread');
            return;
        }
        notifBadge.style.display = 'inline-flex';
        notifBadge.textContent = n > 99 ? '99+' : String(n);
        if (notifBtn) notifBtn.classList.add('has-unread');
    }

    function loadNotifications(source) {
        if (authSessionExpired) return Promise.resolve(null);
        if (!notifList) return;
        var requestSource = String(source || 'manual').toLowerCase();
        var now = Date.now();
        if (notifListLoading) {
            if (notifHydrated) renderNotifications(notifAllItems);
            return;
        }
        if (requestSource !== 'manual' && now - lastNotifListAt < NOTIF_LIST_MIN_INTERVAL) return;
        notifListLoading = true;
        lastNotifListAt = now;
        var safetyTimer = setTimeout(function () { notifListLoading = false; }, 10000);
        var abort = null;
        var abortTimer = null;
        if (typeof AbortController !== 'undefined') {
            abort = new AbortController();
            abortTimer = setTimeout(function () {
                try { abort.abort(); } catch (e) { }
            }, NOTIF_REQUEST_TIMEOUT_MS);
        }
        return fetch('/api/notifications/list?limit=25', {
            credentials: 'same-origin',
            signal: abort ? abort.signal : undefined
        })
            .then(function (r) {
                if (r.status === 401) {
                    // The session is gone. Back off to the ceiling instead of
                    // latching off permanently: the user may re-authenticate in
                    // another tab, and a hard stop would leave this one silent
                    // for the life of the document. At the cap this is ~12
                    // requests an hour, not the 180 it used to make.
                    notifPollFailures = 99;
                    clearNotificationsUi();
                    throw new Error('notifications list unauthorized');
                }
                // The endpoint is revalidated via ETag, so the browser normally
                // turns a 304 back into a 200 from cache. If one ever surfaces
                // here, it means "nothing changed" — keep what is on screen.
                if (r.status === 304) return null;
                if (!r.ok) throw new Error('notifications list HTTP ' + r.status);
                return r.json();
            })
            .then(function (data) {
                // Only automatic polls drive the backoff. Letting a manual bell
                // click reset it would paper over a real outage, and letting one
                // fail inflate it would punish the poller for a user action.
                if (requestSource === 'auto') notifPollFailures = 0;
                if (data === null) return null;
                if (!data || !data.success) throw new Error('notifications list unsuccessful');
                applyNotificationsData(data, requestSource);
                if (isNotificationMenuOpen() && notifNeedsMarkOpened) {
                    markNotificationsOpened();
                }
                return data;
            })
            .catch(function (err) {
                if (requestSource === 'auto' && notifPollFailures < 99) {
                    notifPollFailures += 1;
                }
                if (typeof console !== 'undefined' && console && console.error) {
                    console.error('loadNotifications failed:', err);
                }
                // Only replace the loading spinner — never wipe already-hydrated notifications
                // on a transient error. The auto-poller / reopening the panel retries automatically.
                if (!notifHydrated && notifList) {
                    notifList.innerHTML = '<div class="notif-empty notif-error">Не удалось загрузить уведомления</div>';
                }
            })
            .finally(function () {
                clearTimeout(safetyTimer);
                if (abortTimer) clearTimeout(abortTimer);
                notifListLoading = false;
            });
    }

    function nextPollDelay() {
        var base = document.hidden ? NOTIF_POLL_HIDDEN_MS : NOTIF_POLL_VISIBLE_MS;
        if (notifPollFailures > 0) {
            base = Math.min(
                base * Math.pow(2, notifPollFailures),
                NOTIF_POLL_MAX_BACKOFF_MS
            );
        }
        var spread = base * NOTIF_POLL_JITTER;
        return Math.round(base - spread + Math.random() * spread * 2);
    }

    function clearNotificationsUi() {
        // The session ended: stop showing the previous session's notifications
        // and badge, which on a shared machine would otherwise stay on screen
        // for the next person to sit down.
        notifAllItems = [];
        notifHydrated = false;
        notifNeedsMarkOpened = false;
        if (notifList) notifList.innerHTML = '<div class="notif-empty">Нет уведомлений</div>';
        setUnreadBadge(0);
    }

    function clearViewerStorage() {
        try {
            sessionStorage.removeItem('feed_state');
            sessionStorage.removeItem('feed_html');
            sessionStorage.removeItem('feed_scroll');
            sessionStorage.removeItem('feed_saved_at');
        } catch (e) { }
        try {
            localStorage.removeItem(NOTIF_POLLER_LOCK_KEY);
        } catch (e) { }
        clearNotificationsUi();
    }

    window.addEventListener('auth:expired', function () {
        authSessionExpired = true;
        if (notifAutoTimer) {
            clearTimeout(notifAutoTimer);
            notifAutoTimer = null;
        }
        notifListLoading = false;
        releasePollerLock();
        clearViewerStorage();
        closeNotificationMenu();
    });

    document.addEventListener('click', function (e) {
        var logoutLink = e.target && e.target.closest
            ? e.target.closest('a[href="/logout"]')
            : null;
        if (logoutLink) clearViewerStorage();
    });

    function scheduleAutoNotificationsPoll() {
        if (notifAutoTimer) {
            clearTimeout(notifAutoTimer);
            notifAutoTimer = null;
        }
        if (authSessionExpired) return;
        notifAutoTimer = setTimeout(function () {
            if (authSessionExpired) return;
            if (tryAcquirePollerLock()) {
                refreshPollerLock();
                // Reschedule only once the request settles, so a failure's
                // backoff actually applies. Rescheduling synchronously kept the
                // cadence at 20s no matter how many requests were failing.
                var pending = loadNotifications('auto');
                if (pending && typeof pending.then === 'function') {
                    pending.then(scheduleAutoNotificationsPoll, scheduleAutoNotificationsPoll);
                    return;
                }
            }
            scheduleAutoNotificationsPoll();
        }, nextPollDelay());
    }

    function markNotificationsOpened() {
        var now = Date.now();
        if (notifOpenedSending) return;
        if (now - lastNotifOpenedAt < NOTIF_OPENED_MIN_INTERVAL) return;
        notifOpenedSending = true;
        lastNotifOpenedAt = now;
        return fetch('/api/notifications/opened', {
            method: 'POST',
            credentials: 'same-origin'
        })
            .then(function () {
                setUnreadBadge(0);
                for (var i = 0; i < notifAllItems.length; i++) {
                    notifAllItems[i].read = true;
                }
                renderNotifications(notifAllItems);
                notifNeedsMarkOpened = false;
            })
            .catch(function () { })
            .finally(function () {
                notifOpenedSending = false;
            });
    }

    function isNotificationMenuOpen() {
        if (!notifMenu) return false;
        return notifMenu.style.display === 'block' || notifMenu.classList.contains('show');
    }

    // Ownership flag for the shared page-scroll lock. Only the mobile branch of the
    // notification tab locks (the desktop panel is a dropdown and never did), but
    // closeNotificationMenu runs on EVERY document click — see the click listener
    // below. Releasing a lock this menu never took is what let a stray click
    // anywhere on the page tear the freeze off an open preview modal.
    var notifScrollLocked = false;

    function lockScrollForNotif() {
        if (notifScrollLocked) return;
        notifScrollLocked = true;
        if (window.lockScroll) window.lockScroll();
    }

    function unlockScrollForNotif() {
        if (!notifScrollLocked) return;
        notifScrollLocked = false;
        if (window.unlockScroll) window.unlockScroll();
    }

    function closeNotificationMenu() {
        if (!notifMenu) return;
        if (isNotificationMenuOpen() && notifNeedsMarkOpened) {
            markNotificationsOpened();
            notifNeedsMarkOpened = false;
        }
        notifMenu.style.display = 'none';
        notifMenu.classList.remove('show');
        notifMenu.style.transform = '';
        notifMenu.style.transition = '';
        var notifOverlay = document.getElementById('notif-modal-overlay');
        if (notifOverlay) notifOverlay.classList.remove('show');
        unlockScrollForNotif();
    }

    function markOneNotificationOpened(itemId, itemScope) {
        var nid = Number(itemId || 0);
        var scope = String(itemScope || '').trim().toLowerCase();
        if (!nid || !scope) return;

        fetch('/api/notifications/opened-item', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            keepalive: true,
            body: JSON.stringify({ id: nid, scope: scope })
        }).catch(function () { });
    }

    function markItemReadInUi(itemEl) {
        if (!itemEl || itemEl.classList.contains('read')) return;

        itemEl.classList.remove('unread');
        itemEl.classList.add('read');

        var itemId = Number(itemEl.getAttribute('data-notif-id') || 0);
        var unread = 0;
        for (var i = 0; i < notifAllItems.length; i++) {
            var current = notifAllItems[i];
            if (Number(current.id || 0) === itemId) {
                current.read = true;
            }
            if (!current.read) unread += 1;
        }
        setUnreadBadge(unread);
        notifNeedsMarkOpened = unread > 0;
    }

    if (avatarBtn && dropdownMenu) {
        avatarBtn.onclick = function (e) {
            e.stopPropagation();
            closeNotificationMenu();
            if (dropdownMenu.style.display === 'block') {
                dropdownMenu.style.display = 'none';
            } else {
                dropdownMenu.style.display = 'block';
                var rect = dropdownMenu.getBoundingClientRect();
                var viewportWidth = window.innerWidth;
                if (rect.right > viewportWidth) {
                    dropdownMenu.style.right = 'auto';
                    dropdownMenu.style.left = '0';
                } else {
                    dropdownMenu.style.right = '0';
                    dropdownMenu.style.left = 'auto';
                }
            }
        };
        document.addEventListener('click', function () {
            if (dropdownMenu && dropdownMenu.style.display === 'block') dropdownMenu.style.display = 'none';
            closeNotificationMenu();
            if (mobileDropdown && mobileDropdown.style.display === 'block') mobileDropdown.style.display = 'none';
        });
        dropdownMenu.onclick = function (e) { e.stopPropagation(); };
    }

    if (notifBtn && notifMenu) {
        if (notifClearBtn) {
            notifClearBtn.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                fetch('/api/notifications/clear', {
                    method: 'POST',
                    credentials: 'same-origin'
                })
                    .then(function (r) { return r.json(); })
                    .then(function (data) {
                        if (!data || !data.success) {
                            if (window.Notify && typeof window.Notify.show === 'function') {
                                window.Notify.show('error', 'Не удалось очистить уведомления');
                            }
                            return;
                        }
                        applyNotificationsData({ success: true, items: [], unread: 0 }, 'manual');
                    })
                    .catch(function () {
                        if (window.Notify && typeof window.Notify.show === 'function') {
                            window.Notify.show('error', 'Не удалось очистить уведомления');
                        }
                    });
            });
        }

        notifBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            if (dropdownMenu) dropdownMenu.style.display = 'none';
            if (notifMenu.style.display === 'block') {
                closeNotificationMenu();
                return;
            }
            notifMenu.style.display = 'block';
            if (notifHydrated) {
                renderNotifications(notifAllItems);
                if (notifNeedsMarkOpened) {
                    markNotificationsOpened();
                }
            } else {
                if (notifList) notifList.innerHTML = '<div class="notif-loading">Загрузка...</div>';
            }
            loadNotifications('manual');
        });
        notifMenu.addEventListener('click', function (e) {
            var item = e.target.closest('.notif-item');
            if (item) {
                markItemReadInUi(item);
                markOneNotificationOpened(item.getAttribute('data-notif-id'), item.getAttribute('data-notif-scope'));
                closeNotificationMenu();
            }
            e.stopPropagation();
        });
        tryAcquirePollerLock();
        loadNotifications('manual');
        scheduleAutoNotificationsPoll();
        document.addEventListener('visibilitychange', function () {
            if (authSessionExpired) return;
            if (!document.hidden) {
                // Coming back to the tab is a good moment to retry after an
                // outage or a re-login elsewhere, so clear the backoff here
                // rather than leaving the user parked at the 5-minute ceiling.
                notifPollFailures = 0;
            }
            if (!document.hidden) {
                if (tryAcquirePollerLock()) {
                    refreshPollerLock();
                    loadNotifications('auto');
                }
            }
            scheduleAutoNotificationsPoll();
        });

        if (canUseStorage()) {
            window.addEventListener('storage', function (e) {
                if (!e) return;
                if (e.key === NOTIF_SOUND_KEY) {
                    syncNotifSoundSetting();
                    return;
                }
            });
            window.addEventListener('pagehide', function () {
                releasePollerLock();
            });
        }
    }

    if (notifFilters) {
        notifFilters.addEventListener('click', function (e) {
            var btn = e.target.closest('.notif-filter-btn');
            if (!btn) return;
            var filter = String(btn.getAttribute('data-filter') || 'all');
            notifCurrentFilter = filter;
            var buttons = notifFilters.querySelectorAll('.notif-filter-btn');
            for (var i = 0; i < buttons.length; i++) {
                buttons[i].classList.toggle('active', buttons[i] === btn);
            }
            renderNotifications(notifAllItems);
        });
    }

    // ── Mobile Tab Bar ──────────────────────────────────────────────
    (function setupMobileTabbar() {
        var tabNotif = document.getElementById('tab-notif');
        var tabMe = document.getElementById('tab-me');
        var meOverlay = document.getElementById('me-modal-overlay');
        var meModal = document.getElementById('me-modal');
        var meSettingsBtn = document.getElementById('me-modal-settings');
        var mobileNotifBadge = document.getElementById('mobile-notif-badge');
        var notifOverlay = document.getElementById('notif-modal-overlay');

        // Check if we are in mobile view based on getComputedStyle of the mobile tabbar
        var isMobileView = false;
        var mobileTabbarEl = document.getElementById('mobile-tabbar');
        if (mobileTabbarEl) {
            isMobileView = window.getComputedStyle(mobileTabbarEl).display !== 'none';
        }

        // On mobile, relocate the notification menu to the body to prevent it from being hidden inside the display:none main-header
        if (notifMenu && isMobileView) {
            document.body.appendChild(notifMenu);
        }

        // Prevent background page scrolling when the Me overlay is open
        if (meOverlay) {
            meOverlay.addEventListener('touchmove', function (e) {
                e.preventDefault();
            }, { passive: false });
        }

        // Prevent background page scrolling when the Notifications overlay is open, and add click listener
        if (notifOverlay) {
            notifOverlay.addEventListener('touchmove', function (e) {
                e.preventDefault();
            }, { passive: false });
            notifOverlay.addEventListener('click', function (e) {
                closeNotificationMenu();
            });
        }

        // Sync mobile notif badge with desktop badge count
        function syncMobileNotifBadge(n) {
            if (!mobileNotifBadge) return;
            var num = Number(n || 0);
            if (num > 0) {
                mobileNotifBadge.textContent = num > 99 ? '99+' : String(num);
                mobileNotifBadge.style.display = 'inline-flex';
                if (tabNotif) tabNotif.classList.add('has-unread');
            } else {
                mobileNotifBadge.style.display = 'none';
                if (tabNotif) tabNotif.classList.remove('has-unread');
            }
        }

        // Patch setUnreadBadge to also update mobile badge
        var _origSetBadge = setUnreadBadge;
        setUnreadBadge = function (n) {
            _origSetBadge(n);
            syncMobileNotifBadge(n);
        };

        // Me modal open/close.
        // closeMeModal is wired to a document-level click listener further down, so it
        // runs on every click on the page whether or not this overlay was ever shown.
        // The ownership flag keeps it from releasing a lock some other modal holds.
        var meScrollLocked = false;

        function openMeModal() {
            if (!meOverlay) return;
            meOverlay.classList.add('show');
            if (!meScrollLocked) {
                meScrollLocked = true;
                if (window.lockScroll) window.lockScroll();
            }
        }

        function closeMeModal() {
            if (!meOverlay) return;
            meOverlay.classList.remove('show');
            if (meScrollLocked) {
                meScrollLocked = false;
                if (window.unlockScroll) window.unlockScroll();
            }
            if (meModal) {
                meModal.style.transform = '';
                meModal.style.transition = '';
            }
        }

        if (tabMe) {
            tabMe.addEventListener('click', function (e) {
                e.stopPropagation();
                openMeModal();
            });
        }

        if (meOverlay) {
            meOverlay.addEventListener('click', function (e) {
                if (e.target === meOverlay) closeMeModal();
            });
        }

        if (meSettingsBtn) {
            meSettingsBtn.addEventListener('click', function (e) {
                e.stopPropagation();
                closeMeModal();
                var settingsModal = document.getElementById('settings-modal');
                if (settingsModal) {
                    settingsModal.classList.add('show');
                    // Paired with closeSettings() in templates/head.html, which is the
                    // only thing that closes this modal. The bare `overflow: hidden`
                    // fallback that used to live here produced a half-locked <body>
                    // (no position:fixed, no saved offset) whenever it ran, so it is
                    // gone: window.lockScroll is defined at the top of THIS file and
                    // cannot be missing by the time a click handler runs.
                    window.lockScroll();
                }
            });
        }

        // Touch swipe-to-dismiss for meModal
        if (meModal) {
            var meStartY = 0;
            var meCurrentY = 0;
            var meIsDragging = false;

            meModal.addEventListener('touchstart', function (e) {
                meStartY = e.touches[0].clientY;
                meCurrentY = meStartY;
                meIsDragging = true;
                meModal.style.transition = 'none';
            }, { passive: true });

            meModal.addEventListener('touchmove', function (e) {
                if (!meIsDragging) return;
                meCurrentY = e.touches[0].clientY;
                var dy = meCurrentY - meStartY;
                if (dy > 0) {
                    meModal.style.transform = 'translateY(' + dy + 'px)';
                } else {
                    meModal.style.transform = 'translateY(0)';
                }
            }, { passive: true });

            meModal.addEventListener('touchend', function (e) {
                if (!meIsDragging) return;
                meIsDragging = false;
                meModal.style.transition = '';
                var dy = meCurrentY - meStartY;
                if (dy > 100) {
                    closeMeModal();
                } else {
                    meModal.style.transform = '';
                }
            });

            meModal.addEventListener('touchcancel', function (e) {
                meIsDragging = false;
                meModal.style.transition = '';
                meModal.style.transform = '';
            });
        }

        // Уведомления tab — open notif menu on mobile
        if (tabNotif && notifMenu) {
            tabNotif.addEventListener('click', function (e) {
                e.stopPropagation();
                var isMobile = false;
                var tabbar = document.getElementById('mobile-tabbar');
                if (tabbar) {
                    isMobile = window.getComputedStyle(tabbar).display !== 'none';
                }
                if (isMobile) {
                    if (notifMenu.classList.contains('show')) {
                        closeNotificationMenu();
                        return;
                    }
                    notifMenu.classList.add('show');
                    if (notifOverlay) notifOverlay.classList.add('show');
                    lockScrollForNotif();
                    if (notifHydrated) {
                        renderNotifications(notifAllItems);
                        if (notifNeedsMarkOpened) {
                            markNotificationsOpened();
                        }
                    } else {
                        if (notifList) notifList.innerHTML = '<div class="notif-loading">Загрузка...</div>';
                    }
                    loadNotifications('manual');
                } else {
                    if (notifMenu.style.display === 'block') {
                        closeNotificationMenu();
                        return;
                    }
                    // Desktop positioning:
                    notifMenu.style.position = 'absolute';
                    notifMenu.style.bottom = '';
                    notifMenu.style.right = '0';
                    notifMenu.style.top = '3.625rem';
                    notifMenu.style.left = 'auto';
                    notifMenu.style.maxWidth = '';
                    notifMenu.style.minWidth = '20rem';
                    notifMenu.style.display = 'block';
                    if (notifHydrated) {
                        renderNotifications(notifAllItems);
                        if (notifNeedsMarkOpened) {
                            markNotificationsOpened();
                        }
                    } else {
                        if (notifList) notifList.innerHTML = '<div class="notif-loading">Загрузка...</div>';
                    }
                    loadNotifications('manual');
                }
            });
        }

        // Touch swipe-to-dismiss for notifMenu
        if (notifMenu) {
            var notifStartY = 0;
            var notifCurrentY = 0;
            var notifIsDragging = false;
            var notifDragStartScrollTop = 0;

            notifMenu.addEventListener('touchstart', function (e) {
                notifStartY = e.touches[0].clientY;
                notifCurrentY = notifStartY;
                notifDragStartScrollTop = notifList ? notifList.scrollTop : 0;
                notifIsDragging = true;
                notifMenu.style.transition = 'none';
            }, { passive: true });

            notifMenu.addEventListener('touchmove', function (e) {
                if (!notifIsDragging) return;
                notifCurrentY = e.touches[0].clientY;
                var dy = notifCurrentY - notifStartY;

                var target = e.target;
                var isHeaderOrHandle = target.closest('.notif-menu-header') || target.closest('.me-modal-handle');

                if (dy > 0 && (isHeaderOrHandle || notifDragStartScrollTop <= 0)) {
                    notifMenu.style.transform = 'translateY(' + dy + 'px)';
                    if (e.cancelable) e.preventDefault();
                } else {
                    notifMenu.style.transform = '';
                }
            }, { passive: false });

            notifMenu.addEventListener('touchend', function (e) {
                if (!notifIsDragging) return;
                notifIsDragging = false;
                notifMenu.style.transition = '';
                var dy = notifCurrentY - notifStartY;

                var target = e.target;
                var isHeaderOrHandle = target.closest('.notif-menu-header') || target.closest('.me-modal-handle');

                if (dy > 100 && (isHeaderOrHandle || notifDragStartScrollTop <= 0)) {
                    closeNotificationMenu();
                } else {
                    notifMenu.style.transform = '';
                }
            });

            notifMenu.addEventListener('touchcancel', function (e) {
                notifIsDragging = false;
                notifMenu.style.transition = '';
                notifMenu.style.transform = '';
            });
        }

        document.addEventListener('click', function () {
            closeMeModal();
        });

        if (meModal) {
            meModal.addEventListener('click', function (e) { e.stopPropagation(); });
        }

        // Initial sync of the mobile notification badge count
        if (notifBadge) {
            var initialUnread = parseInt(notifBadge.textContent) || 0;
            syncMobileNotifBadge(initialUnread);
        }
    })();


    (function setupScrollUi() {
        var body = document.body;
        if (!body) return;

        var scrollBtn = document.getElementById('scroll-top-btn');
        if (!scrollBtn) {
            scrollBtn = document.createElement('button');
            scrollBtn.type = 'button';
            scrollBtn.id = 'scroll-top-btn';
            scrollBtn.className = 'scroll-top-btn';
            scrollBtn.setAttribute('aria-label', 'Наверх');
            scrollBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5.293 5.646 11.646 7.06 13.06 11 9.12V20h2V9.12l3.94 3.94 1.414-1.414z"/></svg>';
            body.appendChild(scrollBtn);
        }

        var lastY = Math.max(window.pageYOffset || 0, 0);
        var downAccum = 0;
        var upAccum = 0;
        var ticking = false;
        var BTN_SHOW_Y = 520;
        var HEADER_TOP_Y = 6;
        var HEADER_HIDE_START_Y = 120;
        var HEADER_HIDE_DELTA = 64;
        var HEADER_SHOW_DELTA = 36;
        var NOISE_DELTA = 2;

        function setHeaderVisible(visible) {
            body.classList.toggle('header-scroll-hidden', !visible);
        }

        function setTopButtonVisible(visible) {
            scrollBtn.classList.toggle('is-visible', !!visible);
        }

        function updateFromScroll() {
            var y = Math.max(window.pageYOffset || 0, 0);
            var delta = y - lastY;

            if (y <= HEADER_TOP_Y) {
                setHeaderVisible(true);
                setTopButtonVisible(false);
                downAccum = 0;
                upAccum = 0;
                lastY = y;
                return;
            }

            setTopButtonVisible(y >= BTN_SHOW_Y);

            if (Math.abs(delta) <= NOISE_DELTA) {
                lastY = y;
                return;
            }

            if (delta > 0) {
                downAccum += delta;
                upAccum = 0;
                if (y > HEADER_HIDE_START_Y && downAccum >= HEADER_HIDE_DELTA) {
                    setHeaderVisible(false);
                    downAccum = 0;
                }
            } else {
                upAccum += -delta;
                downAccum = 0;
                if (upAccum >= HEADER_SHOW_DELTA) {
                    setHeaderVisible(true);
                    upAccum = 0;
                }
            }

            lastY = y;
        }

        function onScroll() {
            if (ticking) return;
            ticking = true;
            window.requestAnimationFrame(function () {
                ticking = false;
                updateFromScroll();
            });
        }

        scrollBtn.addEventListener('click', function () {
            setHeaderVisible(true);
            try {
                window.scrollTo({ top: 0, behavior: 'smooth' });
            } catch (e) {
                window.scrollTo(0, 0);
            }
        });

        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onScroll, { passive: true });
        updateFromScroll();
    })();
});



document.addEventListener('DOMContentLoaded', function () {
    (function () {
        var inputs = Array.prototype.slice.call(document.querySelectorAll('.search-input'));
        if (!inputs.length) return;
        var overlayId = 'search-overlay';
        var listId = 'search-results-list';
        var wrapId = 'search-wrap';
        var debounceTimer = null;
        var currentAnchor = null;

        function ensureOverlay() {
            var ov = document.getElementById(overlayId);
            if (ov) return ov;
            ov = document.createElement('div');
            ov.id = overlayId;
            ov.style.cssText = 'position:fixed;left:0;right:0;top:0;bottom:0;z-index:9998;background:rgba(0,0,0,0.0);display:none;';
            var wrap = document.createElement('div');
            wrap.id = wrapId;
            wrap.style.cssText = 'position:absolute;background:#3a3a3a;border-radius:10px;overflow:hidden;';
            var list = document.createElement('div');
            list.id = listId;
            list.style.cssText = 'max-height:60vh;overflow:auto;padding:6px 0;';
            wrap.appendChild(list);
            ov.appendChild(wrap);
            document.body.appendChild(ov);
            ov.addEventListener('click', function (e) { if (e.target === ov) hide(); });
            return ov;
        }

        function positionToInput(anchor) {
            var wrap = document.getElementById(wrapId);
            if (!wrap || !anchor) return;
            var r = anchor.getBoundingClientRect();
            var left = Math.round(r.left);
            var top = Math.round(r.bottom + 6);
            var width = Math.round(r.width);
            wrap.style.left = left + 'px';
            wrap.style.top = top + 'px';
            wrap.style.width = width + 'px';
        }

        function hide() {
            var ov = document.getElementById(overlayId);
            if (ov) ov.style.display = 'none';
        }
        function show() {
            var ov = ensureOverlay();
            ov.style.display = 'block';
            positionToInput(currentAnchor);
        }

        function escapeHtml(str) {
            if (typeof EscapeUtils !== 'undefined' && EscapeUtils.escapeHtml) {
                return EscapeUtils.escapeHtml(str);
            }
            return (str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        }

        function renderFileItem(f) {
            var title = escapeHtml(f.title || f.filename || '');
            var thumb = '';
            if (f.type === 'image') {
                thumb = '<img src="' + escapeHtml(f.thumb_url || '/static/image/feed-file-icon.svg') + '" alt="" style="width:24px;height:24px;border-radius:4px;object-fit:cover;">';
            } else if (f.type === 'video') {
                thumb = '<img src="/static/image/current-video-icon.svg" alt="" style="width:24px;height:24px;border-radius:4px;object-fit:cover;">';
            } else if (f.type === 'audio') {
                thumb = '<img src="/static/image/feed-audio-icon.svg" alt="" style="width:20px;height:20px;opacity:.9;">';
            }
            return '<a href="/' + escapeHtml(f.short_code) + '" style="display:flex;align-items:center;gap:10px;padding:10px 14px;color:#e6e6e6;text-decoration:none;">' +
                thumb +
                '<div style="flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + title + '</div>' +
                '</a>';
        }

        function safeVideoHref(v) {
            var id = v && v.youtube_id;
            if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) {
                return 'https://www.youtube.com/watch?v=' + id;
            }
            var raw = (v && v.url) || '';
            if (/^https?:\/\//i.test(raw)) return raw;
            return '#';
        }

        function renderVideoItem(v) {
            var title = escapeHtml(v.title || '');
            var channel = escapeHtml(v.channel_title || '');
            var thumb = escapeHtml(v.thumbnail_url || '');
            return '<a href="' + escapeHtml(safeVideoHref(v)) + '" target="_blank" rel="noopener" style="display:flex;align-items:center;gap:12px;padding:10px 14px;color:#e6e6e6;text-decoration:none;">' +
                '<img src="' + thumb + '" alt="" style="width:64px;height:36px;border-radius:4px;object-fit:cover;flex-shrink:0;">' +
                '<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;">' +
                '<div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + title + '</div>' +
                '<div style="font-size:12px;color:#888;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + channel + '</div>' +
                '</div>' +
                '</a>';
        }

        function renderUserItem(u) {
            var login = escapeHtml(u.login || '');
            var displayName = escapeHtml(u.display_name || u.login || '');
            var avatar = escapeHtml(u.avatar || '/static/image/favicon.svg');
            return '<a href="/@' + login + '" style="display:flex;align-items:center;gap:10px;padding:10px 14px;color:#e6e6e6;text-decoration:none;">' +
                '<img src="' + avatar + '" alt="" style="width:32px;height:32px;border-radius:8px;object-fit:cover;flex-shrink:0;">' +
                '<div style="font-weight:600;">' + displayName + '</div>' +
                '</a>';
        }

        function render(data) {
            var list = document.getElementById(listId);
            if (!list) return;

            var hasFiles = data && data.files && data.files.length > 0;
            var hasVideos = data && data.videos && data.videos.length > 0;
            var hasUsers = data && data.users && data.users.length > 0;

            if (!hasFiles && !hasVideos && !hasUsers) {
                list.innerHTML = '<div style="padding:12px 16px;color:#cfcfcf;">Ничего не найдено</div>';
                return;
            }

            var html = '';
            if (hasFiles) {
                html += '<div style="padding:8px 14px 6px;font-size:12px;font-weight:700;color:#888;text-transform:uppercase;letter-spacing:0.5px;">Файлы</div>';
                html += data.files.map(renderFileItem).join('');
            }
            if (hasVideos) {
                html += '<div style="padding:8px 14px 6px;font-size:12px;font-weight:700;color:#888;text-transform:uppercase;letter-spacing:0.5px;' + (hasFiles ? 'border-top:1px solid #4a4a4a;' : '') + '">Предложка</div>';
                html += data.videos.map(renderVideoItem).join('');
            }
            if (hasUsers) {
                html += '<div style="padding:8px 14px 6px;font-size:12px;font-weight:700;color:#888;text-transform:uppercase;letter-spacing:0.5px;' + (hasFiles || hasVideos ? 'border-top:1px solid #4a4a4a;' : '') + '">Пользователи</div>';
                html += data.users.map(renderUserItem).join('');
            }

            list.innerHTML = html;
            positionToInput(currentAnchor);
        }

        function searchNow(q) {
            if (!q || q.length < 2) { hide(); return; }
            show();
            fetch('/api/search/all?q=' + encodeURIComponent(q) + '&limit=5').then(function (r) { 
                if (!r.ok) throw new Error('REQUEST_FAILED');
                return r.json(); 
            }).then(render).catch(function () { hide(); });
        }

        function bindInput(el) {
            el.addEventListener('input', function () {
                currentAnchor = el;
                var q = el.value.trim();
                clearTimeout(debounceTimer);
                debounceTimer = setTimeout(function () { searchNow(q); }, 200);
            });
            el.addEventListener('focus', function () {
                currentAnchor = el;
                positionToInput(el);
                var q = el.value.trim();
                if (q.length >= 2) searchNow(q); else hide();
            });
        }
        inputs.forEach(bindInput);
        window.addEventListener('resize', function () { positionToInput(currentAnchor); });
        window.addEventListener('scroll', function () { positionToInput(currentAnchor); }, { passive: true });
        document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hide(); });
    })();

    // ── Mobile Header Fullscreen Toggle ──
    (function setupMobileFullscreen() {
        var fsBtn = document.getElementById('mobile-fullscreen-btn');
        if (!fsBtn) return;

        var wasFullscreen = false;

        function updateIcon() {
            var isFullscreen = !!(document.fullscreenElement || 
                                 document.webkitFullscreenElement || 
                                 document.mozFullScreenElement || 
                                 document.msFullscreenElement);
            if (isFullscreen) {
                fsBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14h6v6m14-6h-6v6M4 10h6V4m14 6h-6V4"/></svg>';
                try { localStorage.setItem('fullscreen_preferred', '1'); } catch(e) {}
                wasFullscreen = true;
            } else {
                fsBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>';
                if (wasFullscreen) {
                    try { localStorage.removeItem('fullscreen_preferred'); } catch(e) {}
                    wasFullscreen = false;
                }
            }
        }

        fsBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            var doc = document.documentElement;
            var isFullscreen = !!(document.fullscreenElement || 
                                 document.webkitFullscreenElement || 
                                 document.mozFullScreenElement || 
                                 document.msFullscreenElement);
            if (!isFullscreen) {
                var req = doc.requestFullscreen || 
                          doc.webkitRequestFullscreen || 
                          doc.mozRequestFullScreen || 
                          doc.msRequestFullscreen;
                if (req) {
                    req.call(doc).catch(function(err) {
                        console.warn("Fullscreen error:", err);
                    });
                }
            } else {
                var exit = document.exitFullscreen || 
                           document.webkitExitFullscreen || 
                           document.mozCancelFullScreen || 
                           document.msExitFullscreen;
                if (exit) {
                    exit.call(document);
                    try { localStorage.removeItem('fullscreen_preferred'); } catch(e) {}
                }
            }
        });

        document.addEventListener('fullscreenchange', updateIcon);
        document.addEventListener('webkitfullscreenchange', updateIcon);
        document.addEventListener('mozfullscreenchange', updateIcon);
        document.addEventListener('MSFullscreenChange', updateIcon);

        // Auto-restore fullscreen on first click if preferred (only in top-level window)
        try {
            var isTopWindow = window.self === window.top;
            var isFSEnabled = document.fullscreenEnabled || 
                              document.webkitFullscreenEnabled || 
                              document.mozFullScreenEnabled || 
                              document.msFullscreenEnabled;
            if (isTopWindow && isFSEnabled && localStorage.getItem('fullscreen_preferred') === '1') {
                var autoFSTriggered = false;
                var autoFS = function(e) {
                    if (autoFSTriggered) return;
                    // Ignore interactive elements to prevent navigation interrupts
                    if (e && e.target && e.target.closest('a, button, input, select, textarea')) {
                        return;
                    }
                    if (localStorage.getItem('fullscreen_preferred') === '1') {
                        var doc = document.documentElement;
                        var req = doc.requestFullscreen || 
                                  doc.webkitRequestFullscreen || 
                                  doc.mozRequestFullScreen || 
                                  doc.msRequestFullscreen;
                        if (req && !document.fullscreenElement && !document.webkitFullscreenElement) {
                            autoFSTriggered = true;
                            req.call(doc).catch(function(err) {
                                console.warn("Auto-fullscreen restore error:", err);
                            });
                        }
                    }
                    document.removeEventListener('click', autoFS, true);
                };
                document.addEventListener('click', autoFS, true);
            }
        } catch(e) {}
    })();
});
