


(function () {
    var state = { maxSizeBytes: 0, get files() { return state._files; }, set files(v) { state._files = v || []; }, _files: [] };
    function init() { var bodyEl = document.body; state.maxSizeBytes = Number(bodyEl && bodyEl.getAttribute('data-max-size')) || 0; state.files = []; }
    window.UploadState = { init: init, get: function () { return state; }, clear: function () { state.files = []; } };
})();

function _uploadLimitMb() {
    var st = window.UploadState && window.UploadState.get ? window.UploadState.get() : null;
    var maxBytes = st && st.maxSizeBytes ? Number(st.maxSizeBytes) : 0;
    if (!maxBytes || maxBytes <= 0) return 0;
    return Math.max(1, Math.floor(maxBytes / 1024 / 1024));
}

function _formatFileSize(bytes) {
    var b = Number(bytes) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(b < 10 * 1024 ? 1 : 0) + ' KB';
    return (b / 1024 / 1024).toFixed(1) + ' MB';
}


(function () {
    function render() {
        var st = window.UploadState.get();
        var section = document.getElementById('current-section');
        var grid = document.getElementById('current-grid');
        var indicator = document.getElementById('file-count-indicator');
        var nextBtn = document.getElementById('next-btn');
        var dropInner = document.getElementById('drag-drop-zone');
        var fileInput = document.getElementById('file-input');
        var chooseBtn = document.getElementById('choose-file-btn');

        // The upload form only exists for logged-in users; for guests index.html
        // renders a "log in" screen instead. Bail out before touching the form
        // nodes so the script doesn't throw on the guest page.
        if (!section || !grid) return;

        document.querySelectorAll('.current-item').forEach(function (item) {
            item.classList.remove('error-highlight');
        });

        if (st.files.length === 0) {
            section.classList.add('hidden');
            document.body.classList.remove('has-current');
        } else {
            section.classList.remove('hidden');
            document.body.classList.add('has-current');
        }

        if (nextBtn) {
            var isUploading = nextBtn.hasAttribute('data-uploading');
            if (!st.files || st.files.length === 0) {
                nextBtn.disabled = true;
                nextBtn.classList.add('disabled');
                nextBtn.setAttribute('aria-disabled', 'true');
                if (!isUploading) nextBtn.textContent = 'Добавьте файл';
            } else {
                nextBtn.disabled = false;
                nextBtn.classList.remove('disabled');
                nextBtn.removeAttribute('aria-disabled');
                if (!isUploading) nextBtn.textContent = (st.files.length > 1) ? 'Загрузить файлы' : 'Загрузить файл';
            }
        }

        var maxFiles = parseInt(document.body.dataset.albumMaxFiles, 10) || 10;
        var isMaxFiles = st.files.length >= maxFiles;

        if (dropInner) {
            if (isMaxFiles) {
                dropInner.classList.add('disabled');
            } else {
                dropInner.classList.remove('disabled');
            }
        }

        if (fileInput) {
            fileInput.disabled = isMaxFiles;
        }

        if (chooseBtn) {
            chooseBtn.disabled = isMaxFiles;
            chooseBtn.textContent = isMaxFiles ? 'Достигнут лимит' : 'Выбрать файл';
        }

        if (indicator && st.files.length > 1) {
            indicator.textContent = '(' + st.files.length + '/' + maxFiles + ')';
            if (st.files.length >= maxFiles) {
                indicator.classList.add('file-count-danger');
                indicator.classList.remove('file-count-success');
            } else {
                indicator.classList.add('file-count-success');
                indicator.classList.remove('file-count-danger');
            }
        } else if (indicator) {
            indicator.textContent = '';
        }



        grid.innerHTML = '';
        var frag = document.createDocumentFragment();
        st.files.forEach(function (f, idx) {
            var size = _formatFileSize(f.size);
            var type = (f.type && f.type.indexOf('image/') === 0) ? 'IMAGE' : (f.type && f.type.indexOf('video/') === 0) ? 'VIDEO' : (f.type && f.type.indexOf('audio/') === 0) ? 'AUDIO' : 'FILE';
            var name = String(f.name || 'file');

            var item = document.createElement('div');
            item.className = 'current-item';
            item.setAttribute('data-file-index', String(idx));

            var left = document.createElement('div');
            left.className = 'current-left';

            var iconWrap = document.createElement('div');
            iconWrap.className = 'current-icon-wrap current-icon-' + type.toLowerCase();

            var badgeImg = document.createElement('img');
            if (type === 'AUDIO') {
                badgeImg.src = '/static/image/current-audio-icon.svg';
                badgeImg.alt = 'AUDIO';
                badgeImg.className = 'current-audio-icon';
            } else if (type === 'IMAGE') {
                badgeImg.src = '/static/image/current-image-icon.svg';
                badgeImg.alt = 'IMAGE';
                badgeImg.className = 'current-image-icon';
            } else if (type === 'VIDEO') {
                badgeImg.src = '/static/image/current-video-icon.svg';
                badgeImg.alt = 'VIDEO';
                badgeImg.className = 'current-video-icon';
            } else {
                badgeImg.src = '/static/image/feed-file-icon.svg';
                badgeImg.alt = 'FILE';
                badgeImg.className = 'current-file-icon';
            }

            iconWrap.appendChild(badgeImg);
            left.appendChild(iconWrap);

            var innerDiv = document.createElement('div');
            innerDiv.className = 'current-info';
            var titleDiv = document.createElement('div');
            titleDiv.className = 'current-file-title';
            titleDiv.textContent = name;
            titleDiv.title = name;

            var metaDiv = document.createElement('div');
            metaDiv.className = 'current-meta';

            var sizeSpan = document.createElement('span');
            sizeSpan.className = 'current-size';
            sizeSpan.textContent = size;
            metaDiv.appendChild(sizeSpan);

            innerDiv.appendChild(titleDiv);
            innerDiv.appendChild(metaDiv);
            left.appendChild(innerDiv);

            var actions = document.createElement('div');
            actions.className = 'current-actions';
            var removeBtn = document.createElement('button');
            removeBtn.className = 'current-remove';
            removeBtn.setAttribute('data-idx', String(idx));
            var removeImg = document.createElement('img');
            removeImg.src = '/static/image/delete-icon.svg';
            removeImg.alt = 'Удалить';
            removeBtn.appendChild(removeImg);
            actions.appendChild(removeBtn);

            item.appendChild(left);
            item.appendChild(actions);
            frag.appendChild(item);
        });
        grid.appendChild(frag);
        Array.prototype.forEach.call(grid.querySelectorAll('.current-remove'), function (btn) {
            btn.addEventListener('click', function () {
                var st = window.UploadState.get();
                var i = Number(this.getAttribute('data-idx'));
                st.files.splice(i, 1);
                updateFileInput();
                render();
            });
        });
    }
    function updateFileInput() {
        var st = window.UploadState.get();
        var fileInput = document.getElementById('file-input');
        var dt = new DataTransfer();
        st.files.forEach(function (f) { dt.items.add(f); });
        fileInput.files = dt.files;
    }
    function handleNewFiles(fileList) {
        var st = window.UploadState.get();
        if (!fileList || !fileList.length) return;
        var maxFiles = parseInt(document.body.dataset.albumMaxFiles, 10) || 10;

        if (st.files.length >= maxFiles) {
            alert('Достигнут максимум ' + maxFiles + ' файлов');
            return;
        }

        var availableSlots = maxFiles - st.files.length;
        var filesToAdd = [];
        var rejectedCount = 0;

        for (var i = 0; i < fileList.length; i++) {
            var f = fileList[i];
            if (st.maxSizeBytes > 0 && f.size > st.maxSizeBytes) {
                var safeName = String(f.name || 'файл');
                var limitMb = _uploadLimitMb();
                var limitText = limitMb > 0 ? (limitMb + ' МБ') : 'без ограничений';
                alert('Файл "' + safeName + '" слишком большой. Максимальный размер — ' + limitText + '.');
                return;
            }

            if (filesToAdd.length < availableSlots) {
                filesToAdd.push(f);
            } else {
                rejectedCount++;
            }
        }

        for (var j = 0; j < filesToAdd.length; j++) {
            st.files.push(filesToAdd[j]);
        }

        if (rejectedCount > 0) {
            var maxFiles = parseInt(document.body.dataset.albumMaxFiles, 10) || 10;
            alert('Загружены первые ' + filesToAdd.length + ' файлов. ' + rejectedCount + ' файлов отклонены (максимум ' + maxFiles + ' файлов).');
        }

        updateFileInput(); render();
    }
    function init() {
        var fileInput = document.getElementById('file-input');
        var dropZone = document.getElementById('drag-drop-zone');
        var chooseBtn = document.getElementById('choose-file-btn');
        // No upload form on the page (guest / logged-out view) — nothing to wire up.
        if (!fileInput || !dropZone) return;
        fileInput.addEventListener('change', function () { handleNewFiles(this.files); });
        dropZone.addEventListener('click', function (e) {
            if (e.target && e.target.closest('.choose-btn')) return;
            var st = window.UploadState.get();
            var maxFiles = parseInt(document.body.dataset.albumMaxFiles, 10) || 10;
            if (st.files.length >= maxFiles) return;
            fileInput.click();
        });
        if (chooseBtn) {
            chooseBtn.addEventListener('click', function (e) {
                e.preventDefault();
                var st = window.UploadState.get();
                var maxFiles = parseInt(document.body.dataset.albumMaxFiles, 10) || 10;
                if (st.files.length >= maxFiles) return;
                if (fileInput) fileInput.click();
            });
        }
        ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(function (ev) { dropZone.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); }); });
        dropZone.addEventListener('drop', function (e) {
            var st = window.UploadState.get();
            var maxFiles = parseInt(document.body.dataset.albumMaxFiles, 10) || 10;
            if (st.files.length >= maxFiles) return;
            if (e.dataTransfer && e.dataTransfer.files) handleNewFiles(e.dataTransfer.files);
        });
        function mimeToExtension(mime) { if (!mime) return '.bin'; if (mime === 'image/png') return '.png'; if (mime === 'image/jpeg') return '.jpg'; if (mime === 'image/gif') return '.gif'; if (mime === 'video/mp4') return '.mp4'; if (mime === 'audio/mpeg') return '.mp3'; return '.bin'; }
        function isAllowedMimeType(mime) { var allowed = ['image/png', 'image/jpeg', 'image/gif', 'video/mp4', 'audio/mpeg']; return allowed.indexOf(mime) !== -1; }
        document.addEventListener('paste', function (e) {
            var t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return; var clipboard = e.clipboardData || window.clipboardData; if (!clipboard || !clipboard.items) return; var filesFromClipboard = []; for (var i = 0; i < clipboard.items.length; i++) { var item = clipboard.items[i]; if (item.kind === 'file') { var blob = item.getAsFile(); if (blob && isAllowedMimeType(blob.type)) { var ext = mimeToExtension(blob.type); var name = 'pasted-' + Date.now() + ext; try { var file = new File([blob], name, { type: blob.type || 'application/octet-stream' }); filesFromClipboard.push(file); } catch (err) { blob.name = name; filesFromClipboard.push(blob); } } } } if (filesFromClipboard.length) {
                handleNewFiles(filesFromClipboard);
            }
        });
    }
    window.UploadFiles = { init: init, render: render };
})();


(function () {
    function init() {
        var btn = document.getElementById('next-btn');
        if (!btn) return;

        var titleEl = document.getElementById('title');
        var descEl = document.getElementById('desc');
        var titleCounter = document.getElementById('title-counter');
        var descCounter = document.getElementById('desc-counter');
        var TITLE_LIMIT = 100;
        var DESC_LIMIT = 1000;
        function updateTitleCounter() {
            if (!titleEl || !titleCounter) return;
            var len = (titleEl.value || '').length;
            titleCounter.textContent = len + '/' + TITLE_LIMIT;

            if (len > 20) {
                titleCounter.classList.remove('hidden');
            } else {
                titleCounter.classList.add('hidden');
            }
        }
        function updateDescCounter() {
            if (!descEl || !descCounter) return;
            var len = (descEl.value || '').length;
            descCounter.textContent = len + '/' + DESC_LIMIT;

            if (len > 100) {
                descCounter.classList.remove('hidden');
            } else {
                descCounter.classList.add('hidden');
            }
        }
        if (titleEl) { titleEl.setAttribute('maxlength', TITLE_LIMIT); titleEl.addEventListener('input', updateTitleCounter); updateTitleCounter(); }
        if (descEl) { descEl.setAttribute('maxlength', DESC_LIMIT); descEl.addEventListener('input', updateDescCounter); updateDescCounter(); }

        var YOUTUBE_WARNING_STORAGE_KEY = 'youtube_warning_shown';
        var youtubeWarningShown = false;
        try {
            youtubeWarningShown = localStorage.getItem(YOUTUBE_WARNING_STORAGE_KEY) === '1';
        } catch (e) { }
        var ytRegex = /(?:https?:\/\/)?(?:[a-zA-Z0-9\-]+\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/\S+/i;

        function checkYoutubeLink() {
            if (youtubeWarningShown) return;
            var titleVal = titleEl ? titleEl.value : '';
            var descVal = descEl ? descEl.value : '';
            if (ytRegex.test(titleVal) || ytRegex.test(descVal)) {
                youtubeWarningShown = true;
                try { localStorage.setItem(YOUTUBE_WARNING_STORAGE_KEY, '1'); } catch (e) { }
                showYoutubeWarningModal();
            }
        }
        function showYoutubeWarningModal() {
            var modal = document.getElementById('youtube-warning-modal');
            if (modal) {
                modal.classList.add('active');
            }
        }
        function hideYoutubeWarningModal() {
            var modal = document.getElementById('youtube-warning-modal');
            if (modal) {
                modal.classList.remove('active');
            }
        }
        if (titleEl) {
            titleEl.addEventListener('input', checkYoutubeLink);
        }
        if (descEl) {
            descEl.addEventListener('input', checkYoutubeLink);
        }
        var closeBtn = document.getElementById('youtube-warning-modal-close-btn');
        if (closeBtn) {
            closeBtn.addEventListener('click', hideYoutubeWarningModal);
        }
        var btnPost = document.getElementById('youtube-btn-post');
        if (btnPost) {
            btnPost.addEventListener('click', hideYoutubeWarningModal);
        }
        var btnStream = document.getElementById('youtube-btn-stream');
        if (btnStream) {
            btnStream.addEventListener('click', function () {
                window.location.href = '/videos';
            });
        }
        var modalOverlay = document.getElementById('youtube-warning-modal');
        if (modalOverlay) {
            modalOverlay.addEventListener('click', function (e) {
                if (e.target === modalOverlay) {
                    hideYoutubeWarningModal();
                }
            });
        }
        btn.addEventListener('click', function (e) {
            e.preventDefault();
            var st = window.UploadState.get();
            var section = document.getElementById('current-section');
            var fileInput = document.getElementById('file-input');
            var titleEl = document.getElementById('title');
            var descEl = document.getElementById('desc');
            var notForStreamEl = document.getElementById('not-for-stream');
            var accessEl = document.querySelector('input[name="access"]:checked');
            var filesList = fileInput.files;
            if (!filesList || !filesList.length) { window.Notify && typeof window.Notify.show === 'function' ? window.Notify.show(null, 'Сначала выберите файлы для загрузки.') : alert('Сначала выберите файлы для загрузки.'); return; }
            var notForStream = notForStreamEl && notForStreamEl.checked;
            var title = (titleEl && titleEl.value || '').trim();
            if (!title) { title = 'Безымянный'; }
            var description = (descEl && descEl.value || '').trim();

            if (title.length > 100) title = title.substring(0, 100);
            if (description.length > 1000) description = description.substring(0, 1000);
            var accessType = accessEl ? accessEl.value : 'link';
            // NOTE: FormData is (re)built inside attemptUpload() on each try — a used
            // FormData/XHR can't be safely replayed, so each attempt gets a fresh pair.
            var originalText = btn.textContent;
            btn.setAttribute('data-uploading', '1');
            btn.disabled = true;

            var progressCircle = document.createElement('div');
            progressCircle.className = 'upload-progress-circle';
            progressCircle.innerHTML = '<svg viewBox="0 0 36 36"><circle class="progress-bg" cx="18" cy="18" r="16"></circle><circle class="progress-bar" cx="18" cy="18" r="16" stroke-dasharray="100, 100" stroke-dashoffset="100"></circle></svg><span class="progress-text">0%</span>';
            btn.textContent = '';
            btn.appendChild(progressCircle);

            // ── Auto-retry on network-level failures ─────────────────────────
            // The upload can be dropped mid-flight by the network / anti-DDoS
            // reverse-proxy (react.su) before the request ever reaches the app —
            // the user sees xhr.onerror ("Нет соединения с сервером") and it works
            // on a manual retry. We retry automatically, but SAFELY:
            //   • Only on onerror/ontimeout (a true network drop). HTTP statuses
            //     (413/429/200/4xx) go to onload and are NEVER retried.
            //   • Only when the body did NOT finish sending (uploadComplete === false).
            //     upload_multi is NOT idempotent (it creates a post/album), so if
            //     the whole body already left the browser, the server may have
            //     committed the post — a blind retry would create a DUPLICATE.
            //     In that case we stop and show a soft message instead.
            //   • With a growing pause between tries (2s, 5s) to let any
            //     proxy-side throttle window on the IP expire.
            var MAX_ATTEMPTS = 3;
            var RETRY_DELAYS_MS = [2000, 5000]; // pause BEFORE attempt 2, then 3
            var uploadComplete = false;         // did the full body leave the browser?
            // Idempotency key: generated ONCE per submission and sent unchanged on
            // every retry. The server records completed uploads under this id, so a
            // retry whose original request actually reached and committed on the
            // server returns the SAME post instead of creating a duplicate — the
            // authoritative dedup, independent of the imperfect uploadComplete signal.
            var uploadId = (window.crypto && window.crypto.randomUUID)
                ? window.crypto.randomUUID()
                : (String(Date.now()) + '-' + Math.random().toString(36).slice(2));

            function finishError(message) {
                if (window.Notify && typeof window.Notify.show === 'function') window.Notify.show('error', message);
                btn.removeAttribute('data-uploading'); btn.disabled = false; btn.textContent = originalText;
            }

            function resetProgressCircle() {
                var bar = progressCircle.querySelector('.progress-bar');
                var text = progressCircle.querySelector('.progress-text');
                if (bar) bar.style.strokeDashoffset = 100;
                if (text) text.textContent = '0%';
            }

            function attemptUpload(attemptNum) {
                uploadComplete = false;
                var formData = new FormData();
                for (var fi = 0; fi < filesList.length; fi++) { formData.append('files', filesList[fi], filesList[fi].name); }
                formData.append('blur', notForStream ? '1' : '0'); formData.append('description', description); formData.append('private', accessType === 'link' ? '1' : '0'); formData.append('title', title);
                formData.append('upload_id', uploadId);

                var xhr = new XMLHttpRequest();
                xhr.open('POST', '/upload_multi', true);
                var csrfToken = window.__CSRF_TOKEN || '';
                if (csrfToken) xhr.setRequestHeader('X-CSRF-Token', csrfToken);

                xhr.upload.onprogress = function (e) {
                    if (e.lengthComputable) {
                        var percent = Math.round((e.loaded / e.total) * 100);
                        var bar = progressCircle.querySelector('.progress-bar');
                        var text = progressCircle.querySelector('.progress-text');
                        if (bar) bar.style.strokeDashoffset = 100 - percent;
                        if (text) text.textContent = percent + '%';
                    }
                };
                // Authoritative "body fully flushed to the network" signal. Once this
                // fires the server may already be committing, so retry is gated off it.
                // (We rely on the idempotency key, not this flag, to prevent duplicates
                // in the race where the app committed but the response was lost.)
                xhr.upload.onload = function () { uploadComplete = true; };

                function handleNetworkFailure(kind) {
                    // kind: 'error' (connection dropped) | 'timeout' (stalled)
                    var canRetry = attemptNum < MAX_ATTEMPTS && !uploadComplete;
                    if (canRetry) {
                        // Retry silently — no toast. The progress ring resetting to 0%
                        // is enough feedback; a message on every attempt just nags. The
                        // user is only told if ALL attempts fail (finishError below).
                        var delay = RETRY_DELAYS_MS[attemptNum - 1] || 5000;
                        resetProgressCircle();
                        setTimeout(function () { attemptUpload(attemptNum + 1); }, delay);
                        return;
                    }
                    if (uploadComplete) {
                        // Body was fully sent — the post may have been created despite the
                        // dropped connection. Do NOT auto-resend (would duplicate). Tell the
                        // user to check before retrying manually.
                        finishError('Файл отправлен, но ответ не получен. Обновите страницу — возможно, загрузка уже прошла.');
                    } else {
                        finishError(kind === 'timeout'
                            ? 'Превышено время ожидания. Попробуйте ещё раз через минуту.'
                            : 'Соединение прервано защитой сервера. Подождите минуту и попробуйте снова.');
                    }
                }

                xhr.onload = function () {
                    var data;
                    try { data = JSON.parse(xhr.responseText); } catch (e) { data = { error: 'Ошибка сервера' }; }

                    document.querySelectorAll('.current-item').forEach(function (item) {
                        item.classList.remove('error-highlight');
                    });

                    if (xhr.status === 413) {
                        var limitMb = _uploadLimitMb();
                        var limitText = limitMb > 0 ? (limitMb + ' МБ') : 'без ограничений';
                        if (window.Notify && typeof window.Notify.show === 'function') window.Notify.show('error', 'Файл слишком большой. Максимальный размер: ' + limitText);
                        btn.removeAttribute('data-uploading'); btn.disabled = false; btn.textContent = originalText;
                        return;
                    }
                    if (xhr.status === 429) {
                        if (window.Notify && typeof window.Notify.show === 'function') window.Notify.show('error', 'Слишком много запросов. Подождите минуту');
                        btn.removeAttribute('data-uploading'); btn.disabled = false; btn.textContent = originalText;
                        return;
                    }
                    // 499 = server aborted while reading the body (ClientDisconnected)
                    // BEFORE committing anything → always safe to retry.
                    if (xhr.status === 499) {
                        handleNetworkFailure('error');
                        return;
                    }
                    // 5xx: only treat as a transient, retry-worthy failure when the
                    // body did NOT finish uploading (a proxy 502/503/504 that killed
                    // the upload mid-flight). If the body fully uploaded (uploadComplete)
                    // and the app still returned 5xx, that is a REAL server-side error
                    // for a request that was received — fall through to the generic
                    // branch so the user sees the actual error, not a misleading
                    // "maybe it succeeded, refresh" message.
                    if (xhr.status >= 500 && !uploadComplete) {
                        handleNetworkFailure('error');
                        return;
                    }

                    if (data.short_url) {
                        try {
                            sessionStorage.setItem('feed_reload', Date.now());
                            sessionStorage.setItem('uploaded_url', data.short_url);
                        } catch (e) { }


                        var redirectTo = data.redirect_url || data.short_url;


                        try {
                            if (navigator.clipboard && navigator.clipboard.writeText) {
                                navigator.clipboard.writeText(data.short_url).catch(function () { });
                            } else {
                                var textArea = document.createElement('textarea');
                                textArea.value = data.short_url;
                                textArea.className = 'clipboard-helper';
                                document.body.appendChild(textArea);
                                textArea.select();
                                document.execCommand('copy');
                                document.body.removeChild(textArea);
                            }
                        } catch (e) { }


                        setTimeout(function () {
                            window.location.href = redirectTo;
                        }, 300);
                        return;
                    } else {
                        if (typeof data.error_file_index === 'number') {
                            var safeIndex = parseInt(data.error_file_index, 10);
                            if (!isNaN(safeIndex)) {
                                var errorItem = document.querySelector('.current-item[data-file-index="' + safeIndex + '"]');
                                if (errorItem) {
                                    errorItem.classList.add('error-highlight');
                                    errorItem.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                                }
                            }
                        }

                        if (data.rejected && data.rejected.length) {
                            data.rejected.forEach(function (r) {
                                var msg = (r.filename || 'файл') + ': ' + (r.reason || 'отклонён');
                                if (r.ext) msg += ' (' + r.ext + ')';
                                if (window.Notify && typeof window.Notify.show === 'function') window.Notify.show('warn', msg);
                            });
                        }
                        if (data.error === 'forbidden_extension') {
                            var msg = (data.message || 'Формат не поддерживается');
                            if (data.forbidden_ext) msg += ' (' + data.forbidden_ext + ')';
                            if (window.Notify && typeof window.Notify.show === 'function') window.Notify.show('warn', msg);
                        } else {
                            var errorText = (data.error || 'Неизвестная ошибка');
                            if (window.Notify && typeof window.Notify.show === 'function') window.Notify.show('error', 'Ошибка загрузки: ' + errorText);
                        }
                    }
                    btn.removeAttribute('data-uploading'); btn.disabled = false; btn.textContent = originalText;
                };

                xhr.onerror = function () { handleNetworkFailure('error'); };
                xhr.ontimeout = function () { handleNetworkFailure('timeout'); };
                // NOTE: xhr.timeout is a cap on the WHOLE request (send→full response),
                // not an idle timeout — XHR has no "N seconds without progress" option.
                // We deliberately leave it at 0 (disabled): a genuine large upload on a
                // slow uplink can legitimately run for minutes, and a hard cap here would
                // manufacture false "timeout" failures. The retry path is driven by
                // onerror (the actual proxy/network drop), which is what users hit.

                xhr.send(formData);
            } // end attemptUpload

            attemptUpload(1);
        });
    }
    window.UploadSubmit = { init: init };
})();


document.addEventListener('DOMContentLoaded', function () { if (window.UploadState && typeof window.UploadState.init === 'function') { window.UploadState.init(); } if (window.UploadFiles && typeof window.UploadFiles.init === 'function') { window.UploadFiles.init(); } if (window.UploadSubmit && typeof window.UploadSubmit.init === 'function') { window.UploadSubmit.init(); } });

document.addEventListener('DOMContentLoaded', function () {
    if (window.UploadFiles && typeof window.UploadFiles.render === 'function') {
        try { window.UploadFiles.render(); } catch (e) { console.error(e); }
    }
});

document.addEventListener('DOMContentLoaded', function () {
    var channelId = document.body && document.body.getAttribute('data-7tv-channel');
    if (!channelId || !window.EmotePicker) return;
    var titleEl = document.getElementById('title');
    var descEl = document.getElementById('desc');
    EmotePicker.init(channelId);
    EmotePicker.onReady(function () {
        if (titleEl) EmotePicker.attach(titleEl);
        if (descEl) EmotePicker.attach(descEl);
    });
});