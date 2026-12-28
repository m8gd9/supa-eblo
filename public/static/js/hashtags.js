(function () {
    'use strict';

    // ------------------------------------------------------------------
    // Canonical hashtag grammar - SINGLE SOURCE OF TRUTH.
    // Mirrored verbatim by app/utils/hashtags.py; a pytest asserts parity.
    // Full Cyrillic block (U+0400..U+04FF) so Ukrainian / Belarusian /
    // Serbian letters (U+0456, U+0457, U+0454, U+0491, U+045E, U+0452,
    // U+0459, ...) are valid tag characters too, not just Russian ones.
    //
    // Canonical pattern - must stay in lockstep with HASHTAG_PATTERN in
    // app/utils/hashtags.py (tests/test_hashtags.py is the drift guard):
    //   (^|[^a-zA-Z0-9_\u0400-\u04ff#&])#([a-zA-Z0-9_\u0400-\u04ff]{1,30})(?![a-zA-Z0-9_\u0400-\u04ff])
    // Python uses a non-capturing (?:^|...) left group; JS captures it because
    // the leading character has to be re-emitted into the output.
    // ------------------------------------------------------------------
    // The \u escapes are resolved by the JS string literal, so HASHTAG_CHARS
    // holds the same real characters as the Python constant ("a-zA-Z0-9_...").
    var HASHTAG_CHARS = 'a-zA-Z0-9_\u0400-\u04ff';
    var HASHTAG_MAX_LEN = 30;

    // Left boundary: start-of-string OR a character that is neither a tag
    // character nor '#' nor '&'. Captured (group 1) instead of a lookbehind
    // because Safari < 16.4 has no lookbehind support.
    //   - excluding tag chars   -> "foo#bar", "page#section" are not tags
    //   - excluding '#'         -> "b#####d" (censor mask) is not a tag
    //   - excluding '&'         -> "&#39;" (HTML entity) is not a tag
    // Right boundary: negative lookahead, so a run longer than
    // HASHTAG_MAX_LEN matches NOTHING instead of being truncated.
    function makeRegex() {
        return new RegExp(
            '(^|[^' + HASHTAG_CHARS + '#&])#([' + HASHTAG_CHARS + ']{1,' + HASHTAG_MAX_LEN + '})(?![' + HASHTAG_CHARS + '])',
            'g'
        );
    }

    // Fresh, non-global regex for single-character membership tests.
    function makeCharRegex() {
        return new RegExp('[' + HASHTAG_CHARS + ']');
    }

    // ------------------------------------------------------------------
    // Autocomplete tunables
    // ------------------------------------------------------------------
    var AC_CACHE_TTL = 60000;
    var AC_CACHE_MAX_KEYS = 50;
    var AC_DEBOUNCE_MS = 150;
    var AC_BLUR_CLOSE_MS = 150;
    var AC_MAX_ITEMS = 5;
    var AC_MIN_WIDTH = 160;
    var AC_MAX_WIDTH = 320;
    var AC_GAP = 2;
    var AC_EDGE_GAP = 4;
    var AC_Z_INDEX = 9999;
    var AC_ITEM_ACTIVE_CLASS = 'hashtag-ac-item--active';
    var AC_BOUND_FLAG = 'data-hashtag-ac';

    // query string -> { ts: Number, tags: Array }
    var _tagCache = {};
    var _acIdSeq = 0;

    // ------------------------------------------------------------------
    // Shared helpers
    // ------------------------------------------------------------------
    function escapeHtml(s) {
        return String(s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // Canonical (lowercased, url-encoded) form used for href + data-hashtag.
    function canonicalTag(tag) {
        return encodeURIComponent(String(tag).toLowerCase());
    }

    function tagHref(tag) {
        return '/feed?tag=' + canonicalTag(tag);
    }

    // ------------------------------------------------------------------
    // String rendering
    //
    // Root cause of the historical "#39" bug: the old implementation escaped
    // HTML FIRST and then ran the tag regex over the escaped output, so every
    // apostrophe ("&#39;") produced a bogus clickable "#39". We now scan the
    // RAW text and escape only the plain segments and the tag text itself.
    // The regex NEVER sees already-escaped HTML.
    // ------------------------------------------------------------------
    function renderHashtagsFromRaw(raw) {
        if (!raw) return '';
        var text = String(raw);
        var re = makeRegex();
        var out = '';
        var last = 0;
        var m;
        while ((m = re.exec(text)) !== null) {
            var lead = m[1] || '';
            var tag = m[2];
            var tagStart = m.index + lead.length;
            out += escapeHtml(text.slice(last, tagStart));
            out += '<a class="hashtag hashtag-link" href="' + escapeHtml(tagHref(tag)) +
                '" data-hashtag="' + escapeHtml(canonicalTag(tag)) + '">#' + escapeHtml(tag) + '</a>';
            last = m.index + m[0].length;
        }
        out += escapeHtml(text.slice(last));
        return out;
    }

    // ------------------------------------------------------------------
    // DOM rendering (TreeWalker path) - XSS-safe by construction:
    // every value goes through textContent / setAttribute, never innerHTML.
    // ------------------------------------------------------------------
    function buildTagAnchor(tag) {
        var a = document.createElement('a');
        a.className = 'hashtag hashtag-link';
        a.setAttribute('href', tagHref(tag));
        a.setAttribute('data-hashtag', canonicalTag(tag));
        a.textContent = '#' + tag;
        return a;
    }

    function isTagContainer(node) {
        if (!node || node.nodeType !== 1) return false;
        if (node.nodeName === 'A') return true;
        return !!(node.classList && node.classList.contains('hashtag'));
    }

    function renderInElement(el) {
        if (!el || el.getAttribute('contenteditable') === 'true') return;
        // Never re-wrap an element that is already a tag anchor.
        if (isTagContainer(el)) return;

        var nodes = [];
        var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
            acceptNode: function (n) {
                var p = n.parentNode;
                while (p && p !== el) {
                    if (isTagContainer(p)) return NodeFilter.FILTER_REJECT;
                    p = p.parentNode;
                }
                return (n.nodeValue && n.nodeValue.indexOf('#') !== -1) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
            }
        });
        while (walker.nextNode()) nodes.push(walker.currentNode);

        for (var i = 0; i < nodes.length; i++) {
            var tn = nodes[i];
            var text = tn.nodeValue;
            var re = makeRegex();
            var m, last = 0, hit = false;
            var frag = document.createDocumentFragment();
            while ((m = re.exec(text)) !== null) {
                hit = true;
                var lead = m[1] || '';
                var tagStart = m.index + lead.length;
                if (tagStart > last) frag.appendChild(document.createTextNode(text.slice(last, tagStart)));
                frag.appendChild(buildTagAnchor(m[2]));
                last = m.index + m[0].length;
            }
            if (hit) {
                if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
                if (tn.parentNode) tn.parentNode.replaceChild(frag, tn);
            }
        }
    }

    // ------------------------------------------------------------------
    // Autocomplete
    // ------------------------------------------------------------------
    function fetchTags(query, cb) {
        var key = query || '';
        var now = Date.now();
        var hit = _tagCache[key];
        if (hit && now - hit.ts < AC_CACHE_TTL) { cb(hit.tags); return; }

        var url = key ? '/api/hashtags?q=' + encodeURIComponent(key) : '/api/hashtags';
        fetch(url, { credentials: 'same-origin' })
            .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .then(function (d) {
                var tags = (d && d.tags) || [];
                var keys = Object.keys(_tagCache);
                if (keys.length >= AC_CACHE_MAX_KEYS) _tagCache = {};
                _tagCache[key] = { ts: Date.now(), tags: tags };
                cb(tags);
            })
            .catch(function () { cb([]); });
    }

    function initAutocomplete(inputEl) {
        if (!inputEl) return;
        // Idempotent: a second call on the same element must not double-bind.
        if (inputEl.getAttribute(AC_BOUND_FLAG) === '1') return;
        inputEl.setAttribute(AC_BOUND_FLAG, '1');

        var listboxId = 'hashtag-ac-' + (++_acIdSeq);
        var dropdown = null;
        var items = [];
        var activeIndex = -1;
        var hashIdx = -1;
        var debounceTimer = null;
        var blurTimer = null;
        var detachObserver = null;
        var reqSeq = 0;

        inputEl.setAttribute('role', 'combobox');
        inputEl.setAttribute('aria-autocomplete', 'list');
        inputEl.setAttribute('aria-expanded', 'false');

        // Uses the SAME left-boundary rule as makeRegex(), so autocomplete and
        // rendering agree exactly ("foo#bar" is not a tag in either place).
        function getHashPos(el) {
            var val = el.value || '';
            var pos = ('selectionStart' in el) ? el.selectionStart : val.length;
            var charRe = makeCharRegex();
            var i = pos - 1;
            while (i >= 0 && charRe.test(val.charAt(i))) i--;
            if (i < 0 || val.charAt(i) !== '#') return null;
            if (i > 0) {
                var prev = val.charAt(i - 1);
                if (charRe.test(prev) || prev === '#' || prev === '&') return null;
            }
            // The whole run (both sides of the caret) must respect max length.
            var end = pos;
            while (end < val.length && charRe.test(val.charAt(end))) end++;
            if (end - (i + 1) > HASHTAG_MAX_LEN) return null;
            return { idx: i, partial: val.slice(i + 1, pos) };
        }

        function viewportWidth() { return window.innerWidth || document.documentElement.clientWidth || 0; }
        function viewportHeight() { return window.innerHeight || document.documentElement.clientHeight || 0; }

        // Only positional styles inline; appearance lives in .hashtag-ac-dropdown CSS.
        function positionDropdown() {
            if (!dropdown) return;
            var rect = inputEl.getBoundingClientRect();
            var vw = viewportWidth();
            var vh = viewportHeight();
            var width = Math.max(AC_MIN_WIDTH, Math.min(rect.width, AC_MAX_WIDTH));
            if (width > vw - AC_EDGE_GAP * 2) width = Math.max(0, vw - AC_EDGE_GAP * 2);

            dropdown.style.position = 'fixed';
            dropdown.style.zIndex = String(AC_Z_INDEX);
            dropdown.style.width = width + 'px';

            var left = Math.min(rect.left, vw - width - AC_EDGE_GAP);
            dropdown.style.left = Math.max(AC_EDGE_GAP, left) + 'px';

            var h = dropdown.offsetHeight || 0;
            var roomBelow = vh - rect.bottom;
            var roomAbove = rect.top;
            if (roomBelow < h + AC_GAP && roomAbove > roomBelow) {
                dropdown.style.top = Math.max(AC_EDGE_GAP, rect.top - h - AC_GAP) + 'px';
            } else {
                dropdown.style.top = (rect.bottom + AC_GAP) + 'px';
            }
        }

        // The host field can be ripped out of the DOM while still focused -
        // comments.js clears commentsListEl.innerHTML and removes reply forms
        // outright. Browsers do not fire blur on a removed element, so without
        // this check the dropdown would stay painted and the window listeners
        // would keep firing against a detached node (all-zero rect).
        function isDetached() {
            if ('isConnected' in inputEl) return !inputEl.isConnected;
            return !(document.body && document.body.contains(inputEl));
        }

        function onReposition() {
            if (isDetached()) { closeDropdown(); return; }
            positionDropdown();
        }

        function bindReposition() {
            window.addEventListener('scroll', onReposition, true);
            window.addEventListener('resize', onReposition);
        }

        function unbindReposition() {
            window.removeEventListener('scroll', onReposition, true);
            window.removeEventListener('resize', onReposition);
        }

        // Detachment can happen with no scroll/resize/blur at all, so watch the
        // document for it directly. Only observes while a dropdown is open.
        function bindDetachWatch() {
            if (typeof MutationObserver !== 'function' || !document.body) return;
            detachObserver = new MutationObserver(function () {
                if (isDetached()) closeDropdown();
            });
            detachObserver.observe(document.body, { childList: true, subtree: true });
        }

        function unbindDetachWatch() {
            if (detachObserver) { detachObserver.disconnect(); detachObserver = null; }
        }

        function removeDropdown() {
            if (!dropdown) return;
            unbindReposition();
            unbindDetachWatch();
            if (dropdown.parentNode) dropdown.parentNode.removeChild(dropdown);
            dropdown = null;
            items = [];
            activeIndex = -1;
            hashIdx = -1;
            inputEl.setAttribute('aria-expanded', 'false');
            inputEl.removeAttribute('aria-controls');
            inputEl.removeAttribute('aria-activedescendant');
        }

        function cancelPending() {
            if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
            reqSeq++; // invalidate any in-flight response
        }

        function closeDropdown() {
            cancelPending();
            removeDropdown();
        }

        function setActive(idx) {
            if (!items.length) return;
            for (var i = 0; i < items.length; i++) {
                var on = (i === idx);
                if (on) items[i].el.classList.add(AC_ITEM_ACTIVE_CLASS);
                else items[i].el.classList.remove(AC_ITEM_ACTIVE_CLASS);
                items[i].el.setAttribute('aria-selected', on ? 'true' : 'false');
            }
            activeIndex = idx;
            if (idx >= 0) {
                inputEl.setAttribute('aria-activedescendant', items[idx].el.id);
                if (items[idx].el.scrollIntoView) {
                    try { items[idx].el.scrollIntoView({ block: 'nearest' }); } catch (x) {}
                }
            } else {
                inputEl.removeAttribute('aria-activedescendant');
            }
        }

        function insertTag(tag) {
            // hashIdx was captured when the dropdown opened, but the caret can
            // have moved since (arrows, Home/End, a click inside the field).
            // Splicing from a stale anchor to the live caret would delete the
            // text in between - real data loss. Re-derive the anchor from the
            // CURRENT caret and refuse to commit if it disagrees.
            var anchor = getHashPos(inputEl);
            if (hashIdx < 0 || !anchor || anchor.idx !== hashIdx) { closeDropdown(); return; }

            var v = inputEl.value;
            var cp = ('selectionStart' in inputEl) ? inputEl.selectionStart : v.length;
            // Consume any tag characters sitting to the right of the caret.
            var charRe = makeCharRegex();
            var end = cp;
            while (end < v.length && charRe.test(v.charAt(end))) end++;
            // Reuse a separator that is already there instead of appending a
            // second one ("#tag  rest"). Either way exactly one character sits
            // between the tag and the tail, so the caret offset is the same.
            var tail = v.slice(end);
            var sep = (tail.charAt(0) === ' ') ? '' : ' ';
            inputEl.value = v.slice(0, hashIdx) + '#' + tag + sep + tail;
            var np = hashIdx + tag.length + 2;
            try { inputEl.setSelectionRange(np, np); } catch (x) {}
            closeDropdown();
            inputEl.focus();
        }

        // Any caret move that leaves the tag the dropdown was opened for makes
        // the suggestion list meaningless - drop it instead of letting stale
        // state linger. Driven off keyup/click/mouseup/select rather than a
        // hardcoded key list, so it also covers drag-select and mouse clicks.
        function syncCaret() {
            if (!dropdown) return;
            var info = getHashPos(inputEl);
            if (!info || info.idx !== hashIdx) closeDropdown();
        }

        function showDropdown(tags, idx) {
            removeDropdown();
            var list = [];
            for (var j = 0; j < tags.length && list.length < AC_MAX_ITEMS; j++) {
                if (tags[j] && tags[j].tag) list.push(tags[j]);
            }
            if (!list.length) return;

            hashIdx = idx;
            dropdown = document.createElement('div');
            dropdown.className = 'hashtag-ac-dropdown';
            dropdown.id = listboxId;
            dropdown.setAttribute('role', 'listbox');

            for (var k = 0; k < list.length; k++) {
                (function (t, n) {
                    var item = document.createElement('div');
                    item.className = 'hashtag-ac-item';
                    item.id = listboxId + '-opt-' + n;
                    item.setAttribute('role', 'option');
                    item.setAttribute('aria-selected', 'false');

                    var st = document.createElement('span');
                    st.className = 'hashtag-ac-tag';
                    st.textContent = '#' + t.tag;

                    var sc = document.createElement('span');
                    sc.className = 'hashtag-ac-count';
                    sc.textContent = String(t.count);

                    item.appendChild(st);
                    item.appendChild(sc);
                    item.addEventListener('mousedown', function (e) {
                        e.preventDefault(); // keep focus in the input
                        insertTag(t.tag);
                    });
                    // Deliberately no hover->setActive: hovering must not arm
                    // Enter, or a resting mouse pointer would turn a newline
                    // into a committed suggestion. :hover is a CSS concern.

                    dropdown.appendChild(item);
                    items.push({ el: item, tag: t.tag });
                }(list[k], k));
            }

            document.body.appendChild(dropdown);
            inputEl.setAttribute('aria-expanded', 'true');
            inputEl.setAttribute('aria-controls', listboxId);
            positionDropdown();
            bindReposition();
            bindDetachWatch();
            // NO auto-highlight. Enter and Tab are the newline / focus-move keys
            // in the multi-line composers this is wired into (comments.js binds
            // only Ctrl/Cmd+Enter to submit), so nothing may be armed until the
            // user explicitly arrows into the list. This is also what makes the
            // server-side SUBSTRING ?q= search safe: typing "#ab" can surface
            // "cabbage", which must never be committed by an unrelated Enter.
            setActive(-1);
        }

        function requestTags() {
            debounceTimer = null;
            var info = getHashPos(inputEl);
            if (!info) { removeDropdown(); return; }
            var partial = info.partial;
            var mySeq = ++reqSeq;
            fetchTags(partial.toLowerCase(), function (tags) {
                if (mySeq !== reqSeq) return; // stale / out-of-order reply
                var info2 = getHashPos(inputEl);
                if (!info2 || info2.partial !== partial) { removeDropdown(); return; }
                showDropdown(tags, info2.idx);
            });
        }

        function clearBlurTimer() {
            if (blurTimer) { clearTimeout(blurTimer); blurTimer = null; }
        }

        function handleInput() {
            clearBlurTimer();
            if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
            if (!getHashPos(inputEl)) { closeDropdown(); return; }
            debounceTimer = setTimeout(requestTags, AC_DEBOUNCE_MS);
        }

        function handleKeydown(e) {
            if (e.key === 'Escape') { closeDropdown(); return; }
            if (!dropdown || !items.length) return;
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive(activeIndex < 0 ? 0 : (activeIndex + 1) % items.length);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive(activeIndex < 0 ? items.length - 1 : (activeIndex - 1 + items.length) % items.length);
            } else if (e.key === 'Enter' || e.key === 'Tab') {
                // Nothing armed -> fall through to the native newline / focus
                // move. Only an explicit Arrow selection commits a suggestion.
                if (activeIndex < 0) return;
                e.preventDefault();
                insertTag(items[activeIndex].tag);
            }
        }

        inputEl.addEventListener('input', handleInput);
        inputEl.addEventListener('keydown', handleKeydown);
        inputEl.addEventListener('keyup', syncCaret);
        inputEl.addEventListener('click', syncCaret);
        inputEl.addEventListener('mouseup', syncCaret);
        inputEl.addEventListener('select', syncCaret);
        inputEl.addEventListener('focus', clearBlurTimer);
        inputEl.addEventListener('blur', function () {
            // Store the handle: blurring and returning inside the grace window
            // must not let a stale timer close a freshly opened dropdown (and
            // bump reqSeq, silently discarding the in-flight request).
            clearBlurTimer();
            blurTimer = setTimeout(function () {
                blurTimer = null;
                closeDropdown();
            }, AC_BLUR_CLOSE_MS);
        });
    }

    // ------------------------------------------------------------------
    // Global click delegate. Kept for the iframe -> parent redirect branch,
    // but must never hijack a modified click: middle-click and ctrl/cmd+click
    // have to open a new tab like on any real link.
    // ------------------------------------------------------------------
    document.addEventListener('click', function (e) {
        if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        var el = e.target && e.target.closest ? e.target.closest('[data-hashtag]') : null;
        if (!el) return;
        var tag = el.getAttribute('data-hashtag');
        if (!tag) return;
        e.preventDefault();
        e.stopPropagation();
        try { tag = decodeURIComponent(tag); } catch (x) {}
        var redirectUrl = '/feed?tag=' + encodeURIComponent(tag);
        if (window.parent && window.parent !== window) {
            window.parent.location.href = redirectUrl;
        } else {
            window.location.href = redirectUrl;
        }
    }, true);

    window.HashtagUtils = {
        CHARS: HASHTAG_CHARS,
        MAX_LEN: HASHTAG_MAX_LEN,
        makeRegex: makeRegex,
        renderHashtagsFromRaw: renderHashtagsFromRaw,
        renderInElement: renderInElement,
        initAutocomplete: initAutocomplete
    };

    document.addEventListener('DOMContentLoaded', function () {
        var desc = document.getElementById('post-desc');
        if (desc) {
            renderInElement(desc);
            if (!window.EmotePicker || !window.EmotePicker.loaded) {
                document.addEventListener('emotes-ready', function () {
                    var el = document.getElementById('post-desc');
                    if (el && el.getAttribute('contenteditable') !== 'true') renderInElement(el);
                }, { once: true });
            }
        }
        var di = document.getElementById('desc');
        if (di) initAutocomplete(di);
    });
}());
