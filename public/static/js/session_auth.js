(function () {
    'use strict';

    if (window.AuthSession && window.AuthSession.__ready) return;

    var rawFetch = typeof window.fetch === 'function'
        ? window.fetch.bind(window)
        : null;
    var SESSION_ENDED_EVENT_KEY = 'eblo:session-ended-event';
    var SESSION_NOTICE_KEY = 'eblo:session-ended-notice';
    var SESSION_ENDED_MESSAGE = 'Сессия завершена. Войдите снова.';
    var SESSION_CHECK_TIMEOUT_MS = 12000;
    var sessionCheckPromise = null;
    var sessionExpired = false;
    var redirectStarted = false;
    var tabId = 'auth-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);

    function requestUrl(resource) {
        try {
            var value = resource;
            if (resource && typeof resource === 'object' && typeof resource.url === 'string') {
                value = resource.url;
            }
            if (value === null || typeof value === 'undefined') return null;
            return new URL(String(value), window.location.href);
        } catch (e) {
            return null;
        }
    }

    function isSameOrigin(resource) {
        var url = requestUrl(resource);
        return !!(url && url.origin === window.location.origin);
    }

    function requestMethod(resource, init) {
        var method = init && init.method;
        if (!method && resource && typeof resource === 'object') method = resource.method;
        return String(method || 'GET').toUpperCase();
    }

    function prepareFetchInit(resource, init) {
        var nextInit = {};
        var key;
        if (init) {
            for (key in init) {
                if (Object.prototype.hasOwnProperty.call(init, key)) nextInit[key] = init[key];
            }
        }

        if (!isSameOrigin(resource)) return nextInit;

        if (typeof nextInit.credentials === 'undefined') {
            nextInit.credentials = resource
                && typeof resource === 'object'
                && typeof resource.credentials === 'string'
                ? resource.credentials
                : 'same-origin';
        }

        var method = requestMethod(resource, nextInit);
        if (method !== 'POST' && method !== 'PUT' && method !== 'PATCH' && method !== 'DELETE') {
            return nextInit;
        }

        var sourceHeaders = typeof nextInit.headers !== 'undefined'
            ? nextInit.headers
            : (resource && typeof resource === 'object' ? resource.headers : undefined);
        try {
            var headers = new Headers(sourceHeaders || undefined);
            if (!headers.has('X-CSRF-Token')) {
                headers.set('X-CSRF-Token', window.__CSRF_TOKEN || '');
            }
            nextInit.headers = headers;
        } catch (e) {
            var plainHeaders = {};
            if (sourceHeaders && typeof sourceHeaders === 'object') {
                for (key in sourceHeaders) {
                    if (Object.prototype.hasOwnProperty.call(sourceHeaders, key)) {
                        plainHeaders[key] = sourceHeaders[key];
                    }
                }
            }
            if (!plainHeaders['X-CSRF-Token'] && !plainHeaders['x-csrf-token']) {
                plainHeaders['X-CSRF-Token'] = window.__CSRF_TOKEN || '';
            }
            nextInit.headers = plainHeaders;
        }
        return nextInit;
    }

    function authActionFromResponse(response) {
        try {
            return String(response.headers.get('X-Auth-Action') || '').trim().toLowerCase();
        } catch (e) {
            return '';
        }
    }

    function authReasonFromResponse(response) {
        try {
            return String(response.headers.get('X-Auth-Reason') || '').trim().toLowerCase();
        } catch (e) {
            return '';
        }
    }

    function queueNotice(message) {
        if (window.Notify && typeof window.Notify.show === 'function') {
            window.Notify.show('warn', message, { timeout: 5000 });
            return;
        }
        if (!window.__notify_queue) window.__notify_queue = [];
        window.__notify_queue.push(['warn', message, { timeout: 5000 }]);
    }

    function consumeSessionNotice() {
        var message = '';
        try {
            message = sessionStorage.getItem(SESSION_NOTICE_KEY) || '';
            if (message) sessionStorage.removeItem(SESSION_NOTICE_KEY);
        } catch (e) { }
        if (message) queueNotice(message);
    }

    function clearViewerState() {
        window.IS_AUTHENTICATED = false;
        window.CURRENT_USER_LOGIN = null;
        window.IS_ADMIN = false;
        window.USER_PERMISSIONS = [];
        window.__CSRF_TOKEN = '';

        try {
            if (document.body) {
                document.body.setAttribute('data-logged-in', 'false');
                document.body.removeAttribute('data-current-user');
                document.body.setAttribute('data-csrf-token', '');
            }
        } catch (e) { }

        try {
            if (window._previewHtmlCache && typeof window._previewHtmlCache.clear === 'function') {
                window._previewHtmlCache.clear();
            }
        } catch (e) { }

        try {
            sessionStorage.removeItem('feed_state');
            sessionStorage.removeItem('feed_html');
            sessionStorage.removeItem('feed_scroll');
            sessionStorage.removeItem('feed_saved_at');
        } catch (e) { }
    }

    function dispatchExpiredEvent(reason, source) {
        var detail = { reason: reason || 'session_ended', source: source || 'response' };
        try {
            window.dispatchEvent(new CustomEvent('auth:expired', { detail: detail }));
        } catch (e) {
            try {
                var event = document.createEvent('CustomEvent');
                event.initCustomEvent('auth:expired', false, false, detail);
                window.dispatchEvent(event);
            } catch (ignored) { }
        }

        try {
            var frames = document.querySelectorAll('iframe');
            for (var i = 0; i < frames.length; i++) {
                if (frames[i].contentWindow) {
                    frames[i].contentWindow.postMessage({ type: 'eblo:auth-expired', detail: detail }, window.location.origin);
                }
            }
        } catch (e) { }
    }

    function rememberNotice() {
        try {
            sessionStorage.setItem(SESSION_NOTICE_KEY, SESSION_ENDED_MESSAGE);
        } catch (e) { }
    }

    function broadcastSessionEnded(reason) {
        try {
            localStorage.setItem(SESSION_ENDED_EVENT_KEY, JSON.stringify({
                tab: tabId,
                at: Date.now(),
                reason: reason || 'session_ended'
            }));
        } catch (e) { }
    }

    function redirectToPublicPage() {
        if (redirectStarted) return;
        redirectStarted = true;
        window.location.replace('/');
    }

    function expireOnce(reason, source) {
        if (sessionExpired) return false;
        sessionExpired = true;
        sessionCheckPromise = null;
        clearViewerState();
        rememberNotice();
        dispatchExpiredEvent(reason, source);
        broadcastSessionEnded(reason);
        redirectToPublicPage();
        return true;
    }

    function verifySession(source) {
        if (sessionExpired) return Promise.resolve(false);
        if (!window.IS_AUTHENTICATED) return Promise.resolve(false);
        if (!rawFetch) return Promise.resolve(null);
        if (sessionCheckPromise) return sessionCheckPromise;

        var abortController = null;
        var abortTimer = null;
        var checkOptions = {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { 'Accept': 'application/json' }
        };
        if (typeof window.AbortController === 'function') {
            abortController = new window.AbortController();
            checkOptions.signal = abortController.signal;
            abortTimer = setTimeout(function () {
                try { abortController.abort(); } catch (e) { }
            }, SESSION_CHECK_TIMEOUT_MS);
        }

        sessionCheckPromise = rawFetch('/session-status', checkOptions).then(function (response) {
            var action = authActionFromResponse(response);
            if (action === 'reauthenticate') {
                expireOnce(authReasonFromResponse(response) || 'session_ended', source || 'status_header');
                return false;
            }
            if (!response.ok) return null;
            return response.json().then(function (data) {
                if (data && data.authenticated === false) {
                    expireOnce('session_ended', source || 'status');
                    return false;
                }
                if (data && data.authenticated === true) return true;
                return null;
            }, function () {
                return null;
            });
        }).catch(function () {
            return null;
        });

        var currentCheck = sessionCheckPromise;
        currentCheck.then(function () {
            if (abortTimer) clearTimeout(abortTimer);
            if (sessionCheckPromise === currentCheck) sessionCheckPromise = null;
        }, function () {
            if (abortTimer) clearTimeout(abortTimer);
            if (sessionCheckPromise === currentCheck) sessionCheckPromise = null;
        });
        return currentCheck;
    }

    function observeFetchResponse(response, resource) {
        if (!response || !isSameOrigin(resource) || sessionExpired || !window.IS_AUTHENTICATED) {
            return Promise.resolve(response);
        }

        if (authActionFromResponse(response) === 'reauthenticate') {
            expireOnce(authReasonFromResponse(response) || 'session_ended', 'fetch_header');
            return Promise.resolve(response);
        }

        if (response.status === 401) {
            return verifySession('fetch_401').then(function () { return response; });
        }
        return Promise.resolve(response);
    }

    function installFetchWrapper() {
        if (!rawFetch) return;
        window.fetch = function (resource, init) {
            var prepared = prepareFetchInit(resource, init);
            return rawFetch(resource, prepared).then(function (response) {
                return observeFetchResponse(response, resource);
            });
        };
    }

    function installXhrObserver() {
        if (typeof window.XMLHttpRequest !== 'function') return;
        var proto = window.XMLHttpRequest.prototype;
        if (!proto || proto.__ebloAuthObserved) return;

        var originalOpen = proto.open;
        var originalSend = proto.send;

        proto.open = function (method, url) {
            this.__ebloAuthRequest = {
                method: String(method || 'GET').toUpperCase(),
                sameOrigin: isSameOrigin(url)
            };
            return originalOpen.apply(this, arguments);
        };

        proto.send = function () {
            var xhr = this;
            if (!xhr.__ebloAuthLoadendBound && typeof xhr.addEventListener === 'function') {
                xhr.__ebloAuthLoadendBound = true;
                xhr.addEventListener('loadend', function () {
                    var request = xhr.__ebloAuthRequest;
                    if (!request || !request.sameOrigin || sessionExpired || !window.IS_AUTHENTICATED) return;
                    var action = '';
                    var reason = '';
                    try {
                        action = String(xhr.getResponseHeader('X-Auth-Action') || '').trim().toLowerCase();
                        reason = String(xhr.getResponseHeader('X-Auth-Reason') || '').trim().toLowerCase();
                    } catch (e) { }
                    if (action === 'reauthenticate') {
                        expireOnce(reason || 'session_ended', 'xhr_header');
                    } else if (xhr.status === 401) {
                        window.AuthSession.verify('xhr_401');
                    }
                });
            }
            return originalSend.apply(this, arguments);
        };

        proto.__ebloAuthObserved = true;
    }

    window.AuthSession = {
        __ready: true,
        verify: verifySession,
        expire: expireOnce,
        isExpired: function () { return sessionExpired; },
        isSameOrigin: isSameOrigin
    };

    installFetchWrapper();
    installXhrObserver();

    window.addEventListener('storage', function (event) {
        if (!event || event.key !== SESSION_ENDED_EVENT_KEY || !event.newValue) return;
        if (sessionExpired || !window.IS_AUTHENTICATED) return;
        verifySession('storage');
    });

    consumeSessionNotice();
})();
