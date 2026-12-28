(function () {
  'use strict';

  var body = document.body;
  var shortCode = body.getAttribute('data-short-code') || '';
  var currentUser = body.getAttribute('data-current-user') || '';
  var currentAvatar = body.getAttribute('data-current-avatar') || '/static/image/user.svg';
  var currentDisplay = body.getAttribute('data-current-display') || '';
  var canModerateComments = body.hasAttribute('data-comments-moderator');
  var canBanUsers = body.hasAttribute('data-users-ban');
  var ownerLogin = body.getAttribute('data-owner-login') || '';
  var isAnonymousPost = String(ownerLogin || '').toLowerCase() === 'anonymous';
  var interactionsDisabled = isAnonymousPost;
  var sevenTvChannel = body.getAttribute('data-7tv-channel') || '';

  function applyEmotes(el, text) {
    if (window.EmotePicker && window.EmotePicker.loaded) {
      window.EmotePicker.applyRender(el, text);
    } else {
      el.textContent = text;
    }
  }

  var LINK_WHITELIST = [
    'twitch.tv', 'youtube.com', 'youtu.be', 'yt.be',
    't.me', 'telegra.ph', 'eblo.id'
  ];

  var URL_RE = /https?:\/\/[^\s<>"']+/g;

  function isAllowedUrl(url) {
    try {
      var host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
      for (var i = 0; i < LINK_WHITELIST.length; i++) {
        if (host === LINK_WHITELIST[i] || host.endsWith('.' + LINK_WHITELIST[i])) {
          return true;
        }
      }
    } catch (_) {}
    return false;
  }

  function renderCommentLinks(el) {
    // Walk text nodes and replace whitelisted URLs with <a> tags
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null, false);
    var textNodes = [];
    var n;
    while ((n = walker.nextNode())) textNodes.push(n);
    for (var i = 0; i < textNodes.length; i++) {
      var node = textNodes[i];
      var val = node.nodeValue;
      if (!val || val.indexOf('http') === -1) continue;
      var matches = val.match(URL_RE);
      if (!matches) continue;
      var hasAllowed = false;
      for (var j = 0; j < matches.length; j++) {
        if (isAllowedUrl(matches[j])) { hasAllowed = true; break; }
      }
      if (!hasAllowed) continue;
      // Split and rebuild as fragment
      var frag = document.createDocumentFragment();
      var last = 0;
      URL_RE.lastIndex = 0;
      var m;
      while ((m = URL_RE.exec(val)) !== null) {
        if (m.index > last) frag.appendChild(document.createTextNode(val.slice(last, m.index)));
        if (isAllowedUrl(m[0])) {
          var a = document.createElement('a');
          a.href = m[0];
          a.textContent = m[0];
          a.className = 'comment-link';
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          frag.appendChild(a);
        } else {
          frag.appendChild(document.createTextNode(m[0]));
        }
        last = URL_RE.lastIndex;
      }
      if (last < val.length) frag.appendChild(document.createTextNode(val.slice(last)));
      node.parentNode.replaceChild(frag, node);
    }
  }

  function getCsrfToken() {
    return body.getAttribute('data-csrf-token') || '';
  }


  function esc(s) {
    if (s === null || s === undefined) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }


  function timeAgo(ts) {
    if (!ts) return '';
    var now = Math.floor(Date.now() / 1000);
    var diff = now - ts;
    if (diff < 60) return 'только что';
    if (diff < 3600) return Math.floor(diff / 60) + ' мин назад';
    if (diff < 86400) return Math.floor(diff / 3600) + ' ч назад';
    if (diff < 604800) return Math.floor(diff / 86400) + ' дн назад';
    var d = new Date(ts * 1000);
    return d.toLocaleDateString('ru-RU');
  }



  var voteScore = parseInt(body.getAttribute('data-vote-score') || '0', 10);
  var userVote = body.getAttribute('data-user-vote') || null;
  if (userVote === '') userVote = null;

  var scoreEl = document.getElementById('vote-score');
  var upBtn = document.getElementById('vote-up-btn');
  var downBtn = document.getElementById('vote-down-btn');

  function updateVoteUI() {
    if (!scoreEl) return;
    scoreEl.textContent = voteScore;
    scoreEl.classList.remove('score-up', 'score-down');
    if (userVote === 'up') scoreEl.classList.add('score-up');
    else if (userVote === 'down') scoreEl.classList.add('score-down');

    if (upBtn) {
      upBtn.classList.toggle('active', userVote === 'up');
      var upImg = upBtn.querySelector('img');
      if (upImg) {
        upImg.src = userVote === 'up' ? '/static/image/btn-arrow.svg' : '/static/image/btn-arrow-off.svg';
      }
    }
    if (downBtn) {
      downBtn.classList.toggle('active', userVote === 'down');
      var downImg = downBtn.querySelector('img');
      if (downImg) {
        downImg.src = userVote === 'down' ? '/static/image/btn-arrow.svg' : '/static/image/btn-arrow-off.svg';
      }
    }
  }

  function sendVote(direction) {
    if (interactionsDisabled) {
      if (window.Notify) Notify.show('info', 'Оценка анонимных постов отключена');
      return;
    }
    if (!currentUser) {
      if (window.Notify) Notify.show('info', 'Войдите, чтобы голосовать');
      return;
    }
    // In-flight guard: one vote request at a time, so the last-clicked direction wins
    // instead of whichever response happens to resolve last.
    if (postVoteInFlight) return;
    postVoteInFlight = true;
    if (upBtn) upBtn.disabled = true;
    if (downBtn) downBtn.disabled = true;
    fetch('/api/post/' + encodeURIComponent(shortCode) + '/vote', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': getCsrfToken() },
      body: JSON.stringify({ vote: direction })
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data.success) {
          voteScore = data.score;
          userVote = data.user_vote;
          updateVoteUI();
        } else {
          if (window.Notify) Notify.show('error', data.error || 'Ошибка');
        }
      })
      .catch(function () {
        if (window.Notify) Notify.show('error', 'Ошибка сети');
      })
      .then(function () {
        postVoteInFlight = false;
        if (upBtn) upBtn.disabled = false;
        if (downBtn) downBtn.disabled = false;
      });
  }

  if (upBtn) upBtn.addEventListener('click', function () { sendVote('up'); });
  if (downBtn) downBtn.addEventListener('click', function () { sendVote('down'); });

  if (interactionsDisabled) {
    if (upBtn) {
      upBtn.disabled = true;
      upBtn.setAttribute('title', 'Оценка анонимных постов отключена');
    }
    if (downBtn) {
      downBtn.disabled = true;
      downBtn.setAttribute('title', 'Оценка анонимных постов отключена');
    }
  }



  var scrollBtn = document.getElementById('scroll-to-comments-btn');
  if (scrollBtn) {
    scrollBtn.addEventListener('click', function () {
      var section = document.getElementById('comments-section');
      if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }



  var commentsListEl = document.getElementById('comments-list');
  var commentsTotalEl = document.getElementById('comments-total');
  var commentsCountLabel = document.getElementById('comments-count-label');
  var commentForm = document.getElementById('comment-form');
  var commentInput = document.getElementById('comment-input');
  var commentSubmitBtn = document.getElementById('comment-submit-btn');

  var currentSort = 'best';
  var allComments = [];
  var pinnedCommentId = 0;
  var isLoading = false;
  var loadCommentsSeq = 0;
  var postVoteInFlight = false;

  function parseTargetCommentId() {
    try {
      var fromAttr = parseInt(body.getAttribute('data-target-comment-id') || '0', 10);
      if (fromAttr > 0) return fromAttr;
    } catch (_) { }

    try {
      var params = new URLSearchParams(window.location.search || '');
      var fromQuery = parseInt(params.get('comment_id') || '0', 10);
      if (fromQuery > 0) return fromQuery;
    } catch (_) { }

    var hash = String(window.location.hash || '');
    var m = hash.match(/comment-(\d+)/i);
    if (m && m[1]) {
      var fromHash = parseInt(m[1], 10);
      if (fromHash > 0) return fromHash;
    }
    return 0;
  }

  var pendingTargetCommentId = parseTargetCommentId();

  function autoResizeCommentInput(el) {
    if (!el) return;
    el.style.height = 'auto';
    var borderHeight = el.offsetHeight - el.clientHeight;
    el.style.height = (el.scrollHeight + borderHeight) + 'px';
  }

  function clampCommentText(textEl) {
    if (!textEl || !textEl.parentNode) return;
    if (textEl.classList.contains('deleted')) return;

    var next = textEl.nextElementSibling;
    if (next && next.classList && next.classList.contains('comment-more-btn')) {
      next.remove();
    }

    textEl.classList.remove('is-clamped');
    textEl.style.maxHeight = '';

    if (!window.getComputedStyle) return;
    var cs = window.getComputedStyle(textEl);
    if (!cs) return;

    var lineHeight = parseFloat(cs.lineHeight);
    if (!lineHeight || isNaN(lineHeight)) {
      var fontSize = parseFloat(cs.fontSize) || 16;
      lineHeight = fontSize * 1.5;
    }

    var maxLines = 6;
    var maxHeight = Math.ceil(lineHeight * maxLines);

    textEl.style.maxHeight = maxHeight + 'px';
    textEl.classList.add('is-clamped');

    if (textEl.scrollHeight <= maxHeight + 1) {
      textEl.style.maxHeight = '';
      textEl.classList.remove('is-clamped');
      return;
    }

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'comment-more-btn';
    btn.textContent = 'Ещё';
    btn.addEventListener('click', function () {
      btn.remove();
      textEl.style.maxHeight = '';
      textEl.classList.remove('is-clamped');
    });

    textEl.parentNode.insertBefore(btn, textEl.nextSibling);
  }

  function clampAllCommentTexts(container) {
    if (!container) return;
    var texts = container.querySelectorAll('.comment-text');
    for (var i = 0; i < texts.length; i++) {
      clampCommentText(texts[i]);
    }
  }


  var sortBtn = document.getElementById('comments-sort-btn');
  var sortMenu = document.getElementById('comments-sort-menu');
  var sortLabel = document.getElementById('comments-sort-label');

  if (sortBtn && sortMenu) {
    sortBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var vis = sortMenu.style.display !== 'none';
      if (!vis) {
        sortMenu.style.display = 'block';
        var r = sortBtn.getBoundingClientRect();
        var menuHeight = sortMenu.offsetHeight || 150;
        var spaceBelow = window.innerHeight - r.bottom;
        if (spaceBelow < menuHeight + 10 && r.top > menuHeight + 10) {
          sortMenu.style.top = 'auto';
          sortMenu.style.bottom = 'calc(100% + 0.5rem)';
        } else {
          sortMenu.style.top = 'calc(100% + 0.5rem)';
          sortMenu.style.bottom = 'auto';
        }
      } else {
        sortMenu.style.display = 'none';
      }
    });
    document.addEventListener('click', function () {
      if (sortMenu) sortMenu.style.display = 'none';
    });
    sortMenu.addEventListener('click', function (e) {
      e.stopPropagation();
      var opt = e.target.closest('.sort-option');
      if (!opt) return;
      var sort = opt.getAttribute('data-sort');
      if (sort && sort !== currentSort) {
        currentSort = sort;
        if (sortLabel) sortLabel.textContent = opt.textContent;

        var opts = sortMenu.querySelectorAll('.sort-option');
        for (var i = 0; i < opts.length; i++) {
          opts[i].classList.toggle('active', opts[i].getAttribute('data-sort') === sort);
        }
        sortMenu.style.display = 'none';
        loadComments();
      }
    });
  }


  if (commentInput && commentSubmitBtn) {
    commentInput.addEventListener('input', function () {
      commentSubmitBtn.disabled = !commentInput.value.trim();
      autoResizeCommentInput(commentInput);
    });
    commentInput.addEventListener('focus', function () {
      autoResizeCommentInput(commentInput);
    });
    // Trigger initial resize
    autoResizeCommentInput(commentInput);
  }

  // Hashtag autocomplete for every comment composer. Guarded so a load-order problem
  // (hashtags.js missing or late) degrades to a plain textarea instead of throwing.
  function attachHashtagAutocomplete(inputEl) {
    if (!inputEl) return;
    if (window.HashtagUtils && typeof window.HashtagUtils.initAutocomplete === 'function') {
      window.HashtagUtils.initAutocomplete(inputEl);
    }
  }
  attachHashtagAutocomplete(commentInput);

  var commentCancelBtn = document.getElementById('comment-cancel-btn');
  if (commentCancelBtn && commentInput && commentSubmitBtn) {
    commentCancelBtn.addEventListener('click', function () {
      commentInput.value = '';
      commentSubmitBtn.disabled = true;
      autoResizeCommentInput(commentInput);
    });
  }

  if (window.EmotePicker) {
    window.EmotePicker.init(sevenTvChannel);
    if (commentInput) {
      window.EmotePicker.attach(commentInput);
      var emotePickerBtn = document.getElementById('emote-picker-btn');
      if (emotePickerBtn) window.EmotePicker.attachPickerBtn(emotePickerBtn, commentInput);
    }
  }

  if (interactionsDisabled) {
    if (commentForm) commentForm.style.display = 'none';
    if (commentInput) commentInput.disabled = true;
    if (commentSubmitBtn) commentSubmitBtn.disabled = true;
  }

  if (commentInput && commentForm) {
    commentInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        var text = commentInput.value.trim();
        if (!text) return;
        submitComment(text, null, null, commentSubmitBtn);
      }
    });
  }

  if (commentForm) {
    commentForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = commentInput ? commentInput.value.trim() : '';
      if (!text) return;
      submitComment(text, null, null, commentSubmitBtn);
    });
  }

  function submitComment(content, parentId, formEl, submitBtnEl) {
    if (interactionsDisabled) {
      if (window.Notify) Notify.show('info', 'Комментарии для анонимных постов отключены');
      return;
    }
    if (isLoading) {
      // Another submit is already in flight. Do NOT silently drop the text (and the caller
      // must not tear down the form) — tell the user and keep their input for a retry.
      if (window.Notify) Notify.show('info', 'Подождите, отправляется предыдущий комментарий');
      return;
    }
    isLoading = true;
    if (submitBtnEl) submitBtnEl.disabled = true;

    var payload = { content: content };
    if (parentId !== null && parentId !== undefined) {
      payload.parent_id = parentId;
    }

    fetch('/api/post/' + encodeURIComponent(shortCode) + '/comments', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': getCsrfToken() },
      body: JSON.stringify(payload)
    })
      .then(function (r) {
        // Gate on HTTP status: a 4xx/5xx JSON body carries the real error, and a non-JSON
        // error page (proxy 502, auth redirect) rejects here rather than masquerading as success.
        return r.json().then(function (data) { return { ok: r.ok, data: data }; });
      })
      .then(function (res) {
        isLoading = false;
        var data = res.data || {};
        if (res.ok && data.success && data.comment) {
          if (formEl) formEl.remove();
          if (commentInput && parentId === null) {
            commentInput.value = '';
            if (commentSubmitBtn) commentSubmitBtn.disabled = true;
            autoResizeCommentInput(commentInput);
          }

          var effectiveParentId = (data.comment.parent_id !== undefined && data.comment.parent_id !== null) ? data.comment.parent_id : parentId;
          try {
            insertNewComment(data.comment, effectiveParentId);
          } catch (_) {
            // The comment WAS created server-side; a render failure must not look like a
            // network error (which would tempt the user into a duplicate re-submit).
            loadComments();
          }
          if (window.Notify) Notify.show('success', 'Комментарий добавлен');
        } else {
          if (submitBtnEl) submitBtnEl.disabled = false;
          if (window.Notify) Notify.show('error', data.error || 'Ошибка');
        }
      })
      .catch(function () {
        isLoading = false;
        if (submitBtnEl) submitBtnEl.disabled = false;
        if (window.Notify) Notify.show('error', 'Ошибка сети');
      });
  }

  function renderCommentsError() {
    if (!commentsListEl) return;
    commentsListEl.innerHTML = '';
    var box = document.createElement('div');
    box.className = 'comments-error';
    box.style.padding = '1rem';
    box.style.textAlign = 'center';
    var msg = document.createElement('p');
    msg.textContent = 'Не удалось загрузить комментарии.';
    box.appendChild(msg);
    var retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'comment-more-btn';
    retry.textContent = 'Повторить';
    retry.addEventListener('click', function () { loadComments(); });
    box.appendChild(retry);
    commentsListEl.appendChild(box);
  }

  function handleLoadError(message) {
    if (window.Notify) Notify.show('error', message || 'Ошибка сети');
    // Only replace the view with an error state when nothing is currently shown; a transient
    // re-sync failure must not wipe comments that are already on screen.
    if (commentsListEl && !commentsListEl.querySelector('.comment-item')) {
      renderCommentsError();
    }
  }

  function loadComments() {
    // Sequence token: rapid sort switches / interleaved re-syncs fire concurrent GETs that all
    // write shared state. Only the most recently issued request is allowed to apply its response.
    var seq = ++loadCommentsSeq;
    fetch('/api/post/' + encodeURIComponent(shortCode) + '/comments?sort=' + currentSort, {
      credentials: 'same-origin'
    })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        if (seq !== loadCommentsSeq) return; // a newer load was issued; drop this stale response
        if (data && data.success) {
          allComments = data.comments || [];
          pinnedCommentId = data.pinned_comment_id || 0;
          var total = data.total || 0;
          renderComments(allComments, total);
        } else {
          handleLoadError((data && data.error) || 'Ошибка загрузки комментариев');
        }
      })
      .catch(function () {
        if (seq !== loadCommentsSeq) return; // a newer load was issued; drop this stale failure
        handleLoadError('Ошибка сети');
      });
  }

  function updateCommentsCount(total) {
    if (commentsTotalEl) {
      var word = getDeclension(total, ['комментарий', 'комментария', 'комментариев']);
      commentsTotalEl.textContent = total + ' ' + word;
    }
    if (commentsCountLabel) {
      commentsCountLabel.textContent = total;
    }
  }

  function getDeclension(n, text_forms) {
    n = Math.abs(n) % 100;
    var n1 = n % 10;
    if (n > 10 && n < 20) { return text_forms[2]; }
    if (n1 > 1 && n1 < 5) { return text_forms[1]; }
    if (n1 == 1) { return text_forms[0]; }
    return text_forms[2];
  }

  function countAllReplies(comment) {
    if (!comment.replies || !comment.replies.length) return 0;
    var count = comment.replies.length;
    for (var i = 0; i < comment.replies.length; i++) {
      count += countAllReplies(comment.replies[i]);
    }
    return count;
  }

  function calcElementDepth(commentEl) {
    var depth = 0;
    var node = commentEl.parentElement;
    while (node && node !== commentsListEl) {
      if (node.classList && node.classList.contains('comment-replies')) {
        depth++;
      }
      node = node.parentElement;
    }
    return depth;
  }

  // Single owner of the '.comments-empty' placeholder lifecycle. The template renders the
  // placeholder server-side when comments_count == 0; every client path that rewrites the
  // list must go through here, otherwise the first re-render wipes it permanently.
  // `count` is how many comments the list holds AFTER the caller's mutation, not a request
  // for a fresh count — callers pass what they just rendered.
  function ensureEmptyState(listEl, count) {
    if (!listEl) return;
    var existing = listEl.querySelector('.comments-empty');
    if (count > 0) {
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      return;
    }
    if (existing) return;
    var el = document.createElement('div');
    el.className = 'comments-empty';
    el.textContent = 'Пока нет комментариев. Будьте первым.';
    listEl.appendChild(el);
  }

  function insertNewComment(commentData, parentId) {
    // textContent is '<число> <склонение>' (number first), which is what makes this parse
    // work. Guard anyway so a future copy change degrades to 0 instead of rendering
    // 'NaN комментариев'.
    var parsed = parseInt(commentsTotalEl ? commentsTotalEl.textContent : '0', 10);
    var currentTotal = isNaN(parsed) ? 0 : parsed;
    updateCommentsCount(currentTotal + 1);

    ensureEmptyState(commentsListEl, currentTotal + 1);

    if (parentId === null || parentId === undefined) {
      var newEl = renderComment(commentData, 0);
      commentsListEl.appendChild(newEl);
      requestAnimationFrame(function () {
        clampCommentText(newEl.querySelector('.comment-text'));
        try { newEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {}
      });
      return;
    }

    var parentEl = commentsListEl.querySelector('.comment-item[data-comment-id="' + parentId + '"]');
    if (!parentEl) { loadComments(); return; }

    var bodyEl = parentEl.querySelector('.comment-body');
    if (!bodyEl) { loadComments(); return; }

    var depth = calcElementDepth(parentEl) + 1;
    var newEl = renderComment(commentData, depth);

    var repliesDiv = bodyEl.querySelector('.comment-replies');
    if (!repliesDiv) {
      repliesDiv = document.createElement('div');
      repliesDiv.className = 'comment-replies';
      repliesDiv.appendChild(newEl);
      bodyEl.appendChild(repliesDiv);
    } else {
      var hiddenContainer = repliesDiv.querySelector('.replies-hidden-container');
      if (hiddenContainer) {
        hiddenContainer.appendChild(newEl);
        hiddenContainer.style.display = 'block';
        var toggleBtns = repliesDiv.querySelectorAll('.replies-toggle-btn');
        for (var ti = 0; ti < toggleBtns.length; ti++) {
          setExpandedToggleText(toggleBtns[ti]);
          toggleBtns[ti].style.display = '';
        }
      } else {
        repliesDiv.appendChild(newEl);
      }
    }

    requestAnimationFrame(function () {
      clampCommentText(newEl.querySelector('.comment-text'));
      try { newEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {}
    });
  }

  function movePinnedRootCommentToTop(comments, pinnedId) {
    if (!comments || !comments.length || !pinnedId) return comments || [];
    var ordered = comments.slice(0);
    var pinnedIndex = -1;
    for (var i = 0; i < ordered.length; i++) {
      if (ordered[i] && ordered[i].id === pinnedId) {
        pinnedIndex = i;
        break;
      }
    }
    if (pinnedIndex > 0) {
      var pinnedComment = ordered.splice(pinnedIndex, 1)[0];
      ordered.unshift(pinnedComment);
    }
    return ordered;
  }

  function renderComments(comments, total) {
    if (!commentsListEl) return;
    commentsListEl.innerHTML = '';
    updateCommentsCount(total);

    if (!comments || comments.length === 0) {
      // innerHTML was just cleared, so the server-rendered placeholder is gone by now and
      // this branch is the ONLY thing that can bring it back. Restoring it at the end of the
      // function instead would be dead code — the zero-comment path never reaches there.
      // Pass a literal 0, not `total`: the list is provably empty here, so the invariant
      // "an empty list always shows a placeholder" holds even if a payload ever reported a
      // non-zero total with no roots.
      ensureEmptyState(commentsListEl, 0);
      return;
    }

    var orderedComments = movePinnedRootCommentToTop(comments, pinnedCommentId);
    for (var i = 0; i < orderedComments.length; i++) {
      commentsListEl.appendChild(renderComment(orderedComments[i], 0));
    }

    requestAnimationFrame(function () {
      clampAllCommentTexts(commentsListEl);
      if (pendingTargetCommentId > 0) {
        setTimeout(function () {
          if (focusTargetComment(pendingTargetCommentId)) {
            pendingTargetCommentId = 0;
          }
        }, 40);
      }
    });
  }

  document.addEventListener('emotes-ready', function () {
    if (!commentsListEl) return;
    var texts = commentsListEl.querySelectorAll('.comment-text:not(.deleted)');
    for (var i = 0; i < texts.length; i++) {
      var el = texts[i];
      var raw = el.textContent;
      // Рендерим всегда: слова-эмоуты работают без двоеточий (Twitch-режим).
      applyEmotes(el, raw);
      renderCommentLinks(el);
      if (window.HashtagUtils) window.HashtagUtils.renderInElement(el);
    }
  });

  function setExpandedToggleText(toggleBtn) {
    if (!toggleBtn) return;
    toggleBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"></polyline></svg><span>Скрыть ответы</span>';
  }

  function expandCommentAncestors(commentEl) {
    var node = commentEl;
    while (node) {
      var hidden = node.closest('.replies-hidden-container');
      if (!hidden) break;

      hidden.style.display = 'block';
      var parent = hidden.parentElement;
      if (parent) {
        var children = parent.children;
        for (var i = 0; i < children.length; i++) {
          if (children[i].classList && children[i].classList.contains('replies-toggle-btn')) {
            setExpandedToggleText(children[i]);
            children[i].style.display = '';
          }
        }
      }
      node = parent;
    }
  }

  function focusTargetComment(commentId) {
    if (!commentId || !commentsListEl) return false;
    var selector = '.comment-item[data-comment-id="' + String(commentId) + '"]';
    var target = commentsListEl.querySelector(selector);
    if (!target) return false;

    expandCommentAncestors(target);

    target.classList.remove('target-highlight');
    void target.offsetWidth;
    target.classList.add('target-highlight');

    try {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (_) {
      target.scrollIntoView();
    }

    setTimeout(function () {
      if (target) target.classList.remove('target-highlight');
    }, 2600);

    return true;
  }

  function renderComment(comment, depth) {
    var maxDepth = 5;
    var item = document.createElement('div');
    item.className = 'comment-item';
    item.id = 'comment-' + String(comment.id);
    item.setAttribute('data-comment-id', comment.id);

    var isDeleted = comment.is_deleted;
    var canDelete = !isDeleted && currentUser && (
      currentUser === comment.author.login ||
      currentUser === ownerLogin ||
      canModerateComments
    );


    var voteCol = document.createElement('div');
    voteCol.className = 'comment-vote-col-row';

    var upVote = document.createElement('button');
    upVote.className = 'comment-vote-btn vote-up' + (comment.user_vote === 'up' ? ' active' : '');
    var upImgSrc = comment.user_vote === 'up' ? '/static/image/btn-arrow.svg' : '/static/image/btn-arrow-off.svg';
    upVote.innerHTML = '<img src="' + upImgSrc + '" width="18" height="18" alt="up" class="btn-arrow arrow-up">';
    upVote.addEventListener('click', makeCommentVoteHandler(comment.id, 'up', voteCol));

    var scoreSpan = document.createElement('span');
    scoreSpan.className = 'comment-score';
    if (comment.user_vote === 'up') scoreSpan.classList.add('score-up');
    else if (comment.user_vote === 'down') scoreSpan.classList.add('score-down');
    scoreSpan.textContent = comment.score;

    var downVote = document.createElement('button');
    downVote.className = 'comment-vote-btn vote-down' + (comment.user_vote === 'down' ? ' active' : '');
    var downImgSrc = comment.user_vote === 'down' ? '/static/image/btn-arrow.svg' : '/static/image/btn-arrow-off.svg';
    downVote.innerHTML = '<img src="' + downImgSrc + '" width="18" height="18" alt="down" class="btn-arrow arrow-down">';
    downVote.addEventListener('click', makeCommentVoteHandler(comment.id, 'down', voteCol));

    voteCol.appendChild(upVote);
    voteCol.appendChild(scoreSpan);
    voteCol.appendChild(downVote);


    var bodyDiv = document.createElement('div');
    bodyDiv.className = 'comment-body';



    var avatarCol = document.createElement('div');
    avatarCol.className = 'comment-avatar-col';
    
    var avatarImg = document.createElement('img');
    avatarImg.className = 'comment-author-avatar';
    avatarImg.src = comment.author.avatar || '/static/image/user.svg';
    avatarImg.alt = esc(comment.author.name);
    avatarImg.onerror = function () { this.src = '/static/image/user.svg'; };
    
    avatarCol.appendChild(avatarImg);
    item.appendChild(avatarCol);

    var meta = document.createElement('div');
    meta.className = 'comment-meta';


    var nameLink = document.createElement('a');
    nameLink.className = 'comment-author-name';
    nameLink.textContent = comment.author.name || comment.author.login;
    nameLink.href = '/@' + encodeURIComponent(comment.author.login);

    var timeSpan = document.createElement('a');
    timeSpan.className = 'comment-time';
    timeSpan.textContent = timeAgo(comment.created_at);
    timeSpan.href = '/' + encodeURIComponent(shortCode) + '#comment-' + comment.id;
    timeSpan.addEventListener('click', function (e) {
      e.preventDefault();
      history.replaceState(null, '', '#comment-' + comment.id);
      focusTargetComment(comment.id);
    });

    if (comment.author && comment.author.badge_icon) {
      var badgeImg = document.createElement('img');
      badgeImg.className = 'user-badge-icon';
      badgeImg.src = comment.author.badge_icon;
      badgeImg.alt = comment.author.badge_name || '';
      badgeImg.title = comment.author.badge_name || '';
      var badgeWrap = document.createElement('span');
      badgeWrap.className = 'badge-name-wrap';
      badgeWrap.appendChild(badgeImg);
      badgeWrap.appendChild(nameLink);
      meta.appendChild(badgeWrap);
    } else {
      meta.appendChild(nameLink);
    }
    if (ownerLogin && !isAnonymousPost && comment.author && comment.author.login === ownerLogin) {
      var authorBadge = document.createElement('span');
      authorBadge.className = 'comment-author-badge';
      authorBadge.textContent = 'Автор';
      meta.appendChild(authorBadge);
    }
    if (depth === 0 && pinnedCommentId === comment.id) {
      var pinnedBadge = document.createElement('span');
      pinnedBadge.className = 'comment-pinned-badge';
      pinnedBadge.textContent = 'Закреплено автором';
      meta.appendChild(pinnedBadge);
    }
    meta.appendChild(timeSpan);


    var contentP = document.createElement('p');
    contentP.className = 'comment-text' + (isDeleted ? ' deleted' : '');
    applyEmotes(contentP, comment.content);
    renderCommentLinks(contentP);
    if (window.HashtagUtils && !isDeleted) window.HashtagUtils.renderInElement(contentP);

    item.appendChild(bodyDiv);
    bodyDiv.appendChild(meta);
    bodyDiv.appendChild(contentP);


    var actionsDiv = document.createElement('div');
    actionsDiv.className = 'comment-actions';
    

    actionsDiv.appendChild(voteCol);
    
    if (!isDeleted && currentUser && !interactionsDisabled) {

      var replyBtn = document.createElement('button');
      replyBtn.className = 'comment-action-btn';
      replyBtn.innerHTML = '<span>Ответить</span>';
      replyBtn.addEventListener('click', function () {
        toggleReplyForm(item, comment);
      });
      actionsDiv.appendChild(replyBtn);


      var now = Math.floor(Date.now() / 1000);
      var canEdit = (currentUser === comment.author.login) && ((now - comment.created_at) < 300);

      if (canEdit) {
        var editBtn = document.createElement('button');
        editBtn.className = 'comment-action-btn';
        editBtn.innerHTML = '<span>Редактировать</span>';
        editBtn.addEventListener('click', function () {
          toggleEditForm(item, comment, contentP);
        });
        actionsDiv.appendChild(editBtn);
      }

      if (canDelete) {
        var delBtn = document.createElement('button');
        delBtn.className = 'comment-action-btn';
        delBtn.innerHTML = '<span>Удалить</span>';
        delBtn.addEventListener('click', function () {
          deleteComment(comment.id);
        });
        actionsDiv.appendChild(delBtn);
      }

      if ((currentUser === ownerLogin || canModerateComments) && !isAnonymousPost && comment.parent_id === null) {
        var isPinned = pinnedCommentId === comment.id;
        var pinBtn = document.createElement('button');
        pinBtn.className = 'comment-action-btn' + (isPinned ? ' active' : '');
        if (isPinned) {
          pinBtn.innerHTML = '<span>Открепить</span>';
          pinBtn.addEventListener('click', function () { unpinComment(); });
        } else {
          pinBtn.innerHTML = '<span>Закрепить</span>';
          pinBtn.addEventListener('click', (function (cid) { return function () { pinComment(cid); }; })(comment.id));
        }
        actionsDiv.appendChild(pinBtn);
      }

      if (canBanUsers && comment.author && comment.author.login && comment.author.login !== currentUser) {
        var banBtn = document.createElement('button');
        banBtn.className = 'comment-action-btn';
        banBtn.innerHTML = '<span>Заблокировать</span>';
        banBtn.addEventListener('click', function () {
          banUserFromComment(comment.author.login);
        });
        actionsDiv.appendChild(banBtn);
      }

    }
    bodyDiv.appendChild(actionsDiv);


    if (comment.replies && comment.replies.length > 0) {
      var repliesContainer = document.createElement('div');
      repliesContainer.className = depth >= maxDepth ? 'comment-replies comment-replies-max-depth' : 'comment-replies';

      if (depth === 0) {
        var hiddenContainer = document.createElement('div');
        hiddenContainer.style.display = 'none';
        hiddenContainer.className = 'replies-hidden-container';

        for (var i = 0; i < comment.replies.length; i++) {
          hiddenContainer.appendChild(renderComment(comment.replies[i], depth + 1));
        }

        var totalReplies = countAllReplies(comment);
        var word = getDeclension(totalReplies, ['ответ', 'ответа', 'ответов']);

        var toggleBtn = document.createElement('button');
        toggleBtn.className = 'replies-toggle-btn';
        toggleBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg><span>Показать ' + totalReplies + ' ' + word + '</span>';

        var bottomToggleBtn = document.createElement('button');
        bottomToggleBtn.className = 'replies-toggle-btn replies-toggle-btn-bottom';
        bottomToggleBtn.style.display = 'none';

        function syncToggles(hc, topBtn, botBtn, ci) {
          if (hc.style.display === 'none') {
            hc.style.display = 'block';
            setExpandedToggleText(topBtn);
            setExpandedToggleText(botBtn);
            botBtn.style.display = '';
          } else {
            hc.style.display = 'none';
            botBtn.style.display = 'none';
            var count = hc.querySelectorAll('.comment-item').length;
            var w = getDeclension(count, ['ответ', 'ответа', 'ответов']);
            var collapsedHtml = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg><span>Показать ' + count + ' ' + w + '</span>';
            topBtn.innerHTML = collapsedHtml;
            botBtn.innerHTML = collapsedHtml;
            try { ci.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (_) {}
          }
        }

        toggleBtn.addEventListener('click', (function (hc, tb, bb, ci) {
          return function () { syncToggles(hc, tb, bb, ci); };
        })(hiddenContainer, toggleBtn, bottomToggleBtn, item));

        bottomToggleBtn.addEventListener('click', (function (hc, tb, bb, ci) {
          return function () { syncToggles(hc, tb, bb, ci); };
        })(hiddenContainer, toggleBtn, bottomToggleBtn, item));

        repliesContainer.appendChild(toggleBtn);
        repliesContainer.appendChild(hiddenContainer);
        repliesContainer.appendChild(bottomToggleBtn);
      } else {
        for (var i = 0; i < comment.replies.length; i++) {
          repliesContainer.appendChild(renderComment(comment.replies[i], depth + 1));
        }
      }

      bodyDiv.appendChild(repliesContainer);
    }

    return item;
  }

  // Find a form that belongs to THIS comment's own body (a direct child), never a nested
  // reply's form. `excludeCls` lets the reply-form lookup skip edit forms, which deliberately
  // share the .reply-form class for styling but own their comment's text show/hide state.
  function findOwnForm(bodyEl, cls, excludeCls) {
    if (!bodyEl) return null;
    var kids = bodyEl.children;
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (k.classList && k.classList.contains(cls) && (!excludeCls || !k.classList.contains(excludeCls))) {
        return k;
      }
    }
    return null;
  }

  function toggleEditForm(commentEl, comment, textEl) {
    var ownBody = commentEl.querySelector('.comment-body');
    if (findOwnForm(ownBody, 'edit-form')) return;


    textEl.style.display = 'none';
    var actionsRow = commentEl.querySelector('.comment-actions');
    if (actionsRow) actionsRow.style.display = 'none';

    var form = document.createElement('form');
    form.className = 'edit-form reply-form';

    var input = document.createElement('textarea');
    input.className = 'reply-input';
    input.value = comment.content;
    input.rows = 2;
    input.maxLength = 2000;
    input.autocomplete = 'off';
    attachHashtagAutocomplete(input);
    if (window.EmotePicker) window.EmotePicker.attach(input);

    var submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'reply-submit-btn';
    submitBtn.textContent = 'Сохранить';

    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'reply-cancel-btn';
    cancelBtn.textContent = 'Отмена';

    input.addEventListener('input', function () {
      submitBtn.disabled = !input.value.trim();
      autoResizeCommentInput(input);
    });

    input.addEventListener('focus', function () {
      autoResizeCommentInput(input);
    });

    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        form.dispatchEvent(new Event('submit', { cancelable: true }));
      }
    });

    // Trigger initial resize
    setTimeout(function () { autoResizeCommentInput(input); }, 0);

    cancelBtn.addEventListener('click', function () {
      form.remove();
      textEl.style.display = 'block';
      if (actionsRow) actionsRow.style.display = 'flex';
    });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = input.value.trim();
      if (!text) return;


      fetch('/api/comment/' + comment.id, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': getCsrfToken() },
        body: JSON.stringify({ content: text })
      })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          if (data.success) {
            comment.content = data.content;
            applyEmotes(textEl, data.content);
            renderCommentLinks(textEl);
            form.remove();
            textEl.style.display = 'block';
            if (actionsRow) actionsRow.style.display = 'flex';
            clampCommentText(textEl);
            if (window.Notify) Notify.show('success', 'Комментарий обновлен');
          } else {
            if (window.Notify) Notify.show('error', data.error || 'Ошибка');
          }
        })
        .catch(function () {
          if (window.Notify) Notify.show('error', 'Ошибка сети');
        });
    });

    form.appendChild(input);
    if (sevenTvChannel && window.EmotePicker && window.EmotePicker.loaded) {
      var editEmoteBtn = document.createElement('button');
      editEmoteBtn.type = 'button';
      editEmoteBtn.className = 'emote-btn';
      editEmoteBtn.title = '7TV смайлики';
      editEmoteBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 13s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>';
      form.appendChild(editEmoteBtn);
      window.EmotePicker.attach(input);
      window.EmotePicker.attachPickerBtn(editEmoteBtn, input);
    }
    form.appendChild(submitBtn);
    form.appendChild(cancelBtn);

    textEl.parentNode.insertBefore(form, textEl.nextSibling);
    input.focus();
  }

  function toggleReplyForm(commentEl, comment) {

    var bodyEl = commentEl.querySelector('.comment-body');
    if (!bodyEl) return;

    // Toggle off only THIS comment's own reply form. Scoped to a direct child so a nested
    // reply's open form is never matched, and excluding edit forms so an in-progress edit
    // (which shares the .reply-form class) is never torn down here.
    var existing = findOwnForm(bodyEl, 'reply-form', 'edit-form');
    if (existing) {
      existing.remove();
      return;
    }

    // Keep at most one reply form open across the page. Never remove edit forms: they share
    // the .reply-form class but are restored only through their own cancel/save handlers, so
    // sweeping them here would strand the comment's text hidden with the edit text lost.
    var allForms = document.querySelectorAll('.reply-form:not(.edit-form)');
    for (var i = 0; i < allForms.length; i++) {
      allForms[i].remove();
    }

    var form = document.createElement('form');
    form.className = 'reply-form';

    var input = document.createElement('textarea');
    input.className = 'reply-input';
    input.placeholder = 'Ответить ' + esc(comment.author.name) + '...';
    input.rows = 2;
    input.maxLength = 2000;
    input.autocomplete = 'off';
    attachHashtagAutocomplete(input);
    if (window.EmotePicker) window.EmotePicker.attach(input);

    var submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'reply-submit-btn';
    submitBtn.textContent = 'Ответить';
    submitBtn.disabled = true;

    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'reply-cancel-btn';
    cancelBtn.textContent = 'Отмена';

    input.addEventListener('input', function () {
      submitBtn.disabled = !input.value.trim();
      autoResizeCommentInput(input);
    });

    input.addEventListener('focus', function () {
      autoResizeCommentInput(input);
    });

    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        form.dispatchEvent(new Event('submit', { cancelable: true }));
      }
    });

    // Trigger initial resize
    setTimeout(function () { autoResizeCommentInput(input); }, 0);

    cancelBtn.addEventListener('click', function () {
      form.remove();
    });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = input.value.trim();
      if (!text) return;
      // Let submitComment own the form lifecycle: it removes the form only on a confirmed
      // success and keeps it (with the text intact) on failure or while another submit is busy.
      submitComment(text, comment.id, form, submitBtn);
    });

    form.appendChild(input);
    if (sevenTvChannel && window.EmotePicker && window.EmotePicker.loaded) {
      var replyEmoteBtn = document.createElement('button');
      replyEmoteBtn.type = 'button';
      replyEmoteBtn.className = 'emote-btn';
      replyEmoteBtn.title = '7TV смайлики';
      replyEmoteBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 13s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>';
      form.appendChild(replyEmoteBtn);
      window.EmotePicker.attach(input);
      window.EmotePicker.attachPickerBtn(replyEmoteBtn, input);
    }
    form.appendChild(submitBtn);
    form.appendChild(cancelBtn);

    var repliesDiv = bodyEl.querySelector('.comment-replies');
    if (repliesDiv) {
      bodyEl.insertBefore(form, repliesDiv);
    } else {
      bodyEl.appendChild(form);
    }

    input.focus();
  }

  function makeCommentVoteHandler(commentId, direction, voteCol) {
    return function () {
      if (!currentUser) {
        if (window.Notify) Notify.show('info', 'Войдите, чтобы голосовать');
        return;
      }
      // In-flight guard, scoped per comment (state lives on the shared voteCol element): one
      // request at a time so the last-clicked direction wins instead of the last-resolving one.
      if (voteCol._voteInFlight) return;
      voteCol._voteInFlight = true;
      var upBtnEl = voteCol.querySelector('.vote-up');
      var downBtnEl = voteCol.querySelector('.vote-down');
      if (upBtnEl) upBtnEl.disabled = true;
      if (downBtnEl) downBtnEl.disabled = true;
      fetch('/api/comment/' + commentId + '/vote', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': getCsrfToken() },
        body: JSON.stringify({ vote: direction })
      })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          if (data.success) {

            var upBtn = voteCol.querySelector('.vote-up');
            var downBtn = voteCol.querySelector('.vote-down');
            var scoreSpan = voteCol.querySelector('.comment-score');
            if (scoreSpan) {
              scoreSpan.textContent = data.score;
              scoreSpan.classList.remove('score-up', 'score-down');
              if (data.user_vote === 'up') scoreSpan.classList.add('score-up');
              else if (data.user_vote === 'down') scoreSpan.classList.add('score-down');
            }
            if (upBtn) {
              upBtn.classList.toggle('active', data.user_vote === 'up');
              var upArrow = upBtn.querySelector('img.btn-arrow, svg.btn-arrow');
              if (upArrow && upArrow.tagName.toLowerCase() === 'img') {
                upArrow.src = data.user_vote === 'up' ? '/static/image/btn-arrow.svg' : '/static/image/btn-arrow-off.svg';
              }
            }
            if (downBtn) {
              downBtn.classList.toggle('active', data.user_vote === 'down');
              var downArrow = downBtn.querySelector('img.btn-arrow, svg.btn-arrow');
              if (downArrow && downArrow.tagName.toLowerCase() === 'img') {
                downArrow.src = data.user_vote === 'down' ? '/static/image/btn-arrow.svg' : '/static/image/btn-arrow-off.svg';
              }
            }
          } else {
            if (window.Notify) Notify.show('error', data.error || 'Ошибка');
          }
        })
        .catch(function () {
          if (window.Notify) Notify.show('error', 'Ошибка сети');
        })
        .then(function () {
          voteCol._voteInFlight = false;
          if (upBtnEl) upBtnEl.disabled = false;
          if (downBtnEl) downBtnEl.disabled = false;
        });
    };
  }

  function pinComment(commentId) {
    fetch('/api/post/' + encodeURIComponent(shortCode) + '/pin_comment', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': getCsrfToken() },
      body: JSON.stringify({ comment_id: commentId })
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data.success) {
          pinnedCommentId = data.pinned_comment_id || commentId;
          loadComments();
          if (window.Notify) Notify.show('success', 'Комментарий закреплён');
        } else {
          if (window.Notify) Notify.show('error', data.error || 'Ошибка');
        }
      })
      .catch(function () {
        if (window.Notify) Notify.show('error', 'Ошибка сети');
      });
  }

  function unpinComment() {
    fetch('/api/post/' + encodeURIComponent(shortCode) + '/unpin_comment', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': getCsrfToken() },
      body: JSON.stringify({})
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data.success) {
          pinnedCommentId = 0;
          loadComments();
          if (window.Notify) Notify.show('success', 'Комментарий откреплён');
        } else {
          if (window.Notify) Notify.show('error', data.error || 'Ошибка');
        }
      })
      .catch(function () {
        if (window.Notify) Notify.show('error', 'Ошибка сети');
      });
  }

  function deleteComment(commentId) {
    // The server soft-deletes any comment that has replies (the branch stays as a
    // '[комментарий удалён]' placeholder to preserve other users' answers) and only
    // hard-deletes a childless leaf — so the confirmation must not promise to remove replies.
    if (!confirm('Удалить комментарий? Ответы на него сохранятся.')) return;

    fetch('/api/comment/' + commentId, {
      method: 'DELETE',
      headers: { 'X-CSRF-Token': getCsrfToken() },
      credentials: 'same-origin'
    })
      .then(function (r) {
        return r.json().then(function (data) { return { ok: r.ok, data: data }; });
      })
      .then(function (res) {
        var data = res.data || {};
        if (res.ok && data.success) {
          // The DELETE response carries no post-delete state (only { success: true }), and the
          // server may soft-delete (keep the subtree, count unchanged) or hard-delete a leaf
          // (count -1). Deriving that from the DOM subtree size diverges from server truth, so
          // re-sync from the server — the single source of truth — instead of guessing locally.
          loadComments();
          if (window.Notify) Notify.show('success', 'Комментарий удалён');
        } else {
          if (window.Notify) Notify.show('error', data.error || 'Ошибка');
        }
      })
      .catch(function () {
        if (window.Notify) Notify.show('error', 'Ошибка сети');
      });
  }

  function banUserFromComment(targetLogin) {
    if (!canBanUsers || !targetLogin) return;

    var choice = prompt('Выберите действие:\n1 — Заблокировать\n2 — Заблокировать и удалить всё', '1');
    if (choice === null) return;

    choice = String(choice || '').trim();
    if (choice !== '1' && choice !== '2') {
      if (window.Notify) Notify.show('error', 'Выберите 1 или 2');
      return;
    }

    var mode = choice === '2' ? 'delete' : 'hidden';
    var reason = prompt('Причина блокировки (необязательно):', '');
    if (reason === null) reason = '';

    var csrf = getCsrfToken();
    var headers = { 'Content-Type': 'application/json' };
    if (csrf) headers['X-CSRF-Token'] = csrf;

    fetch('/admin/ban_user', {
      method: 'POST',
      credentials: 'same-origin',
      headers: headers,
      body: JSON.stringify({
        login: targetLogin,
        reason: reason || '',
        mode: mode
      })
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data && data.success) {
          if (window.Notify) {
            Notify.show('success', mode === 'delete' ? 'Пользователь заблокирован и контент удалён' : 'Пользователь заблокирован');
          }
          loadComments();
          return;
        }
        if (window.Notify) Notify.show('error', (data && data.error) ? data.error : 'Ошибка блокировки');
      })
      .catch(function () {
        if (window.Notify) Notify.show('error', 'Ошибка сети');
      });
  }



  if (shortCode) {
    loadComments();
  }
})();
