

(function () {
    var state = { shortCode: '', mediaType: '', blurFlag: '0', privateFlag: '0' };
    function initState() {
        var b = document.body;
        state.shortCode = b.getAttribute('data-short-code') || '';
        state.mediaType = b.getAttribute('data-media-type') || '';
        state.blurFlag = b.getAttribute('data-blur') || '0';
        state.privateFlag = b.getAttribute('data-private') || '0';
    }
    window.PreviewState = { init: initState, get: function () { return state; } };
})();


(function () {
    let copyCooldown = false; let copyNote = null;
    async function onShareClick(e) {
        e.preventDefault();
        var st = window.PreviewState.get();
        var url = '';
        var canonical = document.querySelector('link[rel="canonical"]');
        if (canonical && canonical.href) {
            url = canonical.href;
        } else {
            // window.origin first: inside about:srcdoc location.origin is the string
            // "null" (the srcdoc URL has no scheme/host/port), while window.origin is
            // the real inherited origin. The chain below is kept as a fallback, but it
            // no longer has to reach the hardcoded domain in the embedded case.
            var origin = window.origin || window.location.origin;
            if (!origin || origin === 'null') {
                if (window.parent && window.parent !== window) {
                    try { origin = window.parent.location.origin; } catch (x) {}
                }
            }
            if (!origin || origin === 'null') {
                origin = 'https://eblo.id';
            }
            url = origin + '/' + st.shortCode;
        }
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(url);
            } else {
                var ta = document.createElement('textarea'); ta.value = url; ta.style.position = 'fixed'; ta.style.left = '-9999px'; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
            }
            showCopyNotice(e);
        } catch (_) { window.prompt('Скопируйте ссылку:', url); }
    }
    function showCopyNotice(e) { if (copyCooldown) return; copyCooldown = true; try { if (window.Notify && typeof window.Notify.show === 'function') { window.Notify.show('success', 'Ссылка скопирована в буфер обмена'); setTimeout(function() { copyCooldown = false; }, 1500); } else { const note = document.createElement('div'); copyNote = note; note.textContent = 'Ссылка скопирована в буфер обмена'; note.style.position = 'fixed'; note.style.left = e.clientX - 100 + 'px'; note.style.top = e.clientY - 50 + 'px'; note.style.background = '#799d2a8e'; note.style.color = '#fff'; note.style.fontFamily = 'Handjet, sans-serif'; note.style.fontSize = '16px'; note.style.padding = '8px 14px'; note.style.borderRadius = '8px'; note.style.pointerEvents = 'none'; note.style.zIndex = 9999; note.style.transition = 'opacity .4s ease'; note.style.opacity = '1'; document.body.appendChild(note); setTimeout(() => note.style.opacity = '0', 900); setTimeout(() => { try { note.remove(); } catch (e) { } copyCooldown = false; copyNote = null; }, 1300); } } catch (e) { copyCooldown = false; } }
    function initShare() { var shareBtn = document.getElementById('share-btn'); if (shareBtn) shareBtn.addEventListener('click', onShareClick, { passive: false }); }
    window.PreviewShare = { init: initShare };
})();


(function () {
    'use strict';

    (function () {
        async function onDownloadClick(e) {
            e.preventDefault();
            var st = window.PreviewState.get();
            if (!st || !st.shortCode) return;
            
            var url;
            if (st.mediaType === 'album') {
                if (window.Notify && typeof window.Notify.show === 'function') window.Notify.show('info', 'Скачивание альбома...');
                url = '/download/album/' + st.shortCode;
            } else {
                if (window.Notify && typeof window.Notify.show === 'function') window.Notify.show('info', 'Скачивание файла...');
                url = '/download/file/' + st.shortCode;
            }

            var targetDoc = document;
            try {
                if (window.parent && window.parent !== window && window.parent.document) {
                    targetDoc = window.parent.document;
                }
            } catch (e) {}

            var a = targetDoc.createElement('a');
            a.href = url;
            a.download = '';
            targetDoc.body.appendChild(a);
            a.click();
            targetDoc.body.removeChild(a);
        }
        function initDownload() { var btn = document.getElementById('download-btn'); if (btn) btn.addEventListener('click', onDownloadClick); }
        window.PreviewDownload = { init: initDownload };
    })();


    // Censored media is hidden by the CSS blur (.blurred in preview.css), which is
    // already in effect at first paint. Do NOT set opacity here: an inline opacity:0
    // would override the stylesheet and bring back the empty/black box instead of a
    // blur. Only interactivity is suppressed while the content is covered.
    //
    // CENSOR_SELECTOR is the single source of truth for "this element is censored".
    // It must NOT include [style*="blur"]: that substring match hits ANY element whose
    // inline style merely mentions blur (backdrop-filter, a transition naming it, a
    // decorative ambient layer), and every match gets the "Контент скрыт цензурой"
    // gate painted over it with pointer-events:none. Censorship is declared by the
    // .blurred class and data-blur="1" — both server-rendered in preview.html — so
    // presentation must never be able to widen it.
    const CENSOR_SELECTOR = '.blurred, [data-blur="1"]';

    // Censorship is a property of the POST, not of a file. The blur flag is
    // per-file in the database, so on a 2-slide album with only the second file
    // flagged, slide 1 carries no .blurred at all — yet the post as a whole is
    // censored and slide 1 must not be readable either. This class is that
    // post-level fact, stamped on #media-container by ensureOverlay and consumed
    // by `.media-container.post-censored` in preview.css, which blurs every slide
    // and removes the album's paging controls.
    //
    // A state class on the container, deliberately NOT `.blurred` stamped onto
    // each slide: .blurred is one half of CENSOR_SELECTOR, so stamping it would
    // make previously-clean slides look censored to the gate itself. ensureOverlay
    // would then re-arm after a reveal (reveal clears .blurred + data-blur, and
    // that emptiness is exactly what tells a later ensureOverlay pass there is
    // nothing to gate). Keeping the post-level fact in its own class leaves
    // CENSOR_SELECTOR meaning only "this FILE was flagged", which is what the
    // server actually rendered.
    const CENSORED_CLASS = 'post-censored';
    function isCensored(container) { return !!container && container.classList.contains(CENSORED_CLASS); }

    function hideCensored(container) { if (!container) return; const elems = container.querySelectorAll(CENSOR_SELECTOR); if (!elems || elems.length === 0) return; elems.forEach(el => { try { el.style.pointerEvents = 'none'; } catch (e) { } }); }
    function showCensored(container) { if (!container) return; const elems = container.querySelectorAll(CENSOR_SELECTOR); elems.forEach(el => { try { el.style.opacity = ''; el.style.pointerEvents = 'auto'; } catch (e) { } }); }
    function revealContainer(container) {
        if (!container) return;
        // Dropping the post-level class is what un-blurs the slides that were
        // never flagged themselves and gives the album its arrows, dots and swipe
        // back. It has to happen here — this is the single reveal path, shared by
        // the modal and the standalone page.
        container.classList.remove(CENSORED_CLASS);
        // querySelectorAll, not querySelector: one panel per post is the rule, but
        // reveal is a whole-post action either way, so it clears whatever it finds
        // rather than trusting the count.
        const overlays = container.querySelectorAll('.content-warning');
        overlays.forEach(o => { try { o.classList.add('hide'); } catch (e) { } });
        showCensored(container);
        // Must include '.blurred': the image and video elements carry that class but
        // NO data-blur attribute (see preview.html), so a data-blur-only selector
        // would leave them blurred forever after the user clicks to reveal.
        // Removing the class is what actually lifts the blur — the class is the
        // single source of truth. Clearing style.filter (rather than setting
        // 'none') only drops any legacy inline blur, so re-adding .blurred later
        // isn't defeated by a leftover inline override.
        const toUnblur = container.querySelectorAll(CENSOR_SELECTOR);
        toUnblur.forEach(el => {
            try {
                el.classList.remove('blurred');
                el.style.filter = '';
                el.setAttribute('data-blur', '0');
            } catch (e) { }
        });
        try {
            const vids = container.querySelectorAll('video');
            vids.forEach(function (v) {
                try {
                    v.muted = false;
                    var p = v.play();
                    if (p && typeof p.catch === 'function') {
                        p.catch(function () {
                            v.muted = true;
                            v.play().catch(function () {});
                        });
                    }
                } catch (e) { }
            });
        } catch (e) { }
    }
    // Build THE warning panel for a post — one per #media-container, single media
    // and album alike. It reads its wording from the container (that is where
    // data-censor-title / data-censor-sub are rendered) and reveals the container —
    // the whole post — when clicked.
    //
    // .content-warning is `position: absolute; inset: 0` and #media-container is
    // `position: relative`, so the panel's box IS the media box — exactly, at every
    // size (measured 778x862 against a 778x862 container). Note the container is
    // NOT a clip for albums: `.media-container.album-wrap` sets `overflow: visible`.
    // Nothing depends on that — `inset: 0` cannot exceed the box on its own, and
    // the panel's own `overflow: hidden` (body.is-embed .content-warning) contains
    // its contents.
    function buildOverlay(container) {
        if (!container) return null;
        const existing = container.querySelector('.content-warning');
        if (existing) return existing;

        const overlay = document.createElement('div'); overlay.className = 'content-warning';

        const overlayFill = document.createElement('div'); overlayFill.className = 'cw-fill'; overlay.appendChild(overlayFill);
        const box = document.createElement('div'); box.className = 'cw-box'; const title = document.createElement('div'); title.className = 'cw-title'; const sub = document.createElement('div'); sub.className = 'cw-sub';

        let customTitle = null;
        let customSub = null;
        try {
            if (container.dataset && container.dataset.censorTitle) customTitle = container.dataset.censorTitle;
            if (container.dataset && container.dataset.censorSub) customSub = container.dataset.censorSub;
        } catch (e) { }


        title.textContent = customTitle || 'Контент скрыт цензурой';
        sub.textContent = customSub || 'Нажмите, чтобы открыть материалы';
        box.appendChild(title); box.appendChild(sub); overlay.appendChild(box); container.appendChild(overlay);
        overlay.addEventListener('click', () => { revealContainer(container); }, { once: true });
        return overlay;
    }

    // An album is N slides sharing one #media-container, and blur is a PER-FILE flag
    // (preview.html renders .blurred from f.blur on each slide). The post-level rule
    // is that ANY flagged file censors the WHOLE post: every slide is covered, one
    // panel gates all of them, and one click opens all of them.
    //
    // A previous revision parented a panel to each censored .alb-slide and left the
    // per-file blur alone. That leaked: on a 2-slide album with only the second file
    // flagged, slide 1 — the one actually on screen — was measured at
    // filter: none with no panel over it and its printed label plainly legible
    // (edge-energy p99 122 in the media box, identical censored and revealed).
    //
    // So: one panel on the container, and the container carries CENSORED_CLASS, which
    // is what blurs the slides the server never flagged and pulls the album's paging
    // controls. The per-file `.blurred` stays exactly where it was — server-rendered
    // and in effect at first paint, with no dependency on JS — and is now the trigger
    // for the post-level state rather than the whole of the protection.
    function ensureOverlay(container) {
        if (!container) return null;
        if (!container.querySelector(CENSOR_SELECTOR)) return null;
        container.classList.add(CENSORED_CLASS);
        const overlay = buildOverlay(container);
        if (overlay) hideCensored(container);
        return overlay;
    }
    // --- Ambient backdrop -------------------------------------------------
    // .media-ambient is a sibling of #media-container inside .media-stage. Its blur,
    // scale and opacity live in preview.css — this only supplies the image, so the
    // element never carries an inline "blur" of its own (which is also why the censor
    // selector above can stay narrow).

    // Escape only what can terminate a quoted CSS url("...") token: a double quote
    // closes the string, a backslash opens a CSS escape sequence, and a raw newline
    // ends the declaration. Anything past that would let a crafted filename inject
    // further CSS declarations. Deliberately NOT encodeURI: a filename that is
    // already percent-encoded would be double-encoded and 404.
    const CSS_URL_UNSAFE = { '\\': '%5C', '"': '%22', '\r': '%0D', '\n': '%0A', '\f': '%0C' };
    function cssUrlEscape(src) {
        return String(src).replace(/[\\"\r\n\f]/g, function (c) { return CSS_URL_UNSAFE[c]; });
    }

    // Resolve the still image that represents `root`'s media. A <video> may not have
    // loaded (no currentSrc) and the playerjs targets are plain <div>s that only get a
    // real <video> after PlayerjsInit runs, so the poster attributes are checked too.
    // Returns '' when nothing paintable is available — audio and file posts included.
    function resolveAmbientSrc(root) {
        if (!root) return '';
        const el = root.querySelector('img, video, [data-poster]');
        if (!el) return '';
        const src = el.currentSrc || el.getAttribute('src') || el.getAttribute('poster') || el.getAttribute('data-poster') || '';
        return src && src.indexOf('data:image/svg+xml') !== 0 ? src : '';
    }

    // `root` is the element whose media should drive the backdrop: the whole
    // #media-container for single media, the ACTIVE slide for an album. Passing the
    // container for an album would always resolve slide 1 and the ambient would stay
    // frozen there while the carousel moved on.
    function applyAmbient(root) {
        const stage = document.querySelector('.media-stage');
        const amb = stage && stage.querySelector('.media-ambient');
        if (!amb) return;
        const src = resolveAmbientSrc(root || document.getElementById('media-container'));
        amb.style.backgroundImage = src ? 'url("' + cssUrlEscape(src) + '")' : '';
    }

    function stopAllTrackVideos(track, activeSlide) {
        if (!track) return;
        try {
            const fsEl = document.fullscreenElement;
            if (fsEl && activeSlide && activeSlide.contains(fsEl)) return;
        } catch (e) { }
        const vids = track.querySelectorAll('video');
        vids.forEach(v => {
            try {
                if (activeSlide && activeSlide.contains(v)) return;
                v.pause();
                v.currentTime = 0;
            } catch { }
        });
    }
    function setVolumes(root) { const vids = root.querySelectorAll('video'); const auds = root.querySelectorAll('audio'); vids.forEach(v => { try { v.volume = 0.5; } catch { } }); auds.forEach(a => { try { a.volume = 0.5; } catch { } }); }
    function initImage() { const container = document.querySelector('.media-container'); ensureOverlay(container); }
    function initVideo(blurred) { const container = document.querySelector('.media-container'); ensureOverlay(container); const video = document.getElementById('preview-video'); if (!video) return; if (video.tagName && video.tagName.toLowerCase() === 'video') { setVolumes(video.parentNode); video.muted = false; } }


    function initAudio() { const container = document.querySelector('.media-container'); ensureOverlay(container); const audio = document.getElementById('preview-audio'); if (!audio) return; setVolumes(audio.parentNode); audio.muted = false; }


    function initStyledAudio(root) {
        if (!root) root = document;
        const audios = root.querySelectorAll('audio');
        audios.forEach(orig => {
            if (orig.dataset.styled) return;
            orig.dataset.styled = '1';
            try {
                orig.controls = false;
                orig.style.display = 'none';
                const player = document.createElement('div');
                player.className = 'site-audio-player ' + (orig.className || '');

                const playBtn = document.createElement('button'); playBtn.className = 'play-btn';

                function createSVG(svgString) { const wrapper = document.createElement('div'); wrapper.innerHTML = svgString.trim(); return wrapper.firstChild; }
                const playSVG = createSVG('<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>');
                const pauseSVG = createSVG('<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path fill="currentColor" d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>');
                playBtn.appendChild(playSVG);

                const progressWrap = document.createElement('div'); progressWrap.className = 'progress-wrap';
                const progress = document.createElement('div'); progress.className = 'progress';
                const fill = document.createElement('div'); fill.className = 'fill'; progress.appendChild(fill);
                const progressHandle = document.createElement('div'); progressHandle.className = 'handle'; progress.appendChild(progressHandle);
                const time = document.createElement('div'); time.className = 'time'; time.textContent = '0:00';

                progressWrap.appendChild(time);


                const volWrap = document.createElement('div'); volWrap.className = 'volume';
                const volFill = document.createElement('div'); volFill.className = 'fill'; volWrap.appendChild(volFill);
                const volHandle = document.createElement('div'); volHandle.className = 'handle'; volWrap.appendChild(volHandle);

                const muteBtn = document.createElement('button'); muteBtn.className = 'mute-btn';

                const volImg = document.createElement('img'); volImg.className = 'mute-icon'; volImg.src = '/static/image/player-unmuted.svg'; volImg.alt = 'mute';
                muteBtn.appendChild(volImg);


                const playerTitle = document.createElement('div'); playerTitle.className = 'player-title';
                const fn = orig.dataset && orig.dataset.filename ? orig.dataset.filename : (orig.getAttribute('title') || '');
                playerTitle.textContent = fn || '';


                const controlsRow = document.createElement('div'); controlsRow.className = 'player-controls';

                const leftControls = document.createElement('div'); leftControls.className = 'player-left-controls';
                leftControls.appendChild(playBtn);
                leftControls.appendChild(playerTitle);
                controlsRow.appendChild(leftControls);

                const rightControls = document.createElement('div'); rightControls.className = 'player-right-controls';
                rightControls.appendChild(volWrap);
                rightControls.appendChild(muteBtn);
                controlsRow.appendChild(rightControls);
                player.appendChild(controlsRow);


                const bottomWrap = document.createElement('div'); bottomWrap.className = 'progress-wrap progress-wrap-bottom';
                bottomWrap.appendChild(progress);

                const timeContainer = document.createElement('div'); timeContainer.className = 'progress-time';
                timeContainer.appendChild(time);
                bottomWrap.appendChild(timeContainer);
                player.appendChild(bottomWrap);





                orig.parentNode.insertBefore(player, orig.nextSibling);

                function formatTime(sec) { if (!sec || isNaN(sec)) return '0:00'; const s = Math.floor(sec % 60); const m = Math.floor(sec / 60); return m + ':' + (s < 10 ? ('0' + s) : s); }

                playBtn.addEventListener('click', () => {
                    if (orig.paused) orig.play(); else orig.pause();
                });

                orig.addEventListener('play', () => { player.classList.add('playing'); try { if (playSVG.parentNode) playSVG.parentNode.replaceChild(pauseSVG, playSVG); } catch (e) { } });
                orig.addEventListener('pause', () => { player.classList.remove('playing'); try { if (pauseSVG.parentNode) pauseSVG.parentNode.replaceChild(playSVG, pauseSVG); } catch (e) { } });

                orig.addEventListener('timeupdate', () => {
                    const pct = (orig.currentTime / (orig.duration || 1)) * 100;
                    const safePct = isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
                    try { fill.style.setProperty('width', safePct + '%', 'important'); } catch (e) { fill.style.width = safePct + '%'; }
                    try { progressHandle.style.left = safePct + '%'; } catch (e) { }
                    time.textContent = formatTime(orig.currentTime) + ' / ' + formatTime(orig.duration);
                });


                let seeking = false;
                let cachedProgressRect = null;
                function seekFromEvent(e) {
                    const ev = e.touches ? e.touches[0] : e;
                    const r = cachedProgressRect || progress.getBoundingClientRect();
                    const x = Math.max(0, Math.min(r.width, ev.clientX - r.left));
                    const pct = x / (r.width || 1);
                    orig.currentTime = pct * (orig.duration || 0);
                }
                progress.addEventListener('mousedown', (e) => { seeking = true; cachedProgressRect = progress.getBoundingClientRect(); seekFromEvent(e); e.preventDefault(); });
                progressHandle.addEventListener('mousedown', (e) => { seeking = true; cachedProgressRect = progress.getBoundingClientRect(); seekFromEvent(e); e.preventDefault(); });
                window.addEventListener('mousemove', (e) => { if (seeking) { seekFromEvent(e); e.preventDefault(); } });
                window.addEventListener('mouseup', () => { seeking = false; });

                progress.addEventListener('touchstart', (e) => { seeking = true; cachedProgressRect = progress.getBoundingClientRect(); seekFromEvent(e); }, { passive: true });
                progress.addEventListener('touchmove', (e) => { if (seeking) { seekFromEvent(e); } }, { passive: true });
                progress.addEventListener('touchend', () => { seeking = false; });


                let volDrag = false;
                let cachedVolRect = null;
                function setVolumeFromEvent(e) {
                    const ev = e.touches ? e.touches[0] : e;
                    const r = cachedVolRect || volWrap.getBoundingClientRect();
                    const x = Math.max(0, Math.min(r.width, ev.clientX - r.left));
                    const pct = Math.max(0, Math.min(1, x / (r.width || 1)));
                    try {
                        orig.volume = pct;
                        volFill.style.setProperty('width', (pct * 100) + '%', 'important');
                        volHandle.style.left = (pct * 100) + '%';
                    } catch (e) { }
                }
                volWrap.addEventListener('mousedown', (e) => { volDrag = true; cachedVolRect = volWrap.getBoundingClientRect(); setVolumeFromEvent(e); e.preventDefault(); });
                window.addEventListener('mousemove', (e) => { if (volDrag) { setVolumeFromEvent(e); e.preventDefault(); } });
                window.addEventListener('mouseup', () => { volDrag = false; });
                volWrap.addEventListener('touchstart', (e) => { volDrag = true; cachedVolRect = volWrap.getBoundingClientRect(); setVolumeFromEvent(e); }, { passive: true });
                volWrap.addEventListener('touchmove', (e) => { if (volDrag) setVolumeFromEvent(e); }, { passive: true });
                volWrap.addEventListener('touchend', () => { volDrag = false; });

                try { const initialPct = (orig.volume * 100) || 60; volFill.style.setProperty('width', initialPct + '%', 'important'); volHandle.style.left = initialPct + '%'; } catch (e) { volFill.style.width = '60%'; }

                function updateMuteIcon() {
                    try {
                        volImg.src = orig.muted ? '/static/image/player-muted.svg' : '/static/image/player-unmuted.svg';
                    } catch (e) { }
                }

                muteBtn.addEventListener('click', () => {
                    try {
                        orig.muted = !orig.muted;
                        updateMuteIcon();
                    } catch (e) { }
                });

                try { orig.addEventListener('volumechange', updateMuteIcon); updateMuteIcon(); } catch (e) { }


                orig._playerTitleNode = playerTitle;

            } catch (e) { }
        });
    }
    function initAlbum() {
        const track = document.getElementById('alb-track');
        const prev = document.getElementById('alb-prev');
        const next = document.getElementById('alb-next');
        if (!track) return;
        const slides = track.children;
        let index = 0;
        const container = document.querySelector('.media-container');
        ensureOverlay(container);
        let counter = container.querySelector('.album-counter');
        if (!counter) {
            counter = document.createElement('div');
            counter.className = 'album-counter';
            container.appendChild(counter);
        }

        function createDots() {
            counter.innerHTML = '';
            for (let i = 0; i < slides.length; i++) {
                const dot = document.createElement('span');
                dot.className = 'album-dot';
                if (i === index) {
                    dot.classList.add('active');
                }
                (function(slideIndex) {
                    dot.addEventListener('click', function() {
                        // The dots are paging controls, so they are gated exactly
                        // like the arrows. CSS already removes the whole counter row
                        // while censored; this is the behavioural half of the same
                        // rule, so a missing stylesheet cannot turn the dots back
                        // into a way through a censored album.
                        if (isCensored(container)) return;
                        hideHint();
                        index = slideIndex;
                        update();
                    });
                })(i);
                counter.appendChild(dot);
            }
        }

        createDots();

        // Control buttons & counter visibility handling
        let controlsTimeout = null;
        function showControls() {
            if (container) container.classList.add('controls-visible');
            if (controlsTimeout) {
                clearTimeout(controlsTimeout);
                controlsTimeout = null;
            }
        }
        function hideControlsAfter(delayMs) {
            if (controlsTimeout) clearTimeout(controlsTimeout);
            controlsTimeout = setTimeout(() => {
                if (container) container.classList.remove('controls-visible');
                controlsTimeout = null;
            }, delayMs);
        }

        if (container) {
            // Show controls for 5 seconds on load
            showControls();
            hideControlsAfter(5000);

            // Show on hover, hide 2s after cursor stops moving
            container.addEventListener('mousemove', function() {
                showControls();
                hideControlsAfter(2000);
            });
            container.addEventListener('mouseenter', function() {
                showControls();
                hideControlsAfter(2000);
            });
            // Hide 2s after cursor leaves container
            container.addEventListener('mouseleave', function() {
                hideControlsAfter(2000);
            });
            // Touch support for mobile devices
            container.addEventListener('touchstart', function() {
                showControls();
                hideControlsAfter(2000);
            }, { passive: true });
        }

        function showCounterTemporary() {
            showControls();
            hideControlsAfter(2000);
        }

        const ALBUM_HINT_KEY = 'eblo_album_hint_seen';
        let hintShown = true;
        try { hintShown = localStorage.getItem(ALBUM_HINT_KEY) === '1'; } catch (e) { }
        let hintTimeout = null;

        function showHint() {
            if (hintShown || slides.length <= 1) return;
            // "Это альбом, можно листать" over a post you cannot leaf through is a
            // lie, and it also nudges slide 1 sideways under the panel. The hint is
            // scheduled off the reveal click (below), so this is the backstop for
            // a timer that was already in flight.
            if (isCensored(container)) return;

            const firstSlide = slides[0];
            if (!firstSlide) return;

            const overlay = document.createElement('div');
            overlay.className = 'album-hint-overlay';
            overlay.style.cssText = `
                position: absolute;
                inset: 0;
                background: rgba(0, 0, 0, 0.7);
                z-index: 50000;
                display: flex;
                align-items: flex-end;
                justify-content: center;
                padding-bottom: 80px;
                opacity: 0;
                transition: opacity 0.3s ease;
                pointer-events: none;
                border-radius: 1.125rem;
            `;

            const hintBox = document.createElement('div');
            hintBox.style.cssText = `
                display: flex;
                align-items: center;
                gap: 12px;
                color: #fff;
                font-family: Handjet, sans-serif;
                font-size: 24px;
                font-weight: 700;
                text-shadow: 0 2px 8px rgba(0, 0, 0, 0.8);
            `;

            const arrow = document.createElement('span');
            arrow.textContent = '→';
            arrow.style.cssText = `
                font-size: 32px;
                font-weight: 700;
            `;

            const text = document.createElement('span');
            text.textContent = 'Это альбом, можно листать';

            hintBox.appendChild(arrow);
            hintBox.appendChild(text);
            overlay.appendChild(hintBox);
            container.appendChild(overlay);

            const originalTransform = firstSlide.style.transform || '';
            firstSlide.style.transition = 'transform 0.5s ease';
            firstSlide.style.transform = 'translateX(-40px)';

            setTimeout(() => overlay.style.opacity = '1', 50);

            setTimeout(() => {
                firstSlide.style.transform = originalTransform;
                overlay.style.opacity = '0';
                setTimeout(() => {
                    firstSlide.style.transition = '';
                    overlay.remove();
                }, 300);
            }, 2000);
        }

        function hideHint() {
            hintShown = true;
            try { localStorage.setItem(ALBUM_HINT_KEY, '1'); } catch (e) { }
            if (hintTimeout) clearTimeout(hintTimeout);
            const overlay = container.querySelector('.album-hint-overlay');
            if (overlay) overlay.remove();
        }

        let lastIndex = -1;
        function update() {
            let width = (track.parentElement && track.parentElement.clientWidth) || 0;
            if (!width && track.parentElement && typeof track.parentElement.getBoundingClientRect === 'function') {
                width = Math.round(track.parentElement.getBoundingClientRect().width) || 0;
            }
            width = width || 1;

            try {
                const vp = track.parentElement;
                const active = slides[index];
                if (active) {
                    const vpRect = vp.getBoundingClientRect();
                    const slideRect = active.getBoundingClientRect();
                    let vpPad = 0;
                    try { vpPad = parseFloat(getComputedStyle(vp).paddingLeft) || 0; } catch (e) { vpPad = 0; }
                    const delta = slideRect.left - (vpRect.left + vpPad);

                    let curTranslate = 0;
                    try {
                        const cs = getComputedStyle(track).transform;
                        if (cs && cs !== 'none') {
                            const m = cs.match(/matrix\(([-0-9., ]+)\)/);
                            if (m && m[1]) {
                                const parts = m[1].split(',').map(s => parseFloat(s.trim()));
                                if (parts.length >= 6 && !isNaN(parts[4])) curTranslate = parts[4];
                            }
                        }
                    } catch (e) { curTranslate = 0; }
                    const newTranslate = Math.round(curTranslate - delta);
                    track.style.transform = `translateX(${newTranslate}px)`;
                } else {
                    track.style.transform = `translateX(${-index * width}px)`;
                }
            } catch (e) {
                track.style.transform = `translateX(${-index * width}px)`;
            }
            try {
                const activeSlide = slides[index];
                stopAllTrackVideos(track, activeSlide);
            } catch (e) {
                stopAllTrackVideos(track, null);
            }
            setVolumes(track);

            const dots = counter.querySelectorAll('.album-dot');
            dots.forEach((dot, i) => {
                dot.classList.toggle('active', i === index);
            });

            // Repaint the backdrop from the slide that is now on screen. update() is
            // the one funnel every slide change goes through (arrows, dots, swipe,
            // resize), so the ambient can never drift out of sync with the carousel.
            try { applyAmbient(slides[index]); } catch (e) { }

            if (index !== lastIndex) {
                lastIndex = index;
                try {
                    const active = slides[index];
                    if (active && window.PlayerjsInit && typeof window.PlayerjsInit === 'function') {
                        window.PlayerjsInit(active);
                    }
                } catch (e) { }
            }

            showCounterTemporary();

            try {
                const active = slides[index];
                if (active) {
                    const audio = active.querySelector('audio');
                    if (audio && audio._playerTitleNode) {
                        const t = audio.dataset && audio.dataset.filename ?
                            String(audio.dataset.filename).replace(/[<>&"']/g, function (c) {
                                return { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c];
                            }) : '';
                        audio._playerTitleNode.textContent = t;
                    }
                }
            } catch (e) { }
        }

        // While the post is censored the buttons are pulled by CSS
        // (`.media-container.post-censored .album-btn { display: none }`), so these
        // guards are the belt to that braces: no stylesheet, no `display: none`,
        // and a censored album would still page. Cheap, and it keeps the rule
        // "no paging until revealed" true in JS as well as in CSS.
        prev?.addEventListener('click', () => { if (isCensored(container)) return; hideHint(); index = (index - 1 + slides.length) % slides.length; update(); });
        next?.addEventListener('click', () => { if (isCensored(container)) return; hideHint(); index = (index + 1) % slides.length; update(); });
        window.addEventListener('resize', update);

        try {
            const viewport = track.parentElement;
            if (viewport && window.ResizeObserver) {
                const ro = new ResizeObserver(() => { update(); });
                ro.observe(viewport);
            }
        } catch (e) { }

        try {
            const vp = track.parentElement;
            let touchStartX = null;
            let touchStartY = null;
            let touchDeltaX = 0;
            let touchDeltaY = 0;
            let isHorizontalSwipe = null;
            let baseTranslate = 0;

            if (vp) {
                vp.addEventListener('touchstart', function (e) {
                    if (!e.touches || !e.touches[0]) return;
                    // Removing the arrows is not enough on touch: the viewport's own
                    // swipe handler would still page straight through a censored
                    // album. Bailing HERE leaves touchStartX null, which is the
                    // condition touchmove and touchend already return on, so the
                    // whole drag/snap path stays inert with one guard and no extra
                    // state. Vertical page scrolling is untouched — this handler is
                    // passive and never called preventDefault before the horizontal
                    // branch in touchmove, which is now unreachable while censored.
                    if (isCensored(container)) return;
                    touchStartX = e.touches[0].clientX;
                    touchStartY = e.touches[0].clientY;
                    touchDeltaX = 0;
                    touchDeltaY = 0;
                    isHorizontalSwipe = null;

                    // Remove CSS transition during swipe drag so tracking is instantaneous
                    track.style.transition = 'none';

                    baseTranslate = 0;
                    try {
                        const cs = getComputedStyle(track).transform;
                        if (cs && cs !== 'none') {
                            const m = cs.match(/matrix\(([-0-9., ]+)\)/);
                            if (m && m[1]) {
                                const parts = m[1].split(',').map(s => parseFloat(s.trim()));
                                if (parts.length >= 6 && !isNaN(parts[4])) baseTranslate = parts[4];
                            }
                        }
                    } catch (err) {
                        baseTranslate = -index * (vp.getBoundingClientRect().width || 0);
                    }
                }, { passive: true });

                vp.addEventListener('touchmove', function (e) {
                    if (touchStartX === null || !e.touches || !e.touches[0]) return;

                    touchDeltaX = e.touches[0].clientX - touchStartX;
                    touchDeltaY = e.touches[0].clientY - touchStartY;

                    // Determine if the user is swiping horizontally or scrolling vertically
                    if (isHorizontalSwipe === null) {
                        if (Math.abs(touchDeltaX) > Math.abs(touchDeltaY) + 5) {
                            isHorizontalSwipe = true;
                        } else if (Math.abs(touchDeltaY) > Math.abs(touchDeltaX) + 5) {
                            isHorizontalSwipe = false;
                        }
                    }

                    // If swiping horizontally, block vertical page scrolling and update track position
                    if (isHorizontalSwipe === true) {
                        if (e.cancelable) e.preventDefault();

                        let targetTranslate = baseTranslate + touchDeltaX;

                        // Add resistance at slider boundaries
                        if (index === 0 && touchDeltaX > 0) {
                            targetTranslate = baseTranslate + touchDeltaX * 0.35;
                        } else if (index === slides.length - 1 && touchDeltaX < 0) {
                            targetTranslate = baseTranslate + touchDeltaX * 0.35;
                        }

                        track.style.transform = `translateX(${targetTranslate}px)`;
                    }
                }, { passive: false });

                vp.addEventListener('touchend', function () {
                    if (touchStartX === null) return;

                    // Restore transition animation for snapping
                    track.style.transition = 'transform 0.35s cubic-bezier(.4, 0, .2, 1)';

                    const THRESH = vp.getBoundingClientRect().width * 0.2 || 50;
                    if (isHorizontalSwipe === true && Math.abs(touchDeltaX) > THRESH) {
                        hideHint();
                        if (touchDeltaX < 0) {
                            index = (index + 1) % slides.length;
                        } else {
                            index = (index - 1 + slides.length) % slides.length;
                        }
                    }

                    update();

                    touchStartX = null;
                    touchStartY = null;
                    touchDeltaX = 0;
                    touchDeltaY = 0;
                    isHorizontalSwipe = null;
                }, { passive: true });

                vp.addEventListener('touchcancel', function () {
                    track.style.transition = 'transform 0.35s cubic-bezier(.4, 0, .2, 1)';
                    update();
                    touchStartX = null;
                    touchStartY = null;
                    touchDeltaX = 0;
                    touchDeltaY = 0;
                    isHorizontalSwipe = null;
                }, { passive: true });
            }
        } catch (e) { }

        update();
        showCounterTemporary();

        if (slides.length > 1) {
            // Censorship is post-level, so what gates the hint is whether the POST is
            // censored. There is one panel and it lives on the container, so this is
            // also the only place to look for it. The timer starts on the reveal
            // click: until then there is nothing to leaf through and saying otherwise
            // would be wrong.
            const contentWarning = container && container.querySelector('.content-warning');

            if (contentWarning && !contentWarning.classList.contains('hide')) {
                contentWarning.addEventListener('click', () => {
                    hintTimeout = setTimeout(showHint, 3000);
                }, { once: true });
            } else {
                hintTimeout = setTimeout(showHint, 3000);
            }
        }
    }
    function initMedia() {
        const containers = document.querySelectorAll('.media-container');
        containers.forEach(ensureOverlay);
        const st = (window.PreviewState && typeof window.PreviewState.get === 'function') ? window.PreviewState.get() : null;
        if (!st) return;
        if (st.mediaType === 'image') {
            initImage();
        } else if (st.mediaType === 'video') {
            initVideo(st.blurFlag === '1');
        } else if (st.mediaType === 'audio') {
            initAudio();
        } else if (st.mediaType === 'album') {
            // initAlbum()'s update() already paints the ambient from the active slide.
            initAlbum();
            return;
        } else {
            initImage();
        }
        applyAmbient();
    }

    function initAllStyledAudio() {
        initStyledAudio(document);
    }
    window.PreviewAudioUI = { init: initAllStyledAudio };
    window.PreviewMedia = Object.freeze({ init: initMedia });
})();


(function () {
    function getDeleteRedirectUrl(shortCode) {
        try {
            var fallback = '/';
            var ref = document.referrer;
            if (!ref) return fallback;

            // window.origin, not location.origin: in the embed (about:srcdoc) the latter
            // is the string "null", which makes `new URL(ref, "null")` throw and the
            // origin comparison never match, so this silently degraded to '/'. Identical
            // to location.origin on the standalone page.
            var refUrl = new URL(ref, window.origin);
            if (refUrl.origin !== window.origin) return fallback;

            var currentPath = (window.location.pathname || '').replace(/\/+$/, '');
            var refPath = (refUrl.pathname || '').replace(/\/+$/, '');
            var shortPath = shortCode ? ('/' + String(shortCode).replace(/^\/+/, '').replace(/\/+$/, '')) : '';

            if (refPath === currentPath) return fallback;
            if (shortPath && refPath === shortPath) return fallback;
            if (refPath.indexOf('/api/') === 0) return fallback;
            // Validate the derived output itself, not just the referrer origin: a
            // protocol-relative path ('//evil.com') passes the origin guard but
            // navigates off-site when assigned to location.href. Reject it.
            if (refPath.charAt(0) !== '/' || refPath.charAt(1) === '/') return fallback;

            return refPath + (refUrl.search || '') + (refUrl.hash || '');
        } catch (e) {
            return '/';
        }
    }

    async function onDeleteClick(e) {
        e.preventDefault();
        if (!confirm('Удалить этот файл навсегда?')) return;
        if (window.Notify && typeof window.Notify.show === 'function') window.Notify.show('info', 'Удаление...');
        var st = window.PreviewState.get();
        try {
            var headers = { 'Accept': 'application/json' };
            var csrf = document.body.getAttribute('data-csrf-token') || '';
            if (csrf) headers['X-CSRF-Token'] = csrf;
            const resp = await fetch('/api/delete/' + st.shortCode, { method: 'DELETE', headers: headers, credentials: 'same-origin' });
            if (!resp.ok) {
                if (resp.status === 503) throw new Error('SERVER_OVERLOADED');
                if (resp.status >= 500) throw new Error('SERVER_ERROR');
                if (resp.status === 403) throw new Error('FORBIDDEN');
                throw new Error('REQUEST_FAILED');
            }
            const data = await resp.json();
            if (data.success) {
                if (window.Notify && typeof window.Notify.show === 'function') window.Notify.show('success', 'Файл удалён');
                else alert('Файл удалён');
                // Embedded: hand the deletion to the parent instead of navigating it.
                // Assigning parent.location tore the whole feed down and left the
                // deleted card in the DOM; onPostDeleted writes the sessionStorage
                // handshake, evicts the preview cache, drops the card and closes the
                // modal. The property read is inside a try because a cross-origin
                // parent throws, and this sits in the caller's try — an uncaught throw
                // here would report a successful delete as an error.
                var handedToParent = false;
                try {
                    if (window.parent && window.parent !== window && typeof window.parent.onPostDeleted === 'function') {
                        window.parent.onPostDeleted(st.shortCode);
                        handedToParent = true;
                    }
                } catch (e) { handedToParent = false; }
                if (!handedToParent) {
                    // Standalone page (or an embed whose host never exposed the
                    // handshake): keep the existing referrer-return behaviour, which
                    // already falls back to '/' for anything it cannot validate.
                    window.location.href = getDeleteRedirectUrl(st.shortCode);
                }
            }
            else {
                var safeError = String(data.error || 'Не удалось удалить').replace(/[<>&"']/g, function (c) {
                    return { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c];
                });
                if (window.Notify && typeof window.Notify.show === 'function') window.Notify.show('error', 'Ошибка: ' + safeError); else alert('Ошибка: ' + safeError);
            }
        } catch (err) {
            let errorMsg;
            if (err.message === 'SERVER_OVERLOADED') {
                errorMsg = 'Сервер перегружен. Попробуйте позже';
            } else if (err.message === 'SERVER_ERROR') {
                errorMsg = 'Ошибка сервера. Попробуйте позже';
            } else if (err.message === 'FORBIDDEN') {
                errorMsg = 'Нет прав на удаление';
            } else {
                errorMsg = 'Ошибка удаления';
            }
            if (window.Notify && typeof window.Notify.show === 'function') window.Notify.show('error', errorMsg); else alert(errorMsg);
        }
    }
    function initDelete() {
        const btn = document.getElementById('delete-btn');
        if (!btn) return;
        const canModeratePosts = document.body.getAttribute('data-posts-moderator') === '1';
        if (canModeratePosts) {
            btn.style.display = '';
        }
        btn.addEventListener('click', onDeleteClick);
    }
    window.PreviewDelete = { init: initDelete };
})();

(function () {
    let editingField = null;

    function getCsrfToken() {
        return document.body.getAttribute('data-csrf-token') || '';
    }

    function makeLinksClickable(text) {
        var escaped = String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
        const urlRegex = /(https:\/\/[^\s<>"'&]+(?:&amp;[^\s<>"'&]*)*)/g;
        return escaped.replace(urlRegex, function(match) {
            var url = match.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
            return '<a href="' + encodeURI(url) + '" target="_blank" rel="noopener noreferrer" style="color: #4CAF50; text-decoration: underline;">' + match + '</a>';
        });
    }

    function preserveNewlines(text) {
        return text.replace(/\n/g, '<br>');
    }

    // Единый путь рендера описания поста: ссылки -> хэштеги -> эмоуты.
    // Порядок обязателен: renderInElement отвергает текст внутри <a>, поэтому
    // ссылка вида example.com/page#anchor не превращается в тег.
    // Используется и при первичном рендере, и после сохранения — иначе сохранение
    // затирало бы ссылки и хэштег-чипы простым текстом до перезагрузки.
    // Обрезки здесь нет и быть не должно: на странице поста описание показывается
    // целиком, обрезаются только карточки в ленте.
    function renderPostDesc(el, rawText) {
        if (!el) return;
        var text = String(rawText || '');
        if (!window.makeLinksClickable) {
            // WARNING: класть сырой текст в innerHTML нельзя — это stored XSS через
            // описание. Без линковщика (он же экранирует) деградируем до текста.
            el.textContent = text;
            return;
        }
        el.innerHTML = preserveNewlines(window.makeLinksClickable(text));
        if (window.HashtagUtils && typeof window.HashtagUtils.renderInElement === 'function') {
            window.HashtagUtils.renderInElement(el);
        }
        if (window.EmotePicker && window.EmotePicker.loaded) {
            window.EmotePicker.renderInPlace(el);
        }
    }

    function _emoteField(field, fieldType) {
        if (!window.EmotePicker || !window.EmotePicker.loaded) return;
        if (fieldType === 'title') {
            const txt = field.textContent;
            if (txt) window.EmotePicker.applyRender(field, txt);
        } else {
            window.EmotePicker.renderInPlace(field);
        }
    }

    try {
        window.makeLinksClickable = makeLinksClickable;
        window.preserveNewlines = preserveNewlines;
        window.renderPostDesc = renderPostDesc;
    } catch (e) { }

    function getTextFromHTML(html) {
        const temp = document.createElement('div');
        temp.innerHTML = html;
        const links = temp.querySelectorAll('a');
        links.forEach(link => {
            const textNode = document.createTextNode(link.href);
            link.parentNode.replaceChild(textNode, link);
        });
        const brs = temp.querySelectorAll('br');
        brs.forEach(br => {
            const textNode = document.createTextNode('\n');
            br.parentNode.replaceChild(textNode, br);
        });
        return temp.textContent || temp.innerText || '';
    }

    function initEditModal() {
        const editBtn = document.getElementById('edit-btn');
        const editModal = document.getElementById('edit-modal');
        if (!editBtn || !editModal) return;

        const cancelBtn = document.getElementById('edit-cancel-btn');
        const saveBtn = document.getElementById('edit-save-btn');
        const titleInput = document.getElementById('edit-title-input');
        const descInput = document.getElementById('edit-desc-input');

        // Hashtag autocomplete on the edit-description field. Guarded so a load-order
        // problem (hashtags.js missing/late) degrades to a plain textarea instead of
        // throwing and killing the rest of initEditModal. initAutocomplete is idempotent.
        if (descInput && window.HashtagUtils && typeof window.HashtagUtils.initAutocomplete === 'function') {
            window.HashtagUtils.initAutocomplete(descInput);
        }

        const accessPublicBtn = document.getElementById('edit-access-public');
        const accessPrivateBtn = document.getElementById('edit-access-private');
        const disclaimerBtn = document.getElementById('edit-disclaimer-btn');
        
        const postTitle = document.getElementById('post-title');
        const postDesc = document.getElementById('post-desc');

        let isPrivate = editModal.getAttribute('data-private') === '1';
        let isBlur = editModal.getAttribute('data-blur') === '1';
        let isAdmin = editModal.getAttribute('data-is-admin') === '1';
        // Read the post code from the authoritative data attribute, NOT from the
        // URL: when the post is opened in a modal / inside an <iframe srcdoc> (e.g.
        // from /feed), window.location.pathname is not "/<code>" — it parsed to
        // "srcdoc" and the update hit /api/update/srcdoc -> "File or album not found".
        const shortCode =
            (document.body && document.body.getAttribute('data-short-code')) ||
            window.location.pathname.split('/').filter(Boolean).pop();

        function updateModalUI() {
            if (isPrivate) {
                accessPrivateBtn.classList.add('active');
                accessPublicBtn.classList.remove('active');
            } else {
                accessPublicBtn.classList.add('active');
                accessPrivateBtn.classList.remove('active');
            }

            const disclaimerText = document.getElementById('edit-disclaimer-text');
            if (isBlur) {
                disclaimerBtn.classList.add('active');
                disclaimerText.textContent = 'Активен';
            } else {
                disclaimerBtn.classList.remove('active');
                disclaimerText.textContent = 'Неактивен';
            }
        }

        const sevenTvChannel = document.body.getAttribute('data-7tv-channel');
        if (window.EmotePicker) {
            window.EmotePicker.init(sevenTvChannel || '');
        }

        const titleEmoteBtn = document.getElementById('edit-title-emote-btn');
        if (titleEmoteBtn && window.EmotePicker) {
            window.EmotePicker.attach(titleInput);
            window.EmotePicker.attachPickerBtn(titleEmoteBtn, titleInput);
        }

        const descEmoteBtn = document.getElementById('edit-desc-emote-btn');
        if (descEmoteBtn && window.EmotePicker) {
            window.EmotePicker.attach(descInput);
            window.EmotePicker.attachPickerBtn(descEmoteBtn, descInput);
        }

        // When the post is embedded in the feed's <iframe>, the edit modal's
        // position:fixed is relative to the iframe's viewport, not the real
        // screen, so it lands off-centre and drifts as the modal body scrolls.
        // Two things pin it to the real viewport while editing:
        //   1. fullscreen-viewer on the parent preview container (same mechanism
        //      the fullscreen image viewer uses) — expands the container;
        //   2. iframe-pinned on THIS iframe's container — takes the iframe
        //      out of the scrollable modal body and fixes it to the viewport, so
        //      its fixed children stop moving on scroll.
        function setParentFullscreen(on) {
            if (!window.parent || window.parent === window) return;
            try {
                const doc = window.parent.document;
                const container = doc.querySelector('.post-preview-modal-container');
                if (container) container.classList.toggle('fullscreen-viewer', on);

                // The post lives in an <iframe> inside the scrollable modal body,
                // so a fixed-position child (this edit modal) drifts with the
                // body's scroll. Pin THIS iframe's container to the viewport while
                // editing so the modal centres on the real screen. frameElement is
                // the exact <iframe> hosting this document — no data-code guessing.
                const frame = window.frameElement;
                const frameContainer = frame && frame.closest('.feed-iframe-container');
                if (frameContainer) {
                    frameContainer.classList.toggle('iframe-pinned', on);
                }
            } catch (e) {}
        }

        // The parent keeps a bounded LRU of rendered preview HTML. Every successful
        // save must evict this post's entry, or closing and reopening the modal
        // replays the pre-edit markup straight from that cache.
        function evictParentPreviewCache(code) {
            if (!code) return;
            try {
                if (window.parent && window.parent !== window && typeof window.parent.previewCacheEvict === 'function') {
                    window.parent.previewCacheEvict(code);
                }
            } catch (e) { }
        }

        // Slide order is rebuilt server-side, so the markup has to be re-fetched.
        // Inside the embed this document is an about:srcdoc string: location.reload()
        // re-renders the SAME srcdoc, so the new order was never visible. Ask the
        // parent to reopen the (already evicted) post instead.
        function refetchAfterReorder(code) {
            try {
                if (window.parent && window.parent !== window && typeof window.parent.openPreviewModal === 'function') {
                    window.parent.openPreviewModal(code, true);
                    return;
                }
            } catch (e) { }
            window.location.reload();
        }

        editBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            titleInput.value = postTitle ? (postTitle.getAttribute('data-original') || '') : '';
            descInput.value = postDesc ? (postDesc.getAttribute('data-original') || '') : '';
            isPrivate = editModal.getAttribute('data-private') === '1';
            isBlur = editModal.getAttribute('data-blur') === '1';

            if (!isAdmin) {
                accessPublicBtn.parentElement.parentElement.style.display = 'none';
                disclaimerBtn.parentElement.style.display = 'none';
            }

            updateModalUI();
            setParentFullscreen(true);
            editModal.classList.add('active');
            document.body.style.overflow = 'hidden';
            document.documentElement.style.overflow = 'hidden';
        });

        function editHasUnsavedChanges() {
            const origTitle = postTitle ? (postTitle.getAttribute('data-original') || '') : '';
            const origDesc = postDesc ? (postDesc.getAttribute('data-original') || '') : '';
            if (titleInput && titleInput.value.trim() !== origTitle.trim()) return true;
            if (descInput && descInput.value.trim() !== origDesc.trim()) return true;
            // Admin-only flag toggles count as changes too.
            if (isAdmin) {
                if ((editModal.getAttribute('data-private') === '1') !== isPrivate) return true;
                if ((editModal.getAttribute('data-blur') === '1') !== isBlur) return true;
            }
            return false;
        }

        function closeEditModal() {
            if (editHasUnsavedChanges() &&
                !window.confirm('Закрыть без сохранения? Внесённые изменения будут потеряны.')) {
                return; // user chose to keep editing
            }
            editModal.classList.remove('active');
            setParentFullscreen(false);
            document.body.style.overflow = '';
            document.documentElement.style.overflow = '';
        }

        cancelBtn.addEventListener('click', closeEditModal);

        // Close only when a click BOTH starts and ends on the edit-modal backdrop
        // (mousedown tracking avoids a false close when a text selection ends on
        // the backdrop). stopPropagation keeps the click from bubbling to the
        // underlying post modal's overlay, which would otherwise close BOTH.
        let editMouseDownOnSelf = false;
        editModal.addEventListener('mousedown', (e) => {
            editMouseDownOnSelf = (e.target === editModal);
        });
        editModal.addEventListener('click', (e) => {
            if (e.target === editModal && editMouseDownOnSelf) {
                e.stopPropagation();
                closeEditModal();
            }
            editMouseDownOnSelf = false;
        });

        accessPublicBtn.addEventListener('click', () => {
            if (!isAdmin) return;
            isPrivate = false;
            updateModalUI();
        });

        accessPrivateBtn.addEventListener('click', () => {
            if (!isAdmin) return;
            isPrivate = true;
            updateModalUI();
        });

        disclaimerBtn.addEventListener('click', () => {
            if (!isAdmin) return;
            isBlur = !isBlur;
            updateModalUI();
        });

        function showNotification(type, message) {
            if (window.Notify && typeof window.Notify.show === 'function') {
                window.Notify.show(type, message);
            } else if (window.showNotify) {
                window.showNotify(message, type);
            } else {
                console.log(`[Notification] ${type}: ${message}`);
            }
        }

        saveBtn.addEventListener('click', async () => {
            saveBtn.disabled = true;
            saveBtn.style.opacity = '0.5';
            
            showNotification('info', 'Сохранение изменений...');
            
            try {
                const requestData = {
                    title: titleInput.value.trim(),
                    description: descInput.value.trim()
                };

                const slidesListElement = document.getElementById('edit-slides-list');
                if (slidesListElement) {
                    const slideItems = slidesListElement.querySelectorAll('.edit-slide-item');
                    if (slideItems.length > 0) {
                        const order = Array.from(slideItems).map(item => item.getAttribute('data-id'));
                        requestData.slides_order = order;
                    }
                }

                const response = await fetch(`/api/update/${shortCode}`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-CSRF-Token': getCsrfToken()
                    },
                    body: JSON.stringify(requestData)
                });

                if (!response.ok) {
                    const errData = await response.json().catch(() => ({}));
                    throw new Error(errData.error || 'Ошибка при обновлении метаданных');
                }

                if (isAdmin) {
                    const origPrivate = editModal.getAttribute('data-private') === '1';
                    const origBlur = editModal.getAttribute('data-blur') === '1';
                    if (origPrivate !== isPrivate || origBlur !== isBlur) {
                        const flagData = {
                            private: isPrivate ? '1' : '0',
                            blur: isBlur ? '1' : '0'
                        };
                        const flagsResponse = await fetch(`/api/admin/update_flags/${shortCode}`, {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'X-CSRF-Token': getCsrfToken()
                            },
                            body: JSON.stringify(flagData)
                        });
                        
                        if (!flagsResponse.ok) {
                            const errData = await flagsResponse.json().catch(() => ({}));
                            throw new Error(errData.error || 'Ошибка при обновлении флагов');
                        }
                    }
                }

                // Update the visible DOM in place instead of relying on a page
                // reload. When the post is viewed inside the /feed iframe, a reload
                // can serve a cached page or reload the wrong frame, leaving the
                // stale title/description on screen. Reflecting the new values
                // directly makes the change appear immediately and reliably.
                const newTitle = requestData.title;
                const newDesc = requestData.description;

                const applyField = (el, value, placeholderText) => {
                    if (!el) return;
                    const hasValue = value && value.length > 0;
                    el.setAttribute('data-original', hasValue ? value : '');
                    el.textContent = hasValue ? value : placeholderText;
                    // Toggle placeholder styling to match the server-rendered markup.
                    if (el.id === 'post-title') {
                        el.classList.toggle('edit-text', hasValue);
                        el.classList.toggle('edit-placeholder', !hasValue);
                    } else {
                        el.classList.toggle('desc-text', hasValue);
                        el.classList.toggle('desc-placeholder', !hasValue);
                    }
                };
                applyField(postTitle, newTitle, '[добавьте название]');
                applyField(postDesc, newDesc, '[добавьте описание]');
                // applyField writes textContent, which would leave the saved description as
                // flat text — links and hashtag chips gone until a reload. Re-run the same
                // render path the page load uses. data-original (set above) stays the full
                // value, so the stored text and the rendered text never diverge.
                if (postDesc && newDesc && newDesc.length > 0) {
                    renderPostDesc(postDesc, newDesc);
                }

                // Keep the edit inputs in sync so re-opening the modal shows the
                // freshly saved values (they read from data-original on open).
                if (titleInput) titleInput.value = newTitle;
                if (descInput) descInput.value = newDesc;

                // Reflect admin flag changes on the modal so a re-open is consistent.
                editModal.setAttribute('data-private', isPrivate ? '1' : '0');
                editModal.setAttribute('data-blur', isBlur ? '1' : '0');

                // The DOM above is patched optimistically, but the parent's cached
                // copy of this post's HTML is now stale. Evict before anything can
                // reopen it.
                evictParentPreviewCache(shortCode);

                showNotification('success', 'Изменения сохранены');
                editModal.classList.remove('active');
                setParentFullscreen(false);
                document.body.style.overflow = '';
                document.documentElement.style.overflow = '';
                saveBtn.disabled = false;
                saveBtn.style.opacity = '1';

                // Slide reordering changes the media layout, which is rebuilt
                // server-side; re-fetch only when the order actually changed. The
                // delay keeps the success notification on screen first.
                if (requestData.slides_order) {
                    setTimeout(() => refetchAfterReorder(shortCode), 600);
                }
            } catch (err) {
                console.error(err);
                showNotification('error', err.message || 'Ошибка сети');
                saveBtn.disabled = false;
                saveBtn.style.opacity = '1';
            }
        });

        // Simple HTML5 Drag and Drop for slides
        const slidesList = document.getElementById('edit-slides-list');
        if (slidesList) {
            let draggedItem = null;
            
            const slideItems = slidesList.querySelectorAll('.edit-slide-item');
            slideItems.forEach(item => {
                item.setAttribute('draggable', 'true');
                
                item.addEventListener('dragstart', function(e) {
                    draggedItem = item;
                    setTimeout(() => item.style.opacity = '0.5', 0);
                });
                
                item.addEventListener('dragend', function() {
                    setTimeout(() => {
                        item.style.opacity = '1';
                        draggedItem = null;
                    }, 0);
                });
                
                item.addEventListener('dragover', function(e) {
                    e.preventDefault();
                });
                
                item.addEventListener('dragenter', function(e) {
                    e.preventDefault();
                    if (item !== draggedItem) {
                        item.style.transform = 'scale(1.05)';
                    }
                });
                
                item.addEventListener('dragleave', function() {
                    item.style.transform = 'scale(1)';
                });
                
                item.addEventListener('drop', function(e) {
                    item.style.transform = 'scale(1)';
                    if (item !== draggedItem) {
                        const allItems = [...slidesList.querySelectorAll('.edit-slide-item')];
                        const draggedIdx = allItems.indexOf(draggedItem);
                        const targetIdx = allItems.indexOf(item);
                        
                        if (draggedIdx < targetIdx) {
                            slidesList.insertBefore(draggedItem, item.nextSibling);
                        } else {
                            slidesList.insertBefore(draggedItem, item);
                        }
                    }
                });
            });
        }
    }

    window.PreviewEdit = { init: initEditModal };
})();


(function () {
    let viewer = null;
    let currentImg = null;
    let scale = 1;
    let translateX = 0;
    let translateY = 0;
    let isDragging = false;
    let startX = 0;
    let startY = 0;
    let hasMoved = false;
    let lastTouchDistance = 0;
    let cachedWrapperRect = null;

    function createViewer() {
        viewer = document.createElement('div');
        viewer.className = 'image-viewer';
        viewer.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: var(--overlay, rgba(0, 0, 0, 0.75));
            backdrop-filter: blur(8px);
            -webkit-backdrop-filter: blur(8px);
            z-index: 1000000;
            display: none;
            align-items: center;
            justify-content: center;
            cursor: default;
            opacity: 0;
            transition: opacity 0.3s ease;
        `;

        const closeBtn = document.createElement('button');
        closeBtn.className = 'viewer-close-btn';
        closeBtn.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
        closeBtn.style.cssText = `
            position: fixed;
            top: 24px;
            right: 24px;
            width: 44px;
            height: 44px;
            background: rgba(255, 255, 255, 0.1);
            backdrop-filter: blur(10px);
            -webkit-backdrop-filter: blur(10px);
            border: 1px solid rgba(255, 255, 255, 0.2);
            border-radius: 12px;
            color: #fff;
            cursor: pointer;
            z-index: 100001;
            display: flex;
            align-items: center;
            justify-content: center;
            transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
            padding: 0;
            opacity: 0;
            transform: translateY(-10px);
        `;
        closeBtn.addEventListener('mouseenter', () => {
            closeBtn.style.background = 'rgba(255, 255, 255, 0.2)';
            closeBtn.style.transform = 'translateY(0) scale(1.05)';
        });
        closeBtn.addEventListener('mouseleave', () => {
            closeBtn.style.background = 'rgba(255, 255, 255, 0.1)';
            closeBtn.style.transform = 'translateY(0) scale(1)';
        });
        closeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            closeViewer();
        });

        const imgWrapper = document.createElement('div');
        imgWrapper.className = 'viewer-image-wrapper';
        imgWrapper.style.cssText = `
            position: relative;
            width: 100%;
            height: 100%;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: grab;
        `;

        const img = document.createElement('img');
        img.className = 'viewer-image';
        img.style.cssText = `
            width: auto;
            height: auto;
            max-width: 100%;
            max-height: 100%;
            object-fit: contain;
            display: block;
            user-select: none;
            pointer-events: auto;
            -webkit-user-drag: none;
            transition: opacity 0.3s ease;
            opacity: 0;
        `;

        img.addEventListener('dragstart', (e) => e.preventDefault());
        img.addEventListener('mousedown', (e) => { if (e.button === 0) e.preventDefault(); });
        img.addEventListener('load', () => {
            img.style.opacity = '1';
        });

        imgWrapper.appendChild(img);
        viewer.appendChild(closeBtn);
        viewer.appendChild(imgWrapper);
        document.body.appendChild(viewer);

        viewer.addEventListener('click', (e) => {
            if (!hasMoved && e.target !== img && !img.contains(e.target)) {
                closeViewer();
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && viewer.style.display === 'flex') {
                closeViewer();
            }
        });

        viewer.addEventListener('wheel', (e) => {
            e.preventDefault();

            const rect = imgWrapper.getBoundingClientRect();
            const prevScale = scale;

            const viewportMouseX = e.clientX - rect.left;
            const viewportMouseY = e.clientY - rect.top;

            const imageMouseX = (viewportMouseX - rect.width / 2 - translateX) / prevScale;
            const imageMouseY = (viewportMouseY - rect.height / 2 - translateY) / prevScale;

            const delta = e.deltaY > 0 ? -0.2 : 0.2;
            const newScale = Math.max(1, Math.min(10, scale + delta));

            if (newScale !== prevScale) {
                scale = newScale;

                if (scale <= 1) {
                    scale = 1;
                    translateX = 0;
                    translateY = 0;
                } else {
                    translateX = viewportMouseX - rect.width / 2 - imageMouseX * scale;
                    translateY = viewportMouseY - rect.height / 2 - imageMouseY * scale;

                    const maxTranslate = Math.max(0, (scale - 1) * rect.width / 2);
                    const maxTranslateY = Math.max(0, (scale - 1) * rect.height / 2);

                    translateX = Math.max(-maxTranslate, Math.min(maxTranslate, translateX));
                    translateY = Math.max(-maxTranslateY, Math.min(maxTranslateY, translateY));
                }

                updateTransform();
            }
        }, { passive: false });

        viewer.addEventListener('dblclick', (e) => {
            if (e.target === viewer || e.target === imgWrapper) {
                return;
            }

            const rect = imgWrapper.getBoundingClientRect();
            const prevScale = scale;

            const viewportMouseX = e.clientX - rect.left;
            const viewportMouseY = e.clientY - rect.top;

            const imageMouseX = (viewportMouseX - rect.width / 2 - translateX) / prevScale;
            const imageMouseY = (viewportMouseY - rect.height / 2 - translateY) / prevScale;

            if (scale > 1) {
                scale = 1;
                translateX = 0;
                translateY = 0;
            } else {
                scale = 2.5;

                translateX = viewportMouseX - rect.width / 2 - imageMouseX * scale;
                translateY = viewportMouseY - rect.height / 2 - imageMouseY * scale;

                const maxTranslate = Math.max(0, (scale - 1) * rect.width / 2);
                const maxTranslateY = Math.max(0, (scale - 1) * rect.height / 2);

                translateX = Math.max(-maxTranslate, Math.min(maxTranslate, translateX));
                translateY = Math.max(-maxTranslateY, Math.min(maxTranslateY, translateY));
            }

            updateTransform();
        });

        imgWrapper.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;

            if (e.target === img) {
                if (scale > 1) {
                    e.preventDefault();
                    isDragging = true;
                    hasMoved = false;
                    startX = e.clientX - translateX;
                    startY = e.clientY - translateY;
                    imgWrapper.style.cursor = 'grabbing';
                    cachedWrapperRect = imgWrapper.getBoundingClientRect();
                }
            } else {
                e.preventDefault();
                isDragging = true;
                hasMoved = false;
                startX = e.clientX - translateX;
                startY = e.clientY - translateY;
                imgWrapper.style.cursor = 'grabbing';
                cachedWrapperRect = imgWrapper.getBoundingClientRect();
            }
        });

        document.addEventListener('mousemove', (e) => {
            if (isDragging) {
                e.preventDefault();

                const newTranslateX = e.clientX - startX;
                const newTranslateY = e.clientY - startY;

                const deltaX = Math.abs(newTranslateX - translateX);
                const deltaY = Math.abs(newTranslateY - translateY);

                if (deltaX > 2 || deltaY > 2) {
                    hasMoved = true;
                }

                const imgRect = cachedWrapperRect || imgWrapper.getBoundingClientRect();
                const maxTranslate = Math.max(0, (scale - 1) * imgRect.width / (2 * scale));
                const maxTranslateY = Math.max(0, (scale - 1) * imgRect.height / (2 * scale));

                translateX = Math.max(-maxTranslate, Math.min(maxTranslate, newTranslateX));
                translateY = Math.max(-maxTranslateY, Math.min(maxTranslateY, newTranslateY));

                updateTransform();
            }
        });

        document.addEventListener('mouseup', () => {
            if (isDragging) {
                isDragging = false;
                imgWrapper.style.cursor = 'grab';

                setTimeout(() => {
                    hasMoved = false;
                }, 150);
            }
        });

        viewer.addEventListener('touchstart', (e) => {
            if (e.touches.length === 2) {
                e.preventDefault();
                const touch1 = e.touches[0];
                const touch2 = e.touches[1];
                lastTouchDistance = Math.hypot(
                    touch2.clientX - touch1.clientX,
                    touch2.clientY - touch1.clientY
                );
                cachedWrapperRect = imgWrapper.getBoundingClientRect();
            } else if (e.touches.length === 1) {
                isDragging = true;
                hasMoved = false;
                startX = e.touches[0].clientX - translateX;
                startY = e.touches[0].clientY - translateY;
                cachedWrapperRect = imgWrapper.getBoundingClientRect();
            }
        }, { passive: false });

        viewer.addEventListener('touchmove', (e) => {
            if (e.touches.length === 2) {
                e.preventDefault();
                const touch1 = e.touches[0];
                const touch2 = e.touches[1];
                const distance = Math.hypot(
                    touch2.clientX - touch1.clientX,
                    touch2.clientY - touch1.clientY
                );

                if (lastTouchDistance > 0) {
                    const delta = (distance - lastTouchDistance) * 0.01;
                    scale = Math.max(1, Math.min(10, scale + delta));

                    if (scale <= 1) {
                        scale = 1;
                        translateX = 0;
                        translateY = 0;
                    } else {
                        const imgRect = cachedWrapperRect || imgWrapper.getBoundingClientRect();
                        const maxTranslate = Math.max(0, (scale - 1) * imgRect.width / 2);
                        const maxTranslateY = Math.max(0, (scale - 1) * imgRect.height / 2);

                        translateX = Math.max(-maxTranslate, Math.min(maxTranslate, translateX));
                        translateY = Math.max(-maxTranslateY, Math.min(maxTranslateY, translateY));
                    }

                    updateTransform();
                }

                lastTouchDistance = distance;
            } else if (e.touches.length === 1 && isDragging) {
                e.preventDefault();

                const newTranslateX = e.touches[0].clientX - startX;
                const newTranslateY = e.touches[0].clientY - startY;

                const imgRect = cachedWrapperRect || imgWrapper.getBoundingClientRect();
                const maxTranslate = Math.max(0, (scale - 1) * imgRect.width / (2 * scale));
                const maxTranslateY = Math.max(0, (scale - 1) * imgRect.height / (2 * scale));

                translateX = Math.max(-maxTranslate, Math.min(maxTranslate, newTranslateX));
                translateY = Math.max(-maxTranslateY, Math.min(maxTranslateY, newTranslateY));

                updateTransform();
                hasMoved = true;
            }
        }, { passive: false });

        viewer.addEventListener('touchend', () => {
            lastTouchDistance = 0;
            isDragging = false;
            setTimeout(() => {
                hasMoved = false;
            }, 150);
        });

        return { viewer, imgWrapper, img, closeBtn };
    }

    function updateTransform() {
        const { imgWrapper } = getViewerElements();
        if (!imgWrapper) return;

        imgWrapper.style.transform = `scale(${scale}) translate(${translateX / scale}px, ${translateY / scale}px)`;

        if (scale > 1) {
            imgWrapper.style.cursor = 'grab';
            if (isDragging) {
                imgWrapper.style.cursor = 'grabbing';
            }
        } else {
            imgWrapper.style.cursor = 'default';
        }
    }

    function getViewerElements() {
        if (!viewer) {
            const elements = createViewer();
            viewer = elements.viewer;
            return elements;
        }
        return {
            viewer,
            imgWrapper: viewer.querySelector('.viewer-image-wrapper'),
            img: viewer.querySelector('.viewer-image'),
            closeBtn: viewer.querySelector('.viewer-close-btn')
        };
    }

    function openViewer(imgElement) {
        const { viewer: v, img, closeBtn, imgWrapper } = getViewerElements();
        currentImg = imgElement;

        img.style.opacity = '0';
        img.src = imgElement.src;

        scale = 1;
        translateX = 0;
        translateY = 0;
        updateTransform();

        v.style.display = 'flex';
        document.body.style.overflow = 'hidden';
        if (window.parent && window.parent !== window) {
            try {
                window.parent.document.body.style.overflow = 'hidden';
            } catch (e) {}
        }

        if (window.parent && window.parent !== window) {
            try {
                let container = window.parent.document.querySelector('.post-preview-modal-container');
                let overlay = window.parent.document.querySelector('.post-preview-modal-overlay');
                if (container) container.classList.add('fullscreen-viewer');
                if (overlay) overlay.classList.add('fullscreen-viewer');
                // Pin this iframe to the viewport so the fixed-position viewer
                // centres on the real screen instead of drifting with the
                // scrollable modal body (same fix as the edit modal).
                const frame = window.frameElement;
                const frameContainer = frame && frame.closest('.feed-iframe-container');
                if (frameContainer) frameContainer.classList.add('iframe-pinned');
            } catch(e) {}
        }

        requestAnimationFrame(() => {
            v.style.opacity = '1';
            setTimeout(() => {
                closeBtn.style.opacity = '1';
                closeBtn.style.transform = 'translateY(0)';
            }, 150);
        });
    }

    function closeViewer() {
        const { viewer: v, closeBtn } = getViewerElements();

        closeBtn.style.opacity = '0';
        closeBtn.style.transform = 'translateY(-10px)';
        v.style.opacity = '0';

        if (window.parent && window.parent !== window) {
            try {
                let container = window.parent.document.querySelector('.post-preview-modal-container');
                let overlay = window.parent.document.querySelector('.post-preview-modal-overlay');
                if (container) container.classList.remove('fullscreen-viewer');
                if (overlay) overlay.classList.remove('fullscreen-viewer');
                const frame = window.frameElement;
                const frameContainer = frame && frame.closest('.feed-iframe-container');
                if (frameContainer) frameContainer.classList.remove('iframe-pinned');
            } catch(e) {}
        }

        setTimeout(() => {
            v.style.display = 'none';
            document.body.style.overflow = '';
            if (window.parent && window.parent !== window) {
                try {
                    window.parent.document.body.style.overflow = '';
                } catch (e) {}
            }
            currentImg = null;
            scale = 1;
            translateX = 0;
            translateY = 0;

            const img = v.querySelector('.viewer-image');
            if (img) {
                img.style.opacity = '0';
            }
        }, 300);
    }

    function initImageViewer() {
        createViewer();

        const singleImage = document.querySelector('.media-container .media-image');
        if (singleImage) {
            singleImage.style.cursor = 'pointer';
            singleImage.style.userSelect = 'none';
            singleImage.style.webkitUserDrag = 'none';
            singleImage.addEventListener('dragstart', (e) => e.preventDefault());
            singleImage.addEventListener('click', (e) => {
                e.preventDefault();
                openViewer(singleImage);
            });


            singleImage.addEventListener('mouseenter', () => {
                singleImage.style.cursor = 'pointer';
            });
        }

        const albumImages = document.querySelectorAll('.album-media');
        albumImages.forEach(img => {
            if (img.tagName === 'IMG') {
                img.style.cursor = 'pointer';
                img.style.userSelect = 'none';
                img.style.webkitUserDrag = 'none';
                img.addEventListener('dragstart', (e) => e.preventDefault());
                img.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openViewer(img);
                });


                img.addEventListener('mouseenter', () => {
                    img.style.cursor = 'pointer';
                });
            }
        });
    }

    function initFullscreenViewer() {
        const container = document.getElementById('media-container');
        if (!container) return;

        // Skip for audio or files (non-visual media)
        const mediaType = document.body.dataset.mediaType;
        if (mediaType === 'audio' || mediaType === 'file') return;

        function toggleFullscreen() {
            const enabled = document.fullscreenEnabled || 
                            document.webkitFullscreenEnabled || 
                            document.mozFullscreenEnabled || 
                            document.msFullscreenEnabled;
            if (!enabled) {
                console.warn("Fullscreen is not allowed/supported in this context.");
                return;
            }

            const isFS = document.fullscreenElement === container || 
                         document.webkitFullscreenElement === container || 
                         document.mozFullScreenElement === container || 
                         document.msFullscreenElement === container;
            if (!isFS) {
                const req = container.requestFullscreen || 
                          container.webkitRequestFullscreen || 
                          container.mozRequestFullScreen || 
                          container.msRequestFullscreen;
                if (req) {
                    req.call(container).catch(err => {
                        console.warn("Error entering container fullscreen:", err);
                    });
                }
            } else {
                const exit = document.exitFullscreen || 
                           document.webkitExitFullscreen || 
                           document.mozCancelFullScreen || 
                           document.msExitFullscreen;
                if (exit) {
                    exit.call(document);
                }
            }
        }

        // Listen for native fullscreen changes inside the iframe to remove backdrop-filter on parent overlay
        function handleFullscreenChange() {
            const isFS = !!(document.fullscreenElement || 
                            document.webkitFullscreenElement || 
                            document.mozFullScreenElement || 
                            document.msFullscreenElement);
            if (window.parent && window.parent !== window) {
                try {
                    let overlay = window.parent.document.querySelector('.post-preview-modal-overlay');
                    let parentContainer = window.parent.document.querySelector('.post-preview-modal-container');
                    if (overlay) {
                        if (isFS) {
                            overlay.classList.add('fullscreen-active');
                        } else {
                            overlay.classList.remove('fullscreen-active');
                        }
                    }
                    if (parentContainer) {
                        if (isFS) {
                            parentContainer.classList.add('fullscreen-active');
                        } else {
                            parentContainer.classList.remove('fullscreen-active');
                        }
                    }
                } catch(e) {}
            }
        }

        document.addEventListener('fullscreenchange', handleFullscreenChange);
        document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
        document.addEventListener('mozfullscreenchange', handleFullscreenChange);
        document.addEventListener('MSFullscreenChange', handleFullscreenChange);

        // Double-tap and double-click gesture support on container
        let lastTap = 0;
        container.addEventListener('touchend', function(e) {
            if (e.target.closest('button, a, input, textarea, .album-btn, .playerjs, [id^="playerjs-"]')) return;
            const now = Date.now();
            const DOUBLE_TAP_DELAY = 300;
            if (now - lastTap < DOUBLE_TAP_DELAY) {
                e.preventDefault();
                toggleFullscreen();
            }
            lastTap = now;
        });

        container.addEventListener('dblclick', function(e) {
            if (e.target.closest('button, a, input, textarea, .album-btn, .playerjs, [id^="playerjs-"]')) return;
            e.preventDefault();
            toggleFullscreen();
        });
    }

    window.PreviewImageViewer = { init: initImageViewer };
    window.PreviewFullscreen = { init: initFullscreenViewer };
})();


// The prev/next plates and the modal close button used to be rendered here and
// driven over postMessage (an availability message, a readiness ping, a grace timeout).
// They now live in the host document — feed.html / profile.html mark them up inside
// #post-preview-modal, feed.css positions them and feed.js binds them. The host is
// the only document that has both a real viewport and the ordered list of post
// codes, so sender and receiver are now the same document and the whole message
// round-trip is gone. Arrow keys still need postMessage (see preview.html): they are
// pressed inside THIS focused frame, so only this document sees them.


// Scroll locking is per-document and STOPS at the frame boundary.
//
// header.js's lockScroll no-ops while <body> already carries 'modal-open', but
// unlockScroll is unconditional. Reaching into window.parent therefore worked one
// way only: opening a modal in the embed did nothing to the feed, closing it stripped
// position:fixed, dropped 'modal-open' and scrolled the feed back to the top — while
// the preview modal was still open. The parent's lock belongs to whoever opened this
// document (feed.js openPreviewModal/closePreviewModal); an embedded document owns
// nothing but its own. Standalone, window.parent === window, so these ARE the page's
// own lock and behaviour is unchanged. head.html (and with it header.js) is only
// included when not embedded, so in the embed these are inert by construction.
function lockOwnScroll() {
    if (window.lockScroll) window.lockScroll();
}
function releaseOwnScroll() {
    if (window.unlockScroll) window.unlockScroll();
}

function initEmbedDescriptionOverflowHint() {
    if (!document.body || !document.body.classList.contains('is-embed')) return;

    var wrapper = document.querySelector('.desc-wrapper');
    var description = document.getElementById('post-desc');
    if (!wrapper || !description) return;

    function syncOverflowState() {
        var isScrollable = wrapper.scrollHeight - wrapper.clientHeight > 2;
        if (!isScrollable) {
            delete wrapper.dataset.scrollable;
            delete wrapper.dataset.scrollEnd;
            wrapper.removeAttribute('tabindex');
            wrapper.removeAttribute('aria-label');
            return;
        }

        wrapper.dataset.scrollable = 'true';
        wrapper.dataset.scrollEnd =
            wrapper.scrollTop + wrapper.clientHeight >= wrapper.scrollHeight - 2 ? 'true' : 'false';
        wrapper.tabIndex = 0;
        wrapper.setAttribute('aria-label', 'Длинное описание. Прокрутите, чтобы прочитать полностью.');
    }

    wrapper.addEventListener('scroll', syncOverflowState, { passive: true });
    window.addEventListener('resize', syncOverflowState, { passive: true });

    if (window.ResizeObserver) {
        var observer = new ResizeObserver(syncOverflowState);
        observer.observe(wrapper);
        observer.observe(description);
    }

    window.requestAnimationFrame(syncOverflowState);
}

document.addEventListener('DOMContentLoaded', function () {
    if (window.PreviewState && typeof window.PreviewState.init === 'function') window.PreviewState.init();
    if (window.PreviewFullscreen && typeof window.PreviewFullscreen.init === 'function') window.PreviewFullscreen.init();
    if (window.PreviewShare && typeof window.PreviewShare.init === 'function') window.PreviewShare.init();
    if (window.PreviewMedia && typeof window.PreviewMedia.init === 'function') window.PreviewMedia.init();
    if (window.PreviewDelete && typeof window.PreviewDelete.init === 'function') window.PreviewDelete.init();
    if (window.PreviewDownload && typeof window.PreviewDownload.init === 'function') window.PreviewDownload.init();
    if (window.PreviewAudioUI && typeof window.PreviewAudioUI.init === 'function') window.PreviewAudioUI.init();
    if (window.PreviewEdit && typeof window.PreviewEdit.init === 'function') window.PreviewEdit.init();
    if (window.PreviewImageViewer && typeof window.PreviewImageViewer.init === 'function') window.PreviewImageViewer.init();

    const descField = document.getElementById('post-desc');
    if (descField && descField.dataset.original) {
        // Single shared path (links -> hashtags -> emotes). The hashtag pass MUST run
        // after makeLinksClickable: renderInElement rejects any text node with an <a>
        // ancestor, so URLs become anchors first and "example.com/page#anchor" is never
        // mistaken for a tag. hashtags.js runs its own DOMContentLoaded pass over
        // #post-desc too, but which handler fires first depends on <script> order in the
        // template — pinning it here means correctness never rides on that.
        // Re-running is harmless: already-rendered tags live inside <a> and are skipped.
        if (typeof window.renderPostDesc === 'function') {
            window.renderPostDesc(descField, descField.dataset.original);
        } else {
            // Guarded like every other cross-IIFE call here: if the IIFE that defines it
            // ever throws before the export, this must not take the rest of the
            // DOMContentLoaded handler down with it. textContent, never innerHTML.
            descField.textContent = descField.dataset.original;
        }
        if (!(window.EmotePicker && window.EmotePicker.loaded)) {
            document.addEventListener('emotes-ready', function () {
                var el = document.getElementById('post-desc');
                if (el && el.getAttribute('contenteditable') !== 'true') window.EmotePicker.renderInPlace(el);
            }, { once: true });
        }
    }

    initEmbedDescriptionOverflowHint();

    const reportBtn = document.getElementById('report-btn');
    const reportModal = document.getElementById('report-modal');
    const reportCloseBtn = document.getElementById('report-modal-close-btn');
    const submitReportBtn = document.getElementById('submit-report-btn');
    const reportReason = document.getElementById('report-reason');
    const optionItems = document.querySelectorAll('.report-option-item');
    const otherContainer = document.getElementById('report-other-input-container');
    const formState = document.getElementById('report-form-state');
    const successState = document.getElementById('report-success-state');
    const successDoneBtn = document.getElementById('success-done-btn');

    if (reportBtn && reportModal) {
        const resetModal = () => {
            if (reportReason) reportReason.value = '';
            optionItems.forEach(opt => opt.classList.remove('active'));
            if (otherContainer) otherContainer.style.display = 'none';
            if (submitReportBtn) submitReportBtn.disabled = true;
            if (formState) formState.style.display = '';
            if (successState) successState.style.display = 'none';
        };

        reportBtn.addEventListener('click', () => {
            if (document.body.getAttribute('data-logged-in') !== 'true') {
                var nextUrl = window.location.pathname + window.location.search + window.location.hash;
                try {
                    if (window.parent && window.parent !== window) {
                        nextUrl = window.parent.location.pathname
                            + window.parent.location.search
                            + window.parent.location.hash;
                        var parentLoginUrl = '/login/twitch?next=' + encodeURIComponent(nextUrl);
                        window.parent.location.href = parentLoginUrl;
                        return;
                    }
                } catch (e) {
                }
                window.location.href = '/login/twitch?next=' + encodeURIComponent(nextUrl);
                return;
            }
            resetModal();
            reportModal.classList.add('active');
            lockOwnScroll();
        });

        const closeReportModal = () => {
            reportModal.classList.remove('active');
            resetModal();
            releaseOwnScroll();
        };

        if (reportCloseBtn) reportCloseBtn.addEventListener('click', closeReportModal);
        if (successDoneBtn) successDoneBtn.addEventListener('click', closeReportModal);

        reportModal.addEventListener('click', (e) => {
            if (e.target === reportModal) closeReportModal();
        });

        optionItems.forEach(item => {
            item.addEventListener('click', () => {
                optionItems.forEach(opt => opt.classList.remove('active'));
                item.classList.add('active');
                const reason = item.dataset.reason;
                if (reason === 'Другое') {
                    if (otherContainer) otherContainer.style.display = 'block';
                    if (submitReportBtn) submitReportBtn.disabled = !reportReason.value.trim();
                } else {
                    if (otherContainer) otherContainer.style.display = 'none';
                    if (submitReportBtn) submitReportBtn.disabled = false;
                }
            });
        });

        if (reportReason) {
            reportReason.addEventListener('input', () => {
                const activeOption = document.querySelector('.report-option-item.active');
                if (activeOption && activeOption.dataset.reason === 'Другое') {
                    if (submitReportBtn) submitReportBtn.disabled = !reportReason.value.trim();
                }
            });
        }

        if (submitReportBtn) {
            submitReportBtn.addEventListener('click', () => {
                const activeOption = document.querySelector('.report-option-item.active');
                if (!activeOption) return;
                let reason = '';
                if (activeOption.dataset.reason === 'Другое') {
                    reason = reportReason ? reportReason.value.trim() : '';
                } else {
                    reason = activeOption.dataset.reason || '';
                }

                if (!reason) {
                    if (window.showNotify) window.showNotify('Укажите причину жалобы', 'error');
                    else alert('Укажите причину жалобы');
                    return;
                }

                const postCode = document.body.getAttribute('data-short-code');
                if (!postCode) {
                    if (window.showNotify) window.showNotify('Ошибка: код поста не найден', 'error');
                    return;
                }

                submitReportBtn.disabled = true;

                var reportCsrf = (document.body && document.body.getAttribute('data-csrf-token')) || '';
                fetch('/api/report', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-CSRF-Token': reportCsrf
                    },
                    body: JSON.stringify({
                        post_code: postCode,
                        reason: reason
                    }),
                    credentials: 'same-origin'
                })
                .then(res => res.json())
                .then(data => {
                    if (data.success) {
                        if (formState) formState.style.display = 'none';
                        if (successState) successState.style.display = '';
                    } else {
                        if (window.showNotify) window.showNotify(data.error || 'Ошибка', 'error');
                        else alert(data.error || 'Ошибка');
                        submitReportBtn.disabled = false;
                    }
                })
                .catch(err => {
                    if (window.showNotify) window.showNotify('Ошибка сети', 'error');
                    else alert('Ошибка сети');
                    submitReportBtn.disabled = false;
                });
            });
        }
    }
});
