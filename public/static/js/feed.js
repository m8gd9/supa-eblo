// Attach a "close on backdrop click" handler that does NOT fire when the user
// was selecting text and dragged the cursor onto the backdrop before releasing.
// The post content lives in a full-viewport container/iframe layered ABOVE the
// overlay, so a text-selection drag frequently ends on the overlay and the naive
// `overlay.onclick = close` fires a false close. We suppress the close when:
//   • the pointer moved more than a few px between mousedown and mouseup (a drag,
//     i.e. a selection gesture — not a click), OR
//   • a non-collapsed text selection exists in this document or the post iframe.
function attachOverlayCloseGuard(overlay, onClose) {
    if (!overlay || overlay._closeGuardAttached) return;
    overlay._closeGuardAttached = true;

    var downX = 0, downY = 0, downTime = 0;
    // Capture at the window level so a drag that STARTS inside the container/iframe
    // region (over the content) is still measured, not just drags starting on the
    // overlay element itself.
    window.addEventListener('mousedown', function (e) {
        downX = e.clientX; downY = e.clientY; downTime = Date.now();
    }, true);

    function hasTextSelection() {
        try {
            var sel = window.getSelection && window.getSelection();
            if (sel && String(sel).length > 0 && !sel.isCollapsed) return true;
        } catch (e) {}
        // Also check the post iframe's own selection (content lives inside it).
        try {
            var frames = document.querySelectorAll('#post-preview-modal-body iframe');
            for (var i = 0; i < frames.length; i++) {
                var doc = frames[i].contentDocument || (frames[i].contentWindow && frames[i].contentWindow.document);
                var isel = doc && doc.getSelection && doc.getSelection();
                if (isel && String(isel).length > 0 && !isel.isCollapsed) return true;
            }
        } catch (e) {}
        return false;
    }

    overlay.addEventListener('click', function (e) {
        if (e.target !== overlay) return;                 // clicked the content, not the backdrop
        var dx = Math.abs(e.clientX - downX);
        var dy = Math.abs(e.clientY - downY);
        if (dx > 6 || dy > 6) return;                     // it was a drag (selection), not a click
        if (hasTextSelection()) return;                   // text is selected — don't close
        onClose();
    });
}


(function () {
    var state = {
        grid: null,
        empty: null,
        loadMoreBtn: null,
        currentSort: 'best',
        currentType: 'all',
        currentTime: 'today',
        lastPopularTime: 'today',
        currentTag: null,
        offset: 0,
        cursor: null,
        isLoading: false,
        hasMore: true,
        limit: 15,
        loadedCodes: new Set(),
        lastFeedHash: null,
        hideNsfw: true
    };

    function init() {
        state.grid = document.getElementById('profile-files-grid') || document.getElementById('feed-grid');
        state.empty = document.getElementById('empty-state');
        state.loadMoreBtn = document.getElementById('load-more-btn');
        try {
            state.hideNsfw = localStorage.getItem('show_nsfw_feed') !== '1';
        } catch (e) { state.hideNsfw = true; }
    }
    window.FeedState = { init: init, get: function () { return state; }, resetPagination: function () { state.offset = 0; state.cursor = null; state.hasMore = true; }, clearCaches: function () { state.loadedCodes.clear(); if (window._previewHtmlCache && typeof window._previewHtmlCache.clear === 'function') window._previewHtmlCache.clear(); } };
})();


(function () {
    function formatNumber(n) {
        n = Number(n) || 0;
        if (n >= 1000000) {
            var m = n / 1000000;
            var mText = (m % 1 === 0 ? m.toFixed(0) : m.toFixed(1).replace(/\.0$/, '')).replace('.', ',');
            return mText + 'M';
        }
        if (n >= 1000) {
            var k = n / 1000;
            var kText = (k % 1 === 0 ? k.toFixed(0) : k.toFixed(1).replace(/\.0$/, '')).replace('.', ',');
            return kText + 'k';
        }
        return String(n);
    }
    function stopAllVideos() { var videos = document.querySelectorAll('video'); Array.prototype.forEach.call(videos, function (video) { try { video.pause(); video.currentTime = 0; } catch (_) { } }); }
    // Char class is owned by HashtagUtils — never retype it here, the divergent
    // copies are exactly what produced tags that matched in one place and not another.
    var HASHTAG_CHARS_FALLBACK = 'a-zA-Z0-9_\\u0400-\\u04ff';
    var HASHTAG_MAX_LEN_FALLBACK = 30;
    function hashtagCharRegex() {
        var chars = (window.HashtagUtils && window.HashtagUtils.CHARS) ? window.HashtagUtils.CHARS : HASHTAG_CHARS_FALLBACK;
        return new RegExp('[' + chars + ']');
    }
    function hashtagMaxLen() {
        return (window.HashtagUtils && window.HashtagUtils.MAX_LEN) ? window.HashtagUtils.MAX_LEN : HASHTAG_MAX_LEN_FALLBACK;
    }
    // Truncation runs BEFORE renderHashtagsFromRaw, so a cut landing inside a tag
    // would emit a chip linking to a tag that does not exist (or a bare dangling '#').
    // When the cut splits a run of tag-legal chars that a '#' introduces, back the
    // cut off to the '#' itself so the visible text never holds a partial tag.
    function truncateRespectingHashtags(text, limit) {
        text = String(text || '');
        if (text.length <= limit) return text;
        var wordChar = hashtagCharRegex();
        var cut = limit;
        if (wordChar.test(text.charAt(cut))) {
            var start = cut;
            while (start > 0 && wordChar.test(text.charAt(start - 1))) start--;
            // A '#' glued to a preceding word (e.g. "page#anchor") is not a hashtag.
            // Past MAX_LEN the truncated body can no longer match either, so there is
            // no half-tag to guard against and backing off would only eat visible text.
            if (start > 0 && text.charAt(start - 1) === '#' &&
                (start < 2 || !wordChar.test(text.charAt(start - 2))) &&
                (cut - start) <= hashtagMaxLen()) {
                cut = start - 1;
            }
        }
        return text.substring(0, cut).replace(/\s+$/, '') + '...';
    }
    // ---- viewer capability: single source of truth ----------------------------
    // Read straight from the authoritative body attributes rather than from
    // window.isOwner, so this does not depend on profile.js having executed first.
    // profile.js derives window.isOwner from this very attribute.
    function viewerIsCardOwner() {
        return !!(document.body && document.body.getAttribute('data-is-owner') === 'true');
    }
    function viewerIsAdmin() {
        return !!(document.querySelector('.feed-container[data-admin="1"]') ||
            (document.body && document.body.getAttribute('data-admin') === '1'));
    }
    function viewerCanModeratePosts() {
        return viewerIsAdmin() || !!document.querySelector('.feed-container[data-posts-moderator="1"]') ||
            !!(document.body && document.body.getAttribute('data-posts-moderator') === '1');
    }
    // data-original exists solely to pre-fill an edit prompt with the untruncated text.
    // Shipping it to viewers with no edit entry point duplicates every description in
    // the HTML for people who can never use it.
    //
    // INVARIANT: wherever an edit entry point attaches, this must be true. The only
    // card-level edit binding is the dblclick in profile_tabs.js, gated on the owner
    // flag — which is a disjunct here, so binding => attribute holds by construction.
    // Admins are included as a deliberate superset: they have no card edit binding
    // today (they edit via the post page modal, which reads #post-desc[data-original]
    // from the server-rendered template), but if one is ever added the attribute is
    // already present and the invariant cannot break silently.
    function viewerCanEditCards() {
        return viewerIsCardOwner() || viewerIsAdmin();
    }
    function renderFeedCard(file) {
        var canEdit = viewerCanEditCards();
        var effectiveBlur = file.blur;
        try { if (file.blur === '1' && localStorage.getItem('nsfw_consent') === '1') effectiveBlur = '0'; } catch(e) {}
        // Do not retain a second copy of every rendered card: the DOM owns the markup.
        var preview = '';
        var blurStyle = effectiveBlur === '1' ? 'filter: blur(9px);' : '';
        if (file.is_album) {
            var previewType = file.preview_type || '';
            if (previewType === 'image' && file.saved_filename) {
                var albumExtIdx = file.saved_filename.lastIndexOf('.');
                var albumExt = albumExtIdx !== -1 ? file.saved_filename.substring(albumExtIdx + 1).toLowerCase() : '';
                var albumValidExts = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'];
                var albumThumbCode = file.preview_code || file.short_code || '';
                var albumCustomThumb = file.thumbnail_url ? encodeURI(file.thumbnail_url) : '';
                var albumThumbPath = albumCustomThumb || (albumThumbCode ? encodeURI('/uploads/thumbs/' + albumThumbCode + '_thumb.webp') : '');
                var albumFullPath = encodeURI('/uploads/' + file.saved_filename);
                var albumImgSrc = albumThumbPath && albumValidExts.indexOf(albumExt) !== -1 ? albumThumbPath : albumFullPath;
                if (effectiveBlur == '1') {
                    preview = '<div class="listing-icon-box"><img data-lazy-src="' + (albumImgSrc || albumFullPath) + '" data-full-src="' + albumFullPath + '" data-lazy-type="image" data-blur="1" class="blurred-bg" alt="preview" src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMSIgaGVpZ2h0PSIxIiB2aWV3Qm94PSIwIDAgMSAxIiBmaWxsPSJub25lIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==" style="width:100% !important;height:100% !important;object-fit:cover !important;position:absolute;top:0;left:0;" onerror="if(this.src&&this.src.indexOf(\'_thumb.webp\')!==-1){this.onerror=null;this.src=this.src.replace(\'_thumb.webp\',\'_thumb.jpg\');}else{this.onerror=null;this.src=this.dataset.fullSrc;}"/><img class="listing-icon" src="/static/image/censor-icon.svg" alt="censored"/></div>';
                } else {
                    preview = '<img data-lazy-src="' + (albumImgSrc || albumFullPath) + '" data-full-src="' + albumFullPath + '" data-lazy-type="image" data-blur="' + effectiveBlur + '" alt="preview" src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMSIgaGVpZ2h0PSIxIiB2aWV3Qm94PSIwIDAgMSAxIiBmaWxsPSJub25lIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==" style="width:100% !important;height:100% !important;object-fit:cover !important;opacity:0;transition:opacity 0.3s ease;" onerror="if(this.src&&this.src.indexOf(\'_thumb.webp\')!==-1){this.onerror=null;this.src=this.src.replace(\'_thumb.webp\',\'_thumb.jpg\');}else{this.onerror=null;this.src=this.dataset.fullSrc;}">';
                }
            } else if (previewType === 'video' && file.saved_filename) {
                var albumVideoSrc = encodeURI('/uploads/' + file.saved_filename);
                var albumVideoThumbCode = file.preview_code || file.short_code || '';
                var albumVideoPoster = file.thumbnail_url ? encodeURI(file.thumbnail_url) : '';
                var albumVideoFallbackThumb = albumVideoThumbCode ? encodeURI('/uploads/thumbs/' + albumVideoThumbCode + '_thumb.webp') : '';
                var albumVideoThumbToUse = albumVideoPoster || albumVideoFallbackThumb;
                if (albumVideoThumbToUse) {
                    if (effectiveBlur == '1') {
                        preview = '<div class="listing-icon-box"><img data-lazy-src="' + albumVideoThumbToUse + '" data-full-src="' + albumVideoSrc + '" data-lazy-type="image" data-blur="1" class="blurred-bg" alt="album video preview" src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMSIgaGVpZ2h0PSIxIiB2aWV3Qm94PSIwIDAgMSAxIiBmaWxsPSJub25lIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==" style="width:100% !important;height:100% !important;object-fit:cover !important;position:absolute;top:0;left:0;" onerror="if(this.src&&this.src.indexOf(\'_thumb.webp\')!==-1){this.onerror=null;this.src=this.src.replace(\'_thumb.webp\',\'_thumb.jpg\');}else{this.onerror=null;this.src=this.dataset.fullSrc;}"/><img class="listing-icon" src="/static/image/censor-icon.svg" alt="censored"/></div>';
                    } else {
                        preview = '<img data-lazy-src="' + albumVideoThumbToUse + '" data-full-src="' + albumVideoSrc + '" data-lazy-type="image" data-blur="' + effectiveBlur + '" alt="album video preview" src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMSIgaGVpZ2h0PSIxIiB2aWV3Qm94PSIwIDAgMSAxIiBmaWxsPSJub25lIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==" style="width:100% !important;height:100% !important;object-fit:cover !important;opacity:0;transition:opacity 0.3s ease;" onerror="if(this.src&&this.src.indexOf(\'_thumb.webp\')!==-1){this.onerror=null;this.src=this.src.replace(\'_thumb.webp\',\'_thumb.jpg\');}else{this.onerror=null;this.src=this.dataset.fullSrc;}">';
                    }
                } else {
                    if (effectiveBlur == '1') {
                        preview = '<div class="listing-icon-box"><video data-lazy-src="' + albumVideoSrc + '" data-lazy-type="video" data-blur="1" class="blurred-bg" muted playsinline preload="metadata" style="width:100% !important;height:100% !important;object-fit:cover !important;position:absolute;top:0;left:0;pointer-events:none;"></video><img class="listing-icon" src="/static/image/censor-icon.svg" alt="censored"/></div>';
                    } else {
                        preview = '<video data-lazy-src="' + albumVideoSrc + '" data-lazy-type="video" data-blur="' + effectiveBlur + '" muted playsinline preload="none" style="width:100% !important;height:100% !important;object-fit:cover !important;border-radius:16px;opacity:0;transition:opacity 0.3s ease;"></video>';
                    }
                }
            } else {
                preview = '<div class="listing-icon-box"><img class="listing-icon" draggable="false" oncontextmenu="return false;" src="/static/image/album-icon.svg" alt="album"></div>';
            }
        } else if (file.type === 'image') {
            var isGif = (file.saved_filename || '').toLowerCase().endsWith('.gif');
            var gifStyle = '';
            var shortCode = file.short_code || '';
            var imageFullPath = encodeURI('/uploads/' + (file.saved_filename || ''));
            var imageThumb = file.thumbnail_url ? encodeURI(file.thumbnail_url) : '';
            var imageExt = '';
            if (file.saved_filename) {
                var imageLastDot = file.saved_filename.lastIndexOf('.');
                imageExt = imageLastDot !== -1 ? '.' + file.saved_filename.substring(imageLastDot + 1) : '';
            }
            var validImageExts = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp'];
            var fallbackThumb = shortCode ? encodeURI('/uploads/thumbs/' + shortCode + '_thumb.webp') : '';
            var resolvedThumb = imageThumb || fallbackThumb;
            var canUseThumb = resolvedThumb && imageExt && validImageExts.indexOf(imageExt.toLowerCase()) >= 0;
            var chosenImgSrc = canUseThumb ? resolvedThumb : imageFullPath;
            if (effectiveBlur == '1') {
                preview = '<div class="listing-icon-box"><img data-lazy-src="' + chosenImgSrc + '" data-full-src="' + imageFullPath + '" data-lazy-type="image" data-blur="1" class="blurred-bg" alt="preview" src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMSIgaGVpZ2h0PSIxIiB2aWV3Qm94PSIwIDAgMSAxIiBmaWxsPSJub25lIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==" style="width:100% !important;height:100% !important;object-fit:cover !important;position:absolute;top:0;left:0;" onerror="if(this.src&&this.src.indexOf(\'_thumb.webp\')!==-1){this.onerror=null;this.src=this.src.replace(\'_thumb.webp\',\'_thumb.jpg\');}else{this.onerror=null;this.src=this.dataset.fullSrc;}"/><img class="listing-icon" src="/static/image/censor-icon.svg" alt="censored"/></div>';
            } else {
                preview = '<img data-lazy-src="' + chosenImgSrc + '" data-full-src="' + imageFullPath + '" data-lazy-type="image" data-blur="' + effectiveBlur + '" alt="preview" src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMSIgaGVpZ2h0PSIxIiB2aWV3Qm94PSIwIDAgMSAxIiBmaWxsPSJub25lIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==" style="width:100% !important;height:100% !important;object-fit:cover !important;opacity:0;transition:opacity 0.3s ease;' + gifStyle + '" onerror="if(this.src&&this.src.indexOf(\'_thumb.webp\')!==-1){this.onerror=null;this.src=this.src.replace(\'_thumb.webp\',\'_thumb.jpg\');}else{this.onerror=null;this.src=this.dataset.fullSrc;}">';
            }
        } else if (file.type === 'video') {
            var videoSrc = encodeURI('/uploads/' + (file.saved_filename || ''));
            var videoPoster = file.thumbnail_url ? encodeURI(file.thumbnail_url) : '';
            var shortCode = file.short_code || '';
            var fallbackPoster = shortCode ? encodeURI('/uploads/thumbs/' + shortCode + '_thumb.webp') : '';
            var posterToUse = videoPoster || fallbackPoster;
            if (effectiveBlur == '1') {
                if (posterToUse) {
                    preview = '<div class="listing-icon-box"><img data-lazy-src="' + posterToUse + '" data-full-src="' + videoSrc + '" data-lazy-type="image" data-blur="1" class="blurred-bg" alt="preview" src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMSIgaGVpZ2h0PSIxIiB2aWV3Qm94PSIwIDAgMSAxIiBmaWxsPSJub25lIiB4bWxucz0iaHR0cDovL3d3dy53My5vcm\/MjAwMC9zdmciPjwvc3ZnPg==" style="width:100% !important;height:100% !important;object-fit:cover !important;position:absolute;top:0;left:0;" onerror="if(this.src&&this.src.indexOf(\'_thumb.webp\')!==-1){this.onerror=null;this.src=this.src.replace(\'_thumb.webp\',\'_thumb.jpg\');}else{this.onerror=null;this.src=this.dataset.fullSrc;}"/><img class="listing-icon" src="/static/image/censor-icon.svg" alt="censored"/></div>';
                } else {
                    preview = '<div class="listing-icon-box"><video data-lazy-src="' + videoSrc + '" data-lazy-type="video" data-blur="1" class="blurred-bg" muted playsinline preload="metadata" style="width:100% !important;height:100% !important;object-fit:cover !important;position:absolute;top:0;left:0;pointer-events:none;"></video><img class="listing-icon" src="/static/image/censor-icon.svg" alt="censored"/></div>';
                }
            } else if (posterToUse) {
                preview = '<div class="feed-video-poster"><img data-lazy-src="' + posterToUse + '" data-full-src="' + videoSrc + '" data-lazy-type="image" data-blur="0" alt="video preview" src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMSIgaGVpZ2h0PSIxIiB2aWV3Qm94PSIwIDAgMSAxIiBmaWxsPSJub25lIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==" style="width:100% !important;height:100% !important;object-fit:cover !important;opacity:0;transition:opacity 0.3s ease;" onerror="if(this.src&&this.src.indexOf(\'_thumb.webp\')!==-1){this.src=this.src.replace(\'_thumb.webp\',\'_thumb.jpg\');return;}this.onerror=null;this.style.display=\'none\';"></div>';
            } else {
                preview = '<video data-lazy-src="' + videoSrc + '" data-lazy-type="video" data-blur="' + effectiveBlur + '" muted playsinline preload="none" style="width:100% !important;height:100% !important;object-fit:cover !important;border-radius:16px;opacity:0;transition:opacity 0.3s ease;"></video>';
            }
        } else if (file.type === 'audio') {
            preview = '<div class="listing-icon-box"><img class="listing-icon" draggable="false" oncontextmenu="return false;" src="/static/image/feed-audio-icon.svg" alt="audio"></div>';
        } else {
            preview = '<div class="listing-icon-box"><img class="listing-icon" draggable="false" oncontextmenu="return false;" src="/static/image/feed-file-icon.svg" alt="file"></div>';
        }
        var author = '';
        if (file.owner_login && file.owner_login !== 'anonymous') {
            var avatar = (file.owner_avatar && file.owner_avatar.trim()) ? EscapeUtils.escapeHtml(file.owner_avatar) : '/static/image/favicon.svg';
            var displayName = (file.owner_display_name && file.owner_display_name.trim()) ? EscapeUtils.escapeHtml(file.owner_display_name) : EscapeUtils.escapeHtml(file.owner_login);
            var ownerHref = '/@' + encodeURIComponent(file.owner_login);
            var badgeHtml = '';
            if (file.owner_badge_icon && file.owner_badge_icon.trim()) {
                badgeHtml = '<img class="user-badge-icon" src="' + EscapeUtils.escapeHtml(file.owner_badge_icon) + '" alt="' + EscapeUtils.escapeHtml(file.owner_badge_name || '') + '" title="' + EscapeUtils.escapeHtml(file.owner_badge_name || '') + '">';
            }
            var nameSpan = '<span class="feed-card-username">' + displayName + '</span>';
            var nameContent = badgeHtml ? '<span class="badge-name-wrap">' + badgeHtml + nameSpan + '</span>' : nameSpan;
            author = '<a href="' + ownerHref + '" style="display:flex;align-items:center;gap:8px;text-decoration:none;color:inherit;"><img src="' + avatar + '" alt="avatar" class="feed-card-avatar">' + nameContent + '</a>';
        } else {
            author = '<span class="feed-card-username">Аноним</span>';
        }
        var fullTitle = file.title || 'Без названия';
        var shortCodeSafe = encodeURIComponent(file.short_code || '');
        var cardUrl = '/' + shortCodeSafe;
        var isTablet = window.innerWidth >= 481 && window.innerWidth <= 1024;
        var maxLength = isTablet ? 32 : 42;
        var titleRaw = fullTitle.length > maxLength ? fullTitle.substring(0, maxLength) + '...' : fullTitle;
        var title = EscapeUtils.escapeHtml(titleRaw);
        var fullDescription = file.description || '';
        var descriptionRaw = truncateRespectingHashtags(fullDescription, 42);
        var description = window.HashtagUtils ? HashtagUtils.renderHashtagsFromRaw(descriptionRaw) : EscapeUtils.escapeHtml(descriptionRaw);
        var views = file.views || 0;
        var voteScore = file.likes_count != null ? Number(file.likes_count) : (file.vote_score || 0);
        var commentsCount = file.comments_count || 0;
        var isAnonymousPost = String(file.owner_login || '').toLowerCase() === 'anonymous';
        var dateObj = (window.DateUtils && window.DateUtils.formatDateRelativeRu) ? window.DateUtils.formatDateRelativeRu(file.created) : { text: (new Date(file.created * 1000)).toLocaleDateString('ru-RU'), title: (new Date(file.created * 1000)).toLocaleString('ru-RU') };
        var dateStr = dateObj.text;
        var dateTitle = EscapeUtils.escapeHtml(dateObj.title || '');
        // Cards show a 42-char cut and then get emote codes swapped for <img> in place,
        // so neither the title nor the description can be recovered from textContent.
        // Any edit UI MUST pre-fill from these attributes: reading the rendered text back
        // and saving it persisted the truncation AND dropped every emote code.
        // They carry exactly what the server stores, NOT the display fallbacks — writing
        // back "Без названия" would make the placeholder the user's real title.
        var titleOriginalAttr = canEdit ? ' data-original="' + EscapeUtils.escapeHtml(String(file.title || '')) + '"' : '';
        var descOriginalAttr = canEdit ? ' data-original="' + EscapeUtils.escapeHtml(String(file.description || '')) + '"' : '';
        var moderationBadge = '';
        if (file.moderation_status === 'pending') {
            moderationBadge = '<div class="moderation-clock-badge" title="На модерации"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg></div>';
        }
        var cardParts = [];
        cardParts.push('<div class="feed-card" data-link="' + cardUrl + '" style="position:relative;">');
        cardParts.push('  <a class="feed-card-link feed-card-preview-link" href="' + cardUrl + '" tabindex="0" aria-label="Открыть пост">');
        cardParts.push('    <div class="feed-card-preview">' + preview + moderationBadge + '</div>');
        cardParts.push('  </a>');
        cardParts.push('  <div class="feed-card-info">');
        cardParts.push('    <div class="feed-card-author">' + author + '<span class="feed-card-author-date" title="' + dateTitle + '">' + dateStr + '</span></div>');
        // The description now contains real <a class="hashtag-link"> elements, so it MUST
        // stay outside the card link: <a> inside <a> is invalid HTML and the parser
        // auto-closes the outer anchor at the inner one, which dropped the stats block
        // out of the link entirely. Two sibling .feed-card-info-link anchors keep the
        // title and the stats clickable while the description sits plainly between them.
        //
        // .feed-card-body wraps all three so .feed-card-info keeps exactly TWO flex
        // children (author + body). Its `gap` and `justify-content: space-between`
        // are computed over the child count, so splitting the old single anchor into
        // three siblings directly would have added gaps and changed the card height.
        // Inner spacing now belongs to .feed-card-body (owned by the CSS agent).
        // Visual order is unchanged: author -> title -> description -> stats.
        cardParts.push('    <div class="feed-card-body">');
        cardParts.push('      <a class="feed-card-link feed-card-info-link" href="' + cardUrl + '">');
        cardParts.push('        <div class="feed-card-title"' + titleOriginalAttr + '>' + title + '</div>');
        cardParts.push('      </a>');
        cardParts.push('      <div class="feed-card-description"' + descOriginalAttr + '>' + description + '</div>');
        cardParts.push('      <a class="feed-card-link feed-card-info-link" href="' + cardUrl + '">');
        cardParts.push('      <div class="feed-card-stats">');
        cardParts.push('        <div class="feed-card-views">');
        cardParts.push('          <img src="/static/image/view-icon.svg" style="width:18px;height:18px;">');
        cardParts.push('          <span>' + formatNumber(views) + '</span>');
        cardParts.push('        </div>');
        if (!isAnonymousPost) {
            cardParts.push('        <div class="feed-card-likes">');
            cardParts.push('          <img src="/static/image/like.svg" style="width:18px;height:18px;">');
            cardParts.push('          <span>' + formatNumber(voteScore) + '</span>');
            cardParts.push('        </div>');
            cardParts.push('        <div class="feed-card-comments">');
            cardParts.push('          <img src="/static/image/comment.svg" style="width:18px;height:18px;">');
            cardParts.push('          <span>' + formatNumber(commentsCount) + '</span>');
            cardParts.push('        </div>');
        }
        if (viewerCanModeratePosts()) {
            var safeOwner = file.owner_login ? EscapeUtils.escapeHtml(file.owner_login) : '';
            cardParts.push('        <button class="feed-card-delete" data-code="' + EscapeUtils.escapeHtml(file.short_code) + '" data-owner="' + safeOwner + '" aria-label="Удалить" title="Удалить">');
            cardParts.push('          <img src="/static/image/delete-icon.svg" alt="Удалить" style="width:18px;height:18px;">');
            cardParts.push('        </button>');
        }
        cardParts.push('      </div>');
        cardParts.push('      </a>');
        cardParts.push('    </div>');
        cardParts.push('  </div>');
        cardParts.push('</div>');
        return cardParts.join('');
    }
    // truncateRespectingHashtags is exported so the second card renderer
    // (static/profile_tabs.js) reuses this exact implementation instead of
    // growing a seventh copy of the hashtag-boundary logic.
    // viewerIsCardOwner / viewerCanEditCards are exported so the edit binding in
    // static/profile_tabs.js gates on the SAME value that decides whether
    // data-original is emitted. If these ever diverge, fullOf() silently falls back
    // to the truncated textContent and the data loss returns, viewer-dependent.
    window.FeedRender = {
        renderFeedCard: renderFeedCard,
        stopAllVideos: stopAllVideos,
        formatNumber: formatNumber,
        truncateRespectingHashtags: truncateRespectingHashtags,
        viewerIsCardOwner: viewerIsCardOwner,
        viewerCanEditCards: viewerCanEditCards
    };
})();


(function () {
    var lazyImages = new Set();
    var observer = null;

    function loadMedia(element) { var actualSrc = element.dataset.lazySrc; var type = element.dataset.lazyType; var fallbackSrc = element.dataset.fullSrc; if (!actualSrc) return; if (type === 'image') { var img = new Image(); img.onload = function () { element.src = actualSrc; element.style.filter = element.dataset.blur === '1' ? 'blur(9px)' : ''; element.style.opacity = '1'; element.classList.add('lazy-loaded'); }; img.onerror = function () { if (fallbackSrc && fallbackSrc !== actualSrc) { var fallbackImg = new Image(); fallbackImg.onload = function () { element.src = fallbackSrc; element.style.filter = element.dataset.blur === '1' ? 'blur(9px)' : ''; element.style.opacity = '1'; element.classList.add('lazy-loaded'); }; fallbackImg.onerror = function () { element.style.opacity = '1'; element.classList.add('lazy-loaded'); }; fallbackImg.src = fallbackSrc; } else { element.style.opacity = '1'; element.classList.add('lazy-loaded'); } }; img.src = actualSrc; } else if (type === 'video') { var isBlurred = element.dataset.blur === '1'; element.src = actualSrc; element.style.filter = isBlurred ? 'blur(9px)' : ''; element.preload = 'metadata'; element.addEventListener('loadeddata', function () { element.style.opacity = '1'; }, { once: true }); element.classList.add('lazy-loaded'); } else if (type === 'audio') { element.src = actualSrc; element.preload = 'metadata'; element.addEventListener('loadeddata', function () { element.style.opacity = '1'; }, { once: true }); element.classList.add('lazy-loaded'); } }
    function observeElement(element) { if (!observer) { observer = new IntersectionObserver(function (entries) { entries.forEach(function (entry) { if (entry.isIntersecting) { var element = entry.target; loadMedia(element); observer.unobserve(element); lazyImages.delete(element); } }); }, { rootMargin: '200px', threshold: 0.1 }); } observer.observe(element); lazyImages.add(element); }
    function isInViewport(el) { var rect = el.getBoundingClientRect(); return rect.bottom > -200 && rect.top < (window.innerHeight || document.documentElement.clientHeight) + 200; }
    function initLazyMedia(container) { var mediaElements = container.querySelectorAll('img[data-lazy-src]:not(.lazy-loaded), video[data-lazy-src]:not(.lazy-loaded), audio[data-lazy-src]:not(.lazy-loaded)'); var newElements = []; Array.prototype.forEach.call(mediaElements, function (element) { if (!lazyImages.has(element)) { observeElement(element); newElements.push(element); } }); if (newElements.length) { requestAnimationFrame(function () { newElements.forEach(function (el) { if (!el.classList.contains('lazy-loaded') && isInViewport(el)) { loadMedia(el); if (observer) observer.unobserve(el); lazyImages.delete(el); } }); }); } }
    function createLazyImage(src, blur, alt) { var img = document.createElement('img'); img.alt = alt || 'preview'; img.className = 'lazy-image'; img.dataset.lazySrc = src; img.dataset.lazyType = 'image'; img.dataset.blur = blur || '0'; img.style.cssText = 'width:100% !important;height:100% !important;object-fit:cover !important;opacity:0;transition:opacity 0.3s ease;'; img.src = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMSIgaGVpZ2h0PSIxIiB2aWV3Qm94PSIwIDAgMSAxIiBmaWxsPSJub25lIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg=='; img.addEventListener('load', function () { if (img.classList.contains('lazy-loaded')) { img.style.opacity = '1'; } }); return img; }
    function createLazyVideo(src, blur) { var video = document.createElement('video'); video.muted = true; video.playsInline = true; video.preload = 'none'; video.dataset.lazySrc = src; video.dataset.lazyType = 'video'; video.dataset.blur = blur || '0'; video.style.cssText = 'width:100% !important;height:100% !important;object-fit:cover !important;border-radius:16px;opacity:0;transition:opacity 0.3s ease;'; video.addEventListener('loadeddata', function () { video.style.opacity = '1'; }); return video; }
    function createLazyAudio(src) { var audio = document.createElement('audio'); audio.preload = 'none'; audio.controls = true; audio.dataset.lazySrc = src; audio.dataset.lazyType = 'audio'; audio.style.cssText = 'width:90%;height:40px;opacity:0;transition:opacity 0.3s ease;'; audio.addEventListener('loadeddata', function () { audio.style.opacity = '1'; }); return audio; }
    function cleanup() { if (observer) { lazyImages.forEach(function (element) { observer.unobserve(element); }); lazyImages.clear(); observer.disconnect(); observer = null; } }
    function prefetchNext() { var visibleImages = document.querySelectorAll('img[data-lazy-src]:not(.lazy-loaded)'); var nextBatch = Array.prototype.slice.call(visibleImages, 0, 3); nextBatch.forEach(function (img) { if (img.dataset.lazySrc && img.dataset.lazyType === 'image') { var preloadImg = new Image(); preloadImg.src = img.dataset.lazySrc; } }); }
    window.addEventListener('pagehide', cleanup);
    window.addEventListener('pageshow', function (e) { if (e.persisted && observer === null) { var grid = document.getElementById('profile-files-grid') || document.getElementById('feed-grid'); if (grid) initLazyMedia(grid); } });
    window.FeedLazy = { init: initLazyMedia, createImage: createLazyImage, createVideo: createLazyVideo, createAudio: createLazyAudio, cleanup: cleanup, prefetchNext: prefetchNext };
})();


(function () {
    var _abortCtrl = null;
    function loadFeed(reset) {
        var st = window.FeedState.get();
        if (st.isLoading && !reset) return;
        if (reset) {
            if (_abortCtrl) { try { _abortCtrl.abort(); } catch (e) { } }
            window.FeedRender.stopAllVideos();
            window.FeedState.resetPagination();
            if (st.grid) st.grid.innerHTML = '';
            if (st.empty) st.empty.style.display = 'none';
        }
        if (!st.hasMore) return;
        st.isLoading = true;
        if (st.loadMoreBtn) { st.loadMoreBtn.disabled = true; st.loadMoreBtn.textContent = 'Загрузка...'; }
        var params = new URLSearchParams();
        params.append('sort', st.currentSort);
        params.append('type', st.currentType);
        if (st.currentSort !== 'new') params.append('time', st.currentTime);
        if (st.cursor) {
            params.append('cursor', st.cursor);
        } else {
            params.append('offset', st.offset);
        }
        params.append('limit', st.limit);
        if (st.currentTag) params.append('tag', st.currentTag);
        _abortCtrl = new AbortController();
        var signal = _abortCtrl.signal;
        fetch('/api/feed?' + params.toString(), { signal: signal })
            .then(function (res) {
                if (!res.ok) throw new Error('feed HTTP ' + res.status);
                return res.json();
            })
            .then(function (data) {
                // Require a real files array before mutating pagination — an error envelope
                // (e.g. {"error": ...} with status 200) must NOT be rendered as an empty feed
                // nor permanently disable pagination via hasMore=false.
                if (!data || !Array.isArray(data.files)) throw new Error('feed response missing files');
                var files = data.files;
                var newHash = data.feed_hash || null;
                if (reset) {
                    var sameHash = newHash && st.lastFeedHash && newHash === st.lastFeedHash;
                    if (!sameHash) {
                        st.loadedCodes.clear();
                    }
                    if (newHash) st.lastFeedHash = newHash;
                }
                if (typeof data.has_more === 'boolean') {
                    st.hasMore = data.has_more;
                } else if (files.length < st.limit) {
                    st.hasMore = false;
                }
                if (files.length > 0) {
                    files.forEach(function (file) {
                        if (st.hideNsfw && file.blur === '1') {
                            st.loadedCodes.add(file.short_code);
                            return;
                        }
                        if (!st.loadedCodes.has(file.short_code)) {
                            try {
                                var frag = EscapeUtils.htmlToNode(window.FeedRender.renderFeedCard(file));
                                if (window.EmotePicker && window.EmotePicker.loaded) {
                                    frag.querySelectorAll('.feed-card-title, .feed-card-description').forEach(function (el) {
                                        EmotePicker.renderInPlace(el);
                                    });
                                }
                                st.grid.appendChild(frag);
                            } catch (e) {
                                try {
                                    var range = document.createRange();
                                    range.selectNode(document.body);
                                    var frag2 = range.createContextualFragment(window.FeedRender.renderFeedCard(file));
                                    if (window.EmotePicker && window.EmotePicker.loaded) {
                                        frag2.querySelectorAll('.feed-card-title, .feed-card-description').forEach(function (el) {
                                            EmotePicker.renderInPlace(el);
                                        });
                                    }
                                    st.grid.appendChild(frag2);
                                } catch (e2) {
                                    var fallback = document.createElement('div');
                                    fallback.className = 'feed-card feed-card-fallback';
                                    fallback.textContent = (file.title || 'Без названия');
                                    st.grid.appendChild(fallback);
                                }
                            }

                            st.loadedCodes.add(file.short_code);
                        }
                    });
                    if (window.FeedLazy) { window.FeedLazy.init(st.grid); }
                    st.cursor = data.cursor || null;
                    if (typeof data.next_offset === 'number' && !isNaN(data.next_offset)) {
                        st.offset = data.next_offset;
                    } else {
                        st.offset += files.length;
                    }
                } else if (st.offset === 0) {
                    if (st.empty) {
                        // Сервер отличает «по такому тегу ничего нет» от «такого
                        // тега не бывает»; без этой ветки обе ситуации выглядели
                        // для пользователя одинаково пустой лентой.
                        st.empty.textContent = data && data.invalid_tag
                            ? 'Такого тега не существует'
                            : 'Нет файлов для отображения';
                        st.empty.style.display = 'block';
                    }
                }
                if (st.loadMoreBtn) { st.loadMoreBtn.style.display = st.hasMore ? 'block' : 'none'; }
            })
            .catch(function (err) {
                if (err && err.name === 'AbortError') return;
                console.error('Ошибка загрузки ленты:', err);
                // Surface the failure so it is distinguishable from a genuinely empty feed.
                // hasMore is left untouched above, so the load-more button and infinite scroll retry.
                if (window.Notify && typeof window.Notify.show === 'function') {
                    window.Notify.show('error', 'Не удалось загрузить ленту. Попробуйте ещё раз.');
                }
            })
            .finally(function () { st.isLoading = false; if (st.loadMoreBtn) { st.loadMoreBtn.disabled = false; st.loadMoreBtn.textContent = 'Загрузить ещё'; } });
    }
    window.FeedLoad = { loadFeed: loadFeed };
})();

document.addEventListener('DOMContentLoaded', function () {
    var channelId = document.body && document.body.getAttribute('data-7tv-channel');
    if (!channelId || !window.EmotePicker) return;
    EmotePicker.init(channelId);
    document.addEventListener('emotes-ready', function () {
        var st = window.FeedState && window.FeedState.get ? window.FeedState.get() : null;
        if (!st || !st.grid) return;
        st.grid.querySelectorAll('.feed-card-title, .feed-card-description').forEach(function (el) {
            EmotePicker.renderInPlace(el);
        });
    });
});


(function () {
    var modalEl = null;
    var modalOverlay = null;
    var isModalOpen = false;
    var pageBaseUrl = window.location.pathname + window.location.search + window.location.hash;

    // Named holder for the shared page-scroll lock (see window.lockScroll in
    // static/js/header.js). The name is what stops a bare unlockScroll() from
    // anywhere else on the page — a closing dropdown, a stray document click —
    // from releasing the freeze while this modal is still open. Only
    // closePreviewModal below, passing the same name, can release it.
    var SCROLL_LOCK_NAME = 'feed-preview-modal';

    // Fallback for the case where header.js did not load. It installs the SAME
    // implementation header.js defines rather than a second, divergent freeze —
    // the old inline fallback set `modal-open` with no counter at all, which is
    // exactly the state that made a later lockScroll() a silent no-op. When
    // header.js is present this is a no-op and window.lockScroll is untouched.
    function ensureScrollLock() {
        if (typeof window.lockScroll === 'function' && typeof window.unlockScroll === 'function') return;

        var savedScrollY = 0;
        var anonDepth = 0;
        var named = Object.create(null);
        var namedCount = 0;
        var holders = function () { return anonDepth + namedCount; };

        window.lockScroll = function (name) {
            var was = holders();
            if (name) {
                if (named[name]) return;
                named[name] = true;
                namedCount += 1;
            } else {
                anonDepth += 1;
            }
            if (was !== 0) return;
            savedScrollY = window.scrollY || window.pageYOffset || 0;
            if (window.innerWidth - document.documentElement.clientWidth > 0) {
                document.documentElement.setAttribute('data-scroll-lock-gutter', '');
            }
            document.body.style.position = 'fixed';
            document.body.style.top = '-' + savedScrollY + 'px';
            document.body.style.left = '0';
            document.body.style.right = '0';
            document.body.classList.add('modal-open');
        };

        window.unlockScroll = function (name) {
            if (name) {
                if (!named[name]) return;
                delete named[name];
                namedCount -= 1;
            } else {
                if (anonDepth === 0) return;
                anonDepth -= 1;
            }
            if (holders() !== 0) return;
            document.body.style.position = '';
            document.body.style.top = '';
            document.body.style.left = '';
            document.body.style.right = '';
            document.body.classList.remove('modal-open');
            document.documentElement.removeAttribute('data-scroll-lock-gutter');
            window.scrollTo(0, savedScrollY);
        };

        window.isScrollLocked = function () { return holders() > 0; };
        window.__scrollLockDepth = function () { return holders(); };
    }

    var PREVIEW_CACHE_MAX = 24;
    // Bounded LRU: each entry is a full embed HTML document, so an unbounded object would
    // grow one document per hovered card for the lifetime of the page. Map preserves insertion
    // order, so the oldest key is evicted first and a touched key is moved to the end.
    window._previewHtmlCache = (window._previewHtmlCache instanceof Map) ? window._previewHtmlCache : new Map();
    var prefetchQueue = new Set();
    // Bumped by previewCacheEvict. A fetch already in flight when a post changes must
    // NOT write its response back into the cache afterwards — that would resurrect
    // exactly the pre-edit HTML the eviction just removed.
    var previewCacheGen = new Map();
    // Bounded the same way as the HTML cache, and larger than it, so a generation can
    // never be dropped while its cache entry is still live. A generation only has to
    // outlive the in-flight fetches for that code, which is far shorter than 64 evictions.
    var PREVIEW_GEN_MAX = 64;

    function previewCacheGeneration(code) {
        return previewCacheGen.get(code) || 0;
    }

    function bumpPreviewCacheGeneration(code) {
        var next = previewCacheGeneration(code) + 1;
        previewCacheGen.delete(code);
        previewCacheGen.set(code, next);
        while (previewCacheGen.size > PREVIEW_GEN_MAX) {
            previewCacheGen.delete(previewCacheGen.keys().next().value);
        }
    }

    function previewCacheGet(code) {
        var cache = window._previewHtmlCache;
        if (!cache.has(code)) return null;
        var html = cache.get(code);
        cache.delete(code);
        cache.set(code, html);
        return html;
    }

    function previewCacheSet(code, html) {
        var cache = window._previewHtmlCache;
        if (cache.has(code)) cache.delete(code);
        cache.set(code, html);
        while (cache.size > PREVIEW_CACHE_MAX) {
            cache.delete(cache.keys().next().value);
        }
    }

    function prefetchPreview(code) {
        if (!code || window._previewHtmlCache.has(code) || prefetchQueue.has(code)) {
            return;
        }
        prefetchQueue.add(code);
        var gen = previewCacheGeneration(code);
        fetch('/' + encodeURIComponent(code) + '?embed=1')
            .then(function (response) {
                if (response.ok) return response.text();
                throw new Error('Fetch failed');
            })
            .then(function (html) {
                if (previewCacheGeneration(code) === gen) previewCacheSet(code, html);
                prefetchQueue.delete(code);
            })
            .catch(function () {
                prefetchQueue.delete(code);
            });
    }

    var modalBody = null;
    var activeIframes = new Map();
    // The modal holds exactly ONE post at a time. navInFlight guards the async
    // "extend the listing, then jump" path so a key-repeat cannot queue two loads.
    var navInFlight = false;
    // Module scope, NOT closure-local: closePreviewModal has to be able to cancel a
    // pending load-more. An observer left running past a close fires against whatever
    // post is mounted by then and silently navigates away from it.
    var navObserver = null;
    var navTimeoutId = null;

    var lastActiveCode = '';
    var lastFocusedBeforeModal = null;

    // Host-owned nav plates. See bindModalControls() below. #preview-close needs no
    // module handle — nothing outside its own click listener ever touches it.
    var navPrevBtn = null;
    var navNextBtn = null;
    var modalControlsBound = false;

    function cancelPendingNavigation() {
        if (navObserver) {
            try { navObserver.disconnect(); } catch (e) { }
            navObserver = null;
        }
        if (navTimeoutId) {
            clearTimeout(navTimeoutId);
            navTimeoutId = null;
        }
        navInFlight = false;
    }

    // The embed iframe is srcdoc (or a same-origin /{code}?embed=1 fallback), so its
    // document inherits THIS origin. Target it explicitly instead of '*': there is no
    // legitimate cross-origin recipient, and '*' would hand the message to whatever
    // document happens to occupy the frame.
    function postToPostFrame(code, message) {
        var entry = activeIframes.get(code);
        if (!entry || !entry.iframe) return;
        try {
            var win = entry.iframe.contentWindow;
            if (!win) return;
            win.postMessage(message, window.location.origin);
        } catch (_) { }
    }

    function playMedia(code) { postToPostFrame(code, { action: 'playMedia' }); }
    function pauseMedia(code) { postToPostFrame(code, { action: 'pauseMedia' }); }

    // The plates and the close button live in THIS document (#post-preview-modal in
    // feed.html / profile.html), so availability is a direct DOM write — no
    // postMessage round-trip, no readiness handshake, no grace timeout. Sender and
    // receiver are the same document.
    //
    // A real <button> honours [disabled]: the click listener does not fire and the
    // control drops out of the tab order. That is necessary but NOT sufficient — a
    // disabled button still wins hit-testing and swallows the click outright, which
    // is why .post-nav-plate[disabled] also carries pointer-events:none in feed.css.
    function setPlateEnabled(btn, enabled) {
        if (!btn) return;
        if (enabled) btn.removeAttribute('disabled');
        else btn.setAttribute('disabled', '');
    }

    // Single source of truth for "which plate is live". hasNext stays true while a
    // FURTHER PAGE can still be loaded — keying it to the current list length alone
    // would kill the plate one post early. An empty/unknown code disables both.
    function updateNavAvailability(code) {
        var hasPrev = false;
        var hasNext = false;
        if (code) {
            var codes = getPreviewPostCodes();
            var i = codes.indexOf(code);
            if (i !== -1) {
                hasPrev = i > 0;
                hasNext = i < codes.length - 1 || listingHasMore();
            }
        }
        setPlateEnabled(navPrevBtn, hasPrev);
        setPlateEnabled(navNextBtn, hasNext);
    }

    // Bound lazily from openPreviewModal rather than from init(): init() only runs on
    // the feed page, while the profile page reaches the modal through its own branch.
    // openPreviewModal is the one seam both pages share. The shell is static markup,
    // so a single binding is enough.
    function bindModalControls() {
        if (modalControlsBound || !modalEl) return;
        navPrevBtn = modalEl.querySelector('#post-nav-prev');
        navNextBtn = modalEl.querySelector('#post-nav-next');
        var closeBtn = modalEl.querySelector('#preview-close');
        if (navPrevBtn) navPrevBtn.addEventListener('click', function () { navigatePost(-1); });
        if (navNextBtn) navNextBtn.addEventListener('click', function () { navigatePost(1); });
        if (closeBtn) closeBtn.addEventListener('click', function () { closePreviewModal(false); });
        modalControlsBound = true;
    }

    function createIframeContainer(code) {
        var container = document.createElement('div');
        container.className = 'feed-iframe-container';
        container.setAttribute('data-code', code);
        
        var iframe = document.createElement('iframe');
        iframe.src = 'about:blank';
        iframe.frameBorder = '0';
        iframe.allowFullscreen = true;
        
        iframe.addEventListener('load', function() {
            // Media starts only for the post the modal is currently showing. Comparing
            // against lastActiveCode (not window.location.pathname) keeps this correct
            // while a navigation is mid-flight and the URL has not been rewritten yet.
            if (code !== lastActiveCode) return;
            playMedia(code);
        });
        container.appendChild(iframe);
        activeIframes.set(code, { container: container, iframe: iframe });
        
        return { container: container, iframe: iframe };
    }

    // Проявляем (fade-in) iframe только ПОСЛЕ того, как его документ
    // отрендерился, иначе пост виден «наполовину» — контент проявляется во
    // время загрузки. Ждём событие load самого iframe и подстраховываемся
    // таймаутом, чтобы iframe не остался невидимым, если load по какой-то
    // причине не сработает.
    function revealWhenReady(iframe) {
        if (!iframe || iframe.classList.contains('loaded')) return;
        var revealed = false;
        var reveal = function () {
            if (revealed) return;
            revealed = true;
            iframe.classList.add('loaded');
        };
        var onLoad = function () {
            // Свежесозданный iframe сначала отдаёт load для about:blank —
            // его пропускаем, ждём load уже с реальным контентом (srcdoc/src).
            try {
                if (iframe.contentWindow &&
                    iframe.contentWindow.location &&
                    iframe.contentWindow.location.href === 'about:blank') {
                    return;
                }
            } catch (_) {
                // Кросс-доменный доступ заблокирован => это уже не about:blank.
            }
            iframe.removeEventListener('load', onLoad);
            reveal();
        };
        iframe.addEventListener('load', onLoad);
        // Фолбэк: если load не пришёл за 1.2с — показываем всё равно.
        setTimeout(reveal, 1200);
    }

    function loadIframeContent(code, iframe) {
        var cachedHtml = previewCacheGet(code);
        if (cachedHtml) {
            revealWhenReady(iframe);
            iframe.srcdoc = cachedHtml;
        } else {
            var gen = previewCacheGeneration(code);
            fetch('/' + encodeURIComponent(code) + '?embed=1')
                .then(function(res) { if (res.ok) return res.text(); throw new Error('Failed'); })
                .then(function(html) {
                    if (previewCacheGeneration(code) === gen) previewCacheSet(code, html);
                    if (document.body.contains(iframe)) {
                        revealWhenReady(iframe);
                        iframe.srcdoc = html;
                    }
                })
                .catch(function() {
                    if (document.body.contains(iframe)) {
                        revealWhenReady(iframe);
                        iframe.src = '/' + encodeURIComponent(code) + '?embed=1';
                    }
                });
        }
    }

    // Best-effort Tab containment. The post itself lives in a separate document
    // inside the iframe, so once focus crosses the frame boundary the browser owns
    // the tab order and this handler stops seeing the keystrokes. It keeps focus off
    // the page BEHIND the modal, which is what the dialog semantics promise.
    // The nav plates and #preview-close are inside modalEl, so they are collected
    // here too; `button:not([disabled])` is what drops a dead plate from the cycle.
    // The offsetParent filter drops anything CSS has hidden: while the in-post
    // lightbox or edit modal is open the three host controls go display:none (see
    // the .iframe-pinned rule in feed.css), and the browser skips them in the real
    // tab order. Without the filter #preview-close would still be picked as `last`,
    // document.activeElement could never equal an unfocusable node, and the wrap
    // round would silently stop working.
    function trapModalFocus(e) {
        if (e.key !== 'Tab' || !isModalOpen || !modalEl) return;
        var all = modalEl.querySelectorAll('a[href], button:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])');
        var focusables = [];
        for (var i = 0; i < all.length; i++) {
            if (all[i].offsetParent !== null) focusables.push(all[i]);
        }
        if (!focusables.length) return;
        var first = focusables[0];
        var last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
        }
    }

    function isDesktopPreview() {
        // Модалка-превью показывается только на настоящих ПК с мышью.
        // На тач-устройствах (планшет/телефон) её быть не должно — даже когда
        // браузер включает "десктопный режим" и отдаёт широкий viewport.

        // iPad/iPhone в "десктопном режиме" маскируется под Mac (десктопный UA
        // и широкий viewport), но выдаёт себя большим maxTouchPoints на
        // платформе MacIntel/iPad. Настоящий Mac (в т.ч. с мышью) даёт 0, а
        // сенсорные ноутбуки на Windows сюда не попадают (у них не MacIntel).
        try {
            if ((navigator.maxTouchPoints || 0) > 1 &&
                /MacIntel|iPad|iPhone|iPod/.test(navigator.platform || '')) {
                return false;
            }
        } catch (e) { }

        // Основной сигнал: настоящий ПК с мышью. pointer/hover отражают
        // физический способ ввода и, в отличие от window.innerWidth, шириной
        // экрана не подделываются. Сенсорные ноутбуки (мышь + тач) остаются
        // десктопом — у них основной указатель "fine".
        try {
            if (window.matchMedia &&
                !window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
                return false;
            }
        } catch (e) { }
        return window.innerWidth > 768;
    }

    function openPreviewModal(code, pushHistory) {
        if (!code) return;
        // Страховка: даже если сюда как-то попал вызов на тач-устройстве
        // (например, из истории браузера) — модалку не открываем.
        if (!isDesktopPreview()) return;
        var wasAlreadyOpen = isModalOpen;
        // Only the OPENING capture is the one worth restoring. Recapturing on every
        // in-modal navigation would overwrite it with the iframe itself, and closing
        // would then "restore" focus to a node that no longer exists.
        if (!wasAlreadyOpen) {
            lastFocusedBeforeModal = document.activeElement || null;
        }
        isModalOpen = true;

        if (!modalEl) {
            modalEl = document.getElementById('post-preview-modal');
        }
        bindModalControls();

        if (modalEl && !modalBody) {
            modalOverlay = modalEl.querySelector('.post-preview-modal-overlay');
            modalBody = modalEl.querySelector('#post-preview-modal-body');

            if (modalOverlay) {
                modalOverlay.addEventListener('touchmove', function(e) {
                    e.preventDefault();
                }, { passive: false });
            }
        }
        // The shell is missing: nothing opened, so do not leave the "open" flag set —
        // that phantom state would make Escape and the nav plates act on nothing.
        if (!modalEl || !modalBody) {
            isModalOpen = wasAlreadyOpen;
            return;
        }

        // Deliberately NO "already showing this code, skip" short-circuit. Re-opening the
        // mounted code is the ONLY way to force a re-render: the embed lives in
        // about:srcdoc, where reload() just replays the same string, so
        // previewCacheEvict(code) + openPreviewModal(code, true) is how an edit or an
        // album reorder refreshes itself. Skipping the remount would silently no-op it.
        if (wasAlreadyOpen && lastActiveCode) pauseMedia(lastActiveCode);

        modalBody.innerHTML = '';
        modalBody.scrollTop = 0;
        activeIframes.clear();
        lastActiveCode = code;

        var els = createIframeContainer(code);
        modalBody.appendChild(els.container);
        loadIframeContent(code, els.iframe);

        // Direct DOM write in this same document, so the plates are already correct
        // when the modal paints — nothing waits on the embed to load and answer.
        updateNavAvailability(code);

        modalEl.classList.remove('hidden');
        if (!wasAlreadyOpen) {
            document.addEventListener('keydown', trapModalFocus, true);
        }
        // Move focus into the dialog so Tab starts inside it rather than walking the
        // feed behind the overlay. Best-effort: the iframe may hand focus to its own
        // document once the embed document finishes loading.
        try { els.iframe.focus(); } catch (e) { }

        ensureScrollLock();
        window.lockScroll(SCROLL_LOCK_NAME);

        if (pushHistory !== false) {
            if (wasAlreadyOpen) {
                history.replaceState({ modalOpen: true, shortCode: code }, '', '/' + code);
            } else {
                history.pushState({ modalOpen: true, shortCode: code }, '', '/' + code);
            }
        }
    }

    function closePreviewModal(fromHistory) {
        if (!modalEl) {
            modalEl = document.getElementById('post-preview-modal');
        }
        if (!modalEl) return;
        isModalOpen = false;
        // Must disconnect, not just drop the flag: a live observer would still fire on
        // the next feed append and navigate relative to whatever post is mounted then.
        cancelPendingNavigation();
        document.removeEventListener('keydown', trapModalFocus, true);

        if (lastActiveCode) pauseMedia(lastActiveCode);

        if (modalBody) {
            modalBody.innerHTML = '';
        }
        activeIframes.clear();
        lastActiveCode = '';
        // Park both plates disabled. The shell is reused for the next open, and a
        // stale enabled plate would briefly offer a jump relative to no mounted post.
        // Runs BEFORE the focus restore below: disabling the element that currently
        // holds focus drops focus to <body>, which the restore then corrects.
        updateNavAvailability('');

        modalEl.classList.add('hidden');

        ensureScrollLock();
        window.unlockScroll(SCROLL_LOCK_NAME);

        // Restore focus to whatever opened the modal, but only if that node is still in
        // the document — the card may have been removed (deleted post) while open.
        // Runs AFTER the scroll unlock, and asks the browser not to scroll on focus, so
        // restoring focus cannot fight the scroll position just handed back.
        var toRestore = lastFocusedBeforeModal;
        lastFocusedBeforeModal = null;
        if (toRestore && typeof toRestore.focus === 'function' && document.contains(toRestore)) {
            try { toRestore.focus({ preventScroll: true }); } catch (e) { }
        }

        if (fromHistory !== true) {
            if (history.state && history.state.modalOpen) {
                history.back();
            } else {
                history.replaceState(null, '', pageBaseUrl);
            }
        }
    }

    function previewGrid() {
        return document.getElementById('profile-files-grid') || document.getElementById('feed-grid');
    }

    // Single source of truth for "which post is at which position". Codes are read in
    // DOM order straight off the cards, in the SAME encoded form the click handler and
    // the history entries use, so indexOf(lastActiveCode) cannot miss on encoding.
    function getPreviewPostCodes() {
        var grid = previewGrid();
        if (!grid) return [];
        var cards = grid.querySelectorAll('.feed-card');
        var codes = [];
        for (var i = 0; i < cards.length; i++) {
            var dataLink = cards[i].getAttribute('data-link');
            if (!dataLink) continue;
            var code = dataLink.replace(/^\//, '');
            if (code) codes.push(code);
        }
        return codes;
    }

    // Matched by iteration rather than by building a selector string: a code containing
    // a quote would break querySelector (and a crafted one could alter the selector).
    function findCardByCode(code) {
        if (!code) return null;
        var grid = previewGrid();
        var cards = (grid || document).querySelectorAll('.feed-card');
        for (var i = 0; i < cards.length; i++) {
            var dataLink = cards[i].getAttribute('data-link');
            if (dataLink && dataLink.replace(/^\//, '') === code) return cards[i];
        }
        return null;
    }

    // Can the listing still grow? Single source of truth for both the load-more decision
    // and the hasNext flag handed to the nav plates.
    function listingHasMore() {
        if (document.getElementById('profile-files-grid')) {
            return window.__profile_has_more !== false;
        }
        var fst = window.FeedState && window.FeedState.get ? window.FeedState.get() : null;
        return !fst || fst.hasMore !== false;
    }

    // Shared by BOTH grids (feed and profile). Previously duplicated byte-for-byte in two
    // places; the hashtag/author guards and the description-band fallback below are subtle
    // enough that the two copies must not be allowed to drift.
    function handleCardActivation(e) {
        try {
            if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) {
                return;
            }

            var linkEl = e.target.closest ? e.target.closest('a') : null;
            // The description sits BETWEEN the card's two anchors: a hashtag <a> cannot
            // legally nest inside the card <a>, so it was lifted out from between them.
            // That leaves a band belonging to no anchor — and .feed-card-description has
            // min-height: 24px, so the band exists on EVERY card, description or not.
            // Without this fallback it is an inert dead zone: nothing happens on desktop,
            // and on touch the post is unreachable from that region entirely, because the
            // native href was the only thing that ever opened it there.
            var bodyEl = linkEl ? null : (e.target.closest ? e.target.closest('.feed-card-body') : null);
            if (!linkEl && !bodyEl) return;

            // LOAD-BEARING: hashtags are real <a class="hashtag hashtag-link"> inside
            // .feed-card-description. Without this guard a tag click would be swallowed
            // into the preview modal instead of navigating to /feed?tag=.
            if (linkEl && (linkEl.closest('.feed-card-author') || linkEl.classList.contains('hashtag-link'))) {
                return;
            }

            var card = (linkEl || bodyEl).closest('.feed-card');
            if (!card) return;

            // No anchor => the click came from the description band, which always opens
            // the card. Any other anchor keeps its own native behaviour.
            var opensCard = !linkEl ||
                linkEl.classList.contains('feed-card-preview-link') ||
                linkEl.classList.contains('feed-card-info-link');
            if (!opensCard) return;

            var shortUrl = card.getAttribute('data-link');
            var code = shortUrl ? shortUrl.replace('/', '') : '';
            if (!code) return;

            if (isDesktopPreview()) {
                e.preventDefault();
                openPreviewModal(code);
            } else if (!linkEl) {
                // Touch: the anchors still navigate natively, but this band has none, so
                // without an explicit navigation nothing happens at all. Restoring it in
                // JS costs nothing here — the cards are themselves rendered by
                // renderFeedCard from /api/feed, so there is no no-JS listing to preserve.
                e.preventDefault();
                window.location.href = shortUrl;
            }
        } catch (err) {
            console.error('Error handling card click:', err);
        }
    }

    // The listing ran out in the requested direction: extend it, then land on the post
    // that appears. navInFlight is cleared on EVERY exit (observer fired, timeout, or an
    // early bail), otherwise a listing that never grows would wedge navigation for good.
    function loadMoreThenNavigate(direction) {
        // Never leave two observers on the grid; also resets navInFlight, which is
        // re-armed below only once this call is actually going to wait for something.
        cancelPendingNavigation();

        var grid = previewGrid();
        if (!grid || !listingHasMore()) {
            // The plate the user just used is dead. Say so, so it stops offering itself.
            updateNavAvailability(lastActiveCode);
            return;
        }

        // Anchor to the post that asked for this. If the modal closes, or the user opens
        // a different post before the page grows, resolving "next" against whatever is
        // mounted THEN would silently navigate away from the post they just chose.
        var anchorCode = lastActiveCode;
        var isProfile = !!document.getElementById('profile-files-grid');

        navInFlight = true;
        navObserver = new MutationObserver(function() {
            cancelPendingNavigation();
            if (!isModalOpen || lastActiveCode !== anchorCode) return;

            var codes = getPreviewPostCodes();
            var i = codes.indexOf(anchorCode);
            var target = i === -1 ? -1 : i + direction;
            if (i === -1 || target < 0 || target >= codes.length) {
                updateNavAvailability(anchorCode);
                return;
            }
            openPreviewModal(codes[target], true);
        });

        navTimeoutId = setTimeout(function() {
            cancelPendingNavigation();
            if (isModalOpen && lastActiveCode === anchorCode) updateNavAvailability(anchorCode);
        }, 3000);

        navObserver.observe(grid, { childList: true });

        if (isProfile) {
            if (typeof window.profileLoadMore === 'function') {
                window.profileLoadMore();
            } else {
                window.dispatchEvent(new Event('scroll'));
            }
        } else {
            if (window.FeedLoad && typeof window.FeedLoad.loadFeed === 'function') {
                window.FeedLoad.loadFeed(false);
            }
        }
    }

    // direction: +1 next, -1 previous. openPreviewModal(code, true) replaces the history
    // entry rather than pushing one, so Back closes the modal instead of walking back
    // through every post the user paged past.
    function navigatePost(direction) {
        if (!isModalOpen || navInFlight) return;
        var codes = getPreviewPostCodes();
        if (!codes.length) return;
        var i = codes.indexOf(lastActiveCode);
        if (i === -1) return;
        var target = i + direction;
        if (target < 0) return;
        if (target >= codes.length) {
            // loadMoreThenNavigate owns navInFlight — it alone knows whether this call
            // actually ends up waiting on anything.
            loadMoreThenNavigate(direction);
            return;
        }
        openPreviewModal(codes[target], true);
    }

    // Origin alone is not enough: ANY same-origin document (another frame, a popup we
    // opened) passes that check. Require the message to come from the window of the
    // iframe this modal actually mounted.
    function isFromMountedPostFrame(source) {
        if (!source) return false;
        var match = false;
        activeIframes.forEach(function(entry) {
            if (match || !entry || !entry.iframe) return;
            try {
                // A detached/torn-down iframe yields null here rather than throwing,
                // but the guard is cheap and this must never break the handler.
                if (entry.iframe.contentWindow === source) match = true;
            } catch (_) { }
        });
        return match;
    }

    window.addEventListener('message', function(e) {
        if (e.origin !== window.location.origin) return;
        if (!isModalOpen) return;
        if (!isFromMountedPostFrame(e.source)) return;

        var action = e.data && e.data.action;
        if (!action) return;

        // There is deliberately no 'resize' branch. The embed used to report its
        // CONTENT height and this handler wrote it straight onto the container's
        // inline style — which is precisely why the dialog rendered as a ~505px
        // strip on a 1080px screen and ran 400px off the bottom of an 800px one:
        // the post decided the size, not the viewport. The dialog is now sized
        // from the viewport in feed.css and the sender in preview.html is gone,
        // so the message no longer exists in either direction.
        if (action === 'loadNextPost') {
            navigatePost(1);
        } else if (action === 'loadPrevPost') {
            navigatePost(-1);
        }
    });

    // _previewHtmlCache is a bounded LRU Map (see PREVIEW_CACHE_MAX above), so .delete
    // is the right primitive — but it is reachable as a plain window global, so the
    // shape is verified rather than assumed.
    function previewCacheEvict(code) {
        if (!code) return;
        try {
            var cache = window._previewHtmlCache;
            if (cache && typeof cache.delete === 'function') {
                cache.delete(code);
            } else if (cache && typeof cache === 'object') {
                delete cache[code];
            }
        } catch (e) { }
        try {
            prefetchQueue.delete(code);
            bumpPreviewCacheGeneration(code);
        } catch (e) { }
    }

    // Called from inside the embed iframe after the post is deleted there. The card must
    // go now (this document survives the delete), and the sessionStorage pair is the
    // handshake for the case where the feed is re-entered by a full navigation instead.
    function onPostDeleted(code) {
        if (!code) return;
        try {
            sessionStorage.setItem('deleted_code', code);
            // The reader requires BOTH keys and uses feed_reload's timestamp as the
            // freshness window; writing only deleted_code would leave it stranded.
            sessionStorage.setItem('feed_reload', String(Date.now()));
        } catch (e) { }
        previewCacheEvict(code);
        var card = findCardByCode(code);
        if (card && card.parentNode) card.parentNode.removeChild(card);
        closePreviewModal(false);
    }

    window.openPreviewModal = openPreviewModal;
    window.closePreviewModal = closePreviewModal;
    // Exported because both callers live inside the embed iframe, a separate document.
    window.previewCacheEvict = previewCacheEvict;
    window.onPostDeleted = onPostDeleted;
    window.findFeedCardByCode = findCardByCode;
    // Exported for the profile grid, whose listener is bound outside this IIFE.
    window.handleFeedCardActivation = handleCardActivation;

    window.addEventListener('popstate', function (e) {
        if (e.state && e.state.modalOpen) {
            openPreviewModal(e.state.shortCode, false);
        } else {
            if (isModalOpen) {
                closePreviewModal(true);
            }
        }
    });

    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && isModalOpen) {
            closePreviewModal(false);
        }
    });

    document.addEventListener('mouseover', function (e) {
        var card = e.target.closest('.feed-card');
        if (card) {
            var shortUrl = card.getAttribute('data-link');
            var code = shortUrl ? shortUrl.replace('/', '') : '';
            if (code) {
                prefetchPreview(code);
            }
        }
    });

    function init() {
        var st = window.FeedState.get();
        if (st.loadMoreBtn) { st.loadMoreBtn.addEventListener('click', function () { window.FeedLoad.loadFeed(false); }); }

        modalEl = document.getElementById('post-preview-modal');
        if (modalEl) {
            // #preview-close and the two nav plates are bound by bindModalControls(),
            // which openPreviewModal calls — that seam is shared with the profile page,
            // where this init() never runs.
            modalOverlay = modalEl.querySelector('.post-preview-modal-overlay');

            if (modalOverlay) {
                attachOverlayCloseGuard(modalOverlay, function () {
                    closePreviewModal(false);
                });
            }
        }

        var feedTooltipEl = null;
        var activeTooltipTarget = null;
        var tooltipWidth = 0;
        var tooltipHeight = 0;

        function ensureFeedTooltip() {
            if (feedTooltipEl) return feedTooltipEl;
            feedTooltipEl = document.createElement('div');
            feedTooltipEl.className = 'video-tooltip';
            feedTooltipEl.style.opacity = '0';
            feedTooltipEl.style.display = 'none';
            document.body.appendChild(feedTooltipEl);
            return feedTooltipEl;
        }

        function showFeedTooltip(text, clientX, clientY, target) {
            if (!text) return;
            var el = ensureFeedTooltip();
            if (!el) return;
            activeTooltipTarget = target || null;
            el.textContent = text;
            el.style.display = 'block';
            el.style.visibility = 'hidden';
            el.style.opacity = '0';

            var rect = el.getBoundingClientRect();
            tooltipWidth = rect.width;
            tooltipHeight = rect.height;
            var left = Math.min(window.innerWidth - tooltipWidth - 12, Math.max(12, clientX + 12));
            var top = Math.max(12, clientY - tooltipHeight - 12);

            el.style.left = left + 'px';
            el.style.top = top + 'px';
            el.style.visibility = 'visible';
            el.style.opacity = '1';
        }

        function moveFeedTooltip(clientX, clientY) {
            if (!feedTooltipEl || feedTooltipEl.style.display === 'none') return;
            var left = Math.min(window.innerWidth - tooltipWidth - 12, Math.max(12, clientX + 12));
            var top = Math.max(12, clientY - tooltipHeight - 12);
            feedTooltipEl.style.left = left + 'px';
            feedTooltipEl.style.top = top + 'px';
        }

        function hideFeedTooltip(targetToHide) {
            if (targetToHide && activeTooltipTarget && targetToHide !== activeTooltipTarget) {
                return;
            }
            activeTooltipTarget = null;
            if (!feedTooltipEl) return;
            feedTooltipEl.style.opacity = '0';
            feedTooltipEl.style.display = 'none';
        }

        var nsfwToggle = document.getElementById('nsfw-toggle');
        if (nsfwToggle) {
            var nsfwLabel = nsfwToggle.querySelector('.nsfw-toggle-label');

            function updateNsfwBtn() {
                if (st.hideNsfw) {
                    nsfwToggle.classList.remove('nsfw-active');
                    nsfwToggle.classList.add('nsfw-stream');
                    nsfwToggle.setAttribute('data-tooltip', 'Сейчас вы не видите посты "Не для стрима".');
                    nsfwToggle.setAttribute('title', 'Сейчас вы не видите посты "Не для стрима".');
                    if (nsfwLabel) nsfwLabel.textContent = 'Для стрима';
                } else {
                    nsfwToggle.classList.add('nsfw-active');
                    nsfwToggle.classList.remove('nsfw-stream');
                    nsfwToggle.setAttribute('data-tooltip', 'Сейчас вы видите все посты, включая "Не для стрима".');
                    nsfwToggle.setAttribute('title', 'Сейчас вы видите все посты, включая "Не для стрима".');
                    if (nsfwLabel) nsfwLabel.textContent = 'Не для стрима';
                }
            }
            updateNsfwBtn();
            nsfwToggle.addEventListener('mouseenter', function (e) {
                var txt = nsfwToggle.getAttribute('data-tooltip') || '';
                showFeedTooltip(txt, e.clientX, e.clientY, nsfwToggle);
            });
            nsfwToggle.addEventListener('mousemove', function (e) {
                moveFeedTooltip(e.clientX, e.clientY);
            });
            nsfwToggle.addEventListener('mouseleave', function () {
                hideFeedTooltip(nsfwToggle);
            });
            nsfwToggle.addEventListener('blur', function () {
                hideFeedTooltip(nsfwToggle);
            });
            nsfwToggle.addEventListener('click', function (e) {
                e.stopPropagation();
                st.hideNsfw = !st.hideNsfw;
                try { localStorage.setItem('show_nsfw_feed', st.hideNsfw ? '0' : '1'); } catch(ex) {}
                updateNsfwBtn();
                hideFeedTooltip(nsfwToggle);
                window.FeedState.clearCaches();
                window.FeedLoad.loadFeed(true);
            });
        }

        document.addEventListener('mouseover', function (e) {
            var target = e.target && e.target.closest ? e.target.closest('.feed-card-author-date') : null;
            if (!target) return;
            var tooltipText = target.getAttribute('data-tooltip-title') || target.getAttribute('title') || '';
            if (!tooltipText) return;
            if (!target.getAttribute('data-tooltip-title')) {
                target.setAttribute('data-tooltip-title', tooltipText);
                target.removeAttribute('title');
            }
            showFeedTooltip(tooltipText, e.clientX, e.clientY, target);
        });

        document.addEventListener('mousemove', function (e) {
            if (!activeTooltipTarget) return;
            moveFeedTooltip(e.clientX, e.clientY);
        });

        document.addEventListener('mouseout', function (e) {
            var target = e.target && e.target.closest ? e.target.closest('.feed-card-author-date') : null;
            if (!target) return;
            if (activeTooltipTarget !== target) return;
            var toElement = e.relatedTarget;
            if (toElement && target.contains(toElement)) return;
            hideFeedTooltip(target);
        });

        function setTimeFilterVisible(show) {
            var timeDropdown = document.querySelector('.filter-dropdown-btn[data-filter="time"]');
            if (!timeDropdown) return;
            var wrapper = timeDropdown.closest('.filter-dropdown');
            if (wrapper) wrapper.style.display = show ? '' : 'none';
        }

        function setTimeFilterValue(value) {
            var timeDropdown = document.querySelector('.filter-dropdown-btn[data-filter="time"]');
            if (!timeDropdown) return;
            var label = timeDropdown.querySelector('.filter-label');
            var menu = timeDropdown.parentNode && timeDropdown.parentNode.querySelector('.filter-dropdown-menu');
            var options = menu ? menu.querySelectorAll('.filter-option[data-time]') : [];
            options.forEach(function (opt) {
                opt.classList.toggle('active', opt.dataset.time === value);
            });
            var activeOption = menu ? menu.querySelector('.filter-option[data-time].active') : null;
            if (label && activeOption) {
                var textContent = activeOption.textContent || activeOption.innerText || '';
                label.textContent = textContent.substring(0, 50);
            }
        }

        var dropdowns = document.querySelectorAll('.filter-dropdown');
        dropdowns.forEach(function (dropdown) {
            var btn = dropdown.querySelector('.filter-dropdown-btn');
            var menu = dropdown.querySelector('.filter-dropdown-menu');
            var label = btn.querySelector('.filter-label');
            var options = menu.querySelectorAll('.filter-option');

            if (!btn || !menu || !label || !options.length) return;

            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                var isOpen = dropdown.classList.contains('open');
                document.querySelectorAll('.filter-dropdown').forEach(function (d) {
                    d.classList.remove('open');
                });
                if (!isOpen) {
                    dropdown.classList.add('open');
                }
            });

            options.forEach(function (option) {
                option.addEventListener('click', function (e) {
                    e.stopPropagation();
                    window.FeedRender.stopAllVideos();

                    options.forEach(function (opt) {
                        opt.classList.remove('active');
                    });
                    option.classList.add('active');

                    var textContent = option.textContent || option.innerText || '';
                    label.textContent = textContent.substring(0, 50);

                    if (option.dataset.type !== undefined) {
                        st.currentType = String(option.dataset.type).substring(0, 20);
                    } else if (option.dataset.sort !== undefined) {
                        st.currentSort = String(option.dataset.sort).substring(0, 20);
                        if (st.currentSort === 'new') {
                            st.lastPopularTime = st.currentTime || st.lastPopularTime || 'today';
                            st.currentTime = 'all';
                            setTimeFilterValue('all');
                            setTimeFilterVisible(false);
                        } else if (st.currentSort === 'best') {
                            st.currentTime = 'today';
                            setTimeFilterValue('today');
                            setTimeFilterVisible(true);
                        } else {
                            st.currentTime = st.lastPopularTime || 'today';
                            setTimeFilterValue(st.currentTime);
                            setTimeFilterVisible(true);
                        }
                    } else if (option.dataset.time !== undefined) {
                        st.currentTime = String(option.dataset.time).substring(0, 20);
                        if (st.currentSort === 'popular') {
                            st.lastPopularTime = st.currentTime;
                        }
                    }

                    window.FeedState.clearCaches();
                    window.FeedLoad.loadFeed(true);
                    dropdown.classList.remove('open');
                });
            });
        });

        document.addEventListener('click', function () {
            document.querySelectorAll('.filter-dropdown').forEach(function (d) {
                d.classList.remove('open');
            });
        });


        if (st.currentSort === 'new') {
            setTimeFilterValue('all');
            setTimeFilterVisible(false);
        } else {
            setTimeFilterValue(st.currentTime || 'today');
            setTimeFilterVisible(true);
        }

        if (st.grid) {
            st.grid.addEventListener('click', function (e) {
                try {
                    var btn = e.target.closest && e.target.closest('.feed-card-delete');
                    if (btn) {
                        e.preventDefault();
                        e.stopPropagation();
                        var code = btn.getAttribute('data-code');
                        if (!code) return;
                        if (!viewerCanModeratePosts()) {
                            alert('Нет прав на удаление');
                            return;
                        }
                        if (!confirm('Удалить пост?')) return;
                        btn.disabled = true;
                        var headers = { 'Accept': 'application/json' };
                        fetch('/api/delete/' + encodeURIComponent(code), { method: 'DELETE', headers: headers, credentials: 'same-origin' })
                            .then(function (res) {
                                return res.json().catch(function () { return null; }).then(function (data) {
                                    return { ok: res.ok, data: data };
                                });
                            })
                            .then(function (result) {
                                // Only remove the card when the server actually confirms the delete.
                                // A 403/500 with an error envelope must NOT look like a success.
                                if (!result.ok || !result.data || !result.data.success) {
                                    alert((result.data && result.data.error) ? String(result.data.error) : 'Не удалось удалить пост.');
                                    return;
                                }
                                var card = btn.closest('.feed-card');
                                if (card) card.parentNode && card.parentNode.removeChild(card);
                            })
                            .catch(function () { alert('Сервер недоступен. Попробуйте позже.'); })
                            .finally(function () { try { btn.disabled = false; } catch (e) { } });
                        return;
                    }
                } catch (e) { }

                handleCardActivation(e);
            });
        }

        window.addEventListener('pagehide', function () {
            var st = window.FeedState.get();
            st.loadedCodes.clear();
            if (window._previewHtmlCache && typeof window._previewHtmlCache.clear === 'function') {
                window._previewHtmlCache.clear();
            }
            var grid = document.getElementById('feed-grid');
            if (grid) grid.replaceChildren();
        });

        var _scrollTimer = null;
        window.addEventListener('scroll', function () {
            if (_scrollTimer) return;
            _scrollTimer = setTimeout(function () {
                _scrollTimer = null;
                var st = window.FeedState.get();
                if (st.isLoading || !st.hasMore) return;

                var scrollHeight = document.documentElement.scrollHeight;
                var scrollTop = document.documentElement.scrollTop || document.body.scrollTop;
                var clientHeight = document.documentElement.clientHeight;

                if (scrollTop + clientHeight >= scrollHeight - 1000) {
                    window.FeedLoad.loadFeed(false);
                }
            }, 100);
        }, { passive: true });
    }
    window.FeedUI = { init: init };
})();


document.addEventListener('DOMContentLoaded', function () {
    var hasFeedGrid = !!document.getElementById('feed-grid');
    var hasProfileGrid = !!document.getElementById('profile-files-grid');

    if (!hasFeedGrid && !hasProfileGrid) {
        return;
    }
    if (window.history && window.history.scrollRestoration) window.history.scrollRestoration = 'manual';
    if (window.FeedState && typeof window.FeedState.init === 'function') window.FeedState.init();

    if (hasFeedGrid) {
        if (window.FeedUI && typeof window.FeedUI.init === 'function') window.FeedUI.init();

        try {
            var deletedCode = sessionStorage.getItem('deleted_code');
            var feedReload = sessionStorage.getItem('feed_reload');
            if (deletedCode && feedReload) {
                var timeSinceDelete = Date.now() - parseInt(feedReload);
                if (timeSinceDelete < 5000) {
                    setTimeout(function () {
                        // Cards carry data-link="/{code}", never data-code (that lives on
                        // the delete button), so the old selector could never match and
                        // this half of the handshake was dead. Matching by iteration also
                        // keeps a quote-bearing code out of a selector string.
                        var card = window.findFeedCardByCode ? window.findFeedCardByCode(deletedCode) : null;
                        if (card && card.parentNode) card.parentNode.removeChild(card);
                    }, 100);
                }
                sessionStorage.removeItem('deleted_code');
                sessionStorage.removeItem('feed_reload');
            }
        } catch (e) { }

        try {
            sessionStorage.removeItem('feed_state');
            sessionStorage.removeItem('feed_html');
            sessionStorage.removeItem('feed_saved_at');
        } catch (e) { }

        try {
            var stSync = window.FeedState.get();
            var timeBtn = document.querySelector('.filter-dropdown-btn[data-filter="time"]');
            if (timeBtn) {
                var wrapper = timeBtn.closest('.filter-dropdown');
                if (stSync.currentSort === 'new') {
                    if (wrapper) wrapper.style.display = 'none';
                } else {
                    if (wrapper) wrapper.style.display = '';
                }
            }
        } catch (e) { }

        try {
            var _urlTag = new URLSearchParams(location.search).get('tag') || '';
            // Rebuilt from the single source of truth instead of a hand-typed copy: the
            // old inline class was missing \u0401 (uppercase \u0401) and rejected valid tags.
            var _tagChars = (window.HashtagUtils && window.HashtagUtils.CHARS) ? window.HashtagUtils.CHARS : 'a-zA-Z0-9_\\u0400-\\u04ff';
            var _tagMax = (window.HashtagUtils && window.HashtagUtils.MAX_LEN) ? window.HashtagUtils.MAX_LEN : 30;
            var _tagRe = new RegExp('^[' + _tagChars + ']{1,' + _tagMax + '}$');
            if (_urlTag && _tagRe.test(_urlTag)) {
                var _st = window.FeedState.get();
                _st.currentTag = _urlTag;
                var _hdr = document.getElementById('tag-filter-header');
                if (_hdr) {
                    _hdr.innerHTML = '';
                    // The chip IS the clear-the-filter control (see templates/feed.html —
                    // it is a <button>), so it carries one accessible name and nothing else.
                    // Deliberately NO role="group": role overrides the implicit button role,
                    // which would strip the activatable semantics the <button> exists for.
                    // The name states the action, not the state, because that is what
                    // activating it does.
                    var _clearLabel = 'Убрать фильтр по тегу #' + _urlTag;
                    _hdr.setAttribute('aria-label', _clearLabel);
                    // Same string as the accessible name: at rest the chip shows only the
                    // tag, so a mouse user needs the tooltip to learn it clears the filter.
                    _hdr.title = _clearLabel;
                    var _badge = document.createElement('span');
                    _badge.className = 'tag-filter-tag';
                    // textContent, never innerHTML: _urlTag is validated above, but the
                    // escaping discipline does not depend on that validation staying correct.
                    _badge.textContent = '#' + _urlTag;
                    // Decorative only. CSS collapses it to zero width at rest and slides it
                    // open on hover/focus, and the chip's own aria-label already says what
                    // activating does — announcing a bare "✕" on top of that is noise.
                    var _close = document.createElement('span');
                    _close.className = 'tag-filter-clear';
                    _close.textContent = '✕';
                    _close.setAttribute('aria-hidden', 'true');
                    // On the chip itself: the whole control is the target, and a native
                    // <button> gets Enter/Space activation from the browser for free.
                    _hdr.addEventListener('click', function () {
                        _st.currentTag = null;
                        _hdr.classList.add('hidden');
                        window.history.replaceState({}, '', location.pathname);
                        window.FeedState.clearCaches();
                        window.FeedLoad.loadFeed(true);
                    });
                    // Reading order: #тег -> ✕
                    _hdr.appendChild(_badge);
                    _hdr.appendChild(_close);
                    _hdr.classList.remove('hidden');
                }
            }
        } catch (e) {}

        if (window.FeedLoad && typeof window.FeedLoad.loadFeed === 'function') window.FeedLoad.loadFeed(true);
    } else if (hasProfileGrid) {
        var modalEl = document.getElementById('post-preview-modal');
        if (modalEl) {
            var modalOverlay = modalEl.querySelector('.post-preview-modal-overlay');

            if (modalOverlay) {
                attachOverlayCloseGuard(modalOverlay, function () {
                    closePreviewModal(false);
                });
            }
        }

        var profileGrid = document.getElementById('profile-files-grid');
        if (profileGrid) {
            // Same handler the feed grid uses — see handleCardActivation above. Its IIFE
            // runs at script-eval time, so the export is always present by DOMContentLoaded;
            // no defensive typeof guard, which would silently kill every card click.
            profileGrid.addEventListener('click', window.handleFeedCardActivation);
        }
    }
});

window.addEventListener('pageshow', function (event) {
    if (event.persisted && document.getElementById('feed-grid')) {
        document.documentElement.style.visibility = 'hidden';
        window.location.reload();
    }
});
