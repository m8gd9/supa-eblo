
window.isOwner = (document.body.getAttribute('data-is-owner') === 'true');

function bindModerationActions() {
    var panel = document.querySelector('.profile-moderation');
    if (!panel || panel.dataset.moderationBound) return;
    panel.dataset.moderationBound = '1';
    panel.addEventListener('click', function (event) {
        var button = event.target.closest('[data-moderation-action]');
        if (!button || !panel.contains(button)) return;
        var action = button.getAttribute('data-moderation-action');
        var login = document.body.getAttribute('data-profile-login');
        if (!window.ModerationActions) {
            if (window.Notify) Notify.show('error', 'Инструменты модерации недоступны');
            return;
        }
        window.ModerationActions.open({
            action: action,
            logins: [login],
            recordId: Number(button.getAttribute('data-record-id')),
            details: button.getAttribute('data-action-details') || '',
            onSuccess: function () { window.location.reload(); }
        });
    });
}

document.addEventListener('DOMContentLoaded', bindModerationActions);

function punishmentTime(timestamp) {
    var value = Number(timestamp);
    if (!value) return '—';
    return new Date(value * 1000).toLocaleString('ru-RU', {
        day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
}

function punishmentRemaining(expiresAt, now) {
    if (!Number(expiresAt)) return 'навсегда';
    var seconds = Number(expiresAt) - Number(now);
    if (seconds <= 0) return 'истекает';
    var days = Math.floor(seconds / 86400);
    var hours = Math.floor((seconds % 86400) / 3600);
    if (days) return days + ' д ' + hours + ' ч';
    return Math.max(1, Math.ceil(seconds / 3600)) + ' ч';
}

function renderProfilePunishments(content, data) {
    content.textContent = '';
    var permissions = data.permissions || {};
    var count = 0;

    function addRow(kind, titleText, details, action, recordId, actionLabel) {
        var row = document.createElement('div');
        row.className = 'profile-moderation-status-row profile-moderation-status-' + kind;
        var copy = document.createElement('div');
        copy.className = 'profile-moderation-status-copy';
        var title = document.createElement('strong');
        title.textContent = titleText;
        var description = document.createElement('span');
        description.textContent = details;
        copy.appendChild(title);
        copy.appendChild(description);
        row.appendChild(copy);
        if (action) {
            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'profile-moderation-action profile-moderation-status-action';
            button.setAttribute('data-moderation-action', action);
            if (recordId) button.setAttribute('data-record-id', String(recordId));
            button.setAttribute('data-action-details', details);
            button.textContent = actionLabel;
            row.appendChild(button);
        }
        content.appendChild(row);
        count += 1;
    }

    if (permissions.ban && data.ban) {
        var banDetails = (data.ban.reason || 'Причина не указана') + ' · ' +
            (data.ban.banned_by || '—') +
            (data.ban.anonymous_to_user ? ' (анонимно для пользователя)' : '') +
            ' · ' + punishmentTime(data.ban.banned_at);
        addRow('ban', 'Блокировка', banDetails, 'unban', null, 'Разблокировать');
    }
    if (permissions.suspend) {
        (data.suspensions || []).forEach(function (suspension) {
            var labels = (suspension.restriction_labels || []).join(', ') || 'Ограничения';
            var suspensionDetails = labels + ' · ещё ' +
                punishmentRemaining(suspension.expires_at, data.now) +
                (suspension.reason ? ' · ' + suspension.reason : '') + ' · ' +
                (suspension.issued_by || '—') +
                (suspension.anonymous_to_user ? ' (анонимно для пользователя)' : '');
            addRow('suspension', 'Отстранение', suspensionDetails,
                'suspension_lift', suspension.id, 'Снять');
        });
    }
    if (permissions.warn) {
        (data.warnings || []).forEach(function (warning) {
            var warningDetails = (warning.title || 'Предупреждение') +
                (warning.text ? ' · ' + warning.text : '') + ' · ' +
                (warning.issued_by || '—') +
                (warning.anonymous_to_user ? ' (анонимно для пользователя)' : '') +
                ' · ' + punishmentTime(warning.issued_at);
            addRow('warning', 'Предупреждение', warningDetails,
                'warning_revoke', warning.id, 'Отозвать');
        });
    }
    if (!count) {
        var empty = document.createElement('p');
        empty.className = 'profile-moderation-status-message';
        empty.textContent = 'Нет действующих мер.';
        content.appendChild(empty);
    }
}

function loadProfilePunishments() {
    var region = document.querySelector('[data-profile-punishments]');
    if (!region) return;
    var content = region.querySelector('[data-profile-punishments-content]');
    var login = document.body.getAttribute('data-profile-login');
    content.textContent = '';
    var loading = document.createElement('p');
    loading.className = 'profile-moderation-status-message';
    loading.textContent = 'Загрузка…';
    content.appendChild(loading);
    fetch('/admin/users/punishments/' + encodeURIComponent(login), {
        credentials: 'same-origin'
    }).then(function (response) {
        return response.json().then(function (data) {
            if (!response.ok || !data || data.success === false) {
                throw new Error((data && (data.error || data.message)) || 'Не удалось загрузить меры');
            }
            return data;
        });
    }).then(function (data) {
        renderProfilePunishments(content, data);
    }).catch(function (cause) {
        content.textContent = '';
        var failure = document.createElement('p');
        failure.className = 'profile-moderation-status-message profile-moderation-status-error';
        failure.textContent = cause && cause.message ? cause.message : 'Не удалось загрузить меры';
        content.appendChild(failure);
    });
}

document.addEventListener('DOMContentLoaded', loadProfilePunishments);

document.addEventListener('DOMContentLoaded', function () {

    // Badge overflow click (mobile tap to open/close)
    document.querySelectorAll('.badge-overflow-group').forEach(function (group) {
        group.addEventListener('click', function (e) {
            e.stopPropagation();
            var isOpen = group.classList.contains('open');
            document.querySelectorAll('.badge-overflow-group.open').forEach(function (g) { g.classList.remove('open'); });
            if (!isOpen) group.classList.add('open');
        });
    });
    document.addEventListener('click', function () {
        document.querySelectorAll('.badge-overflow-group.open').forEach(function (g) { g.classList.remove('open'); });
    });


    const editBtns = document.querySelectorAll('#edit-profile-btn');
    const modal = document.getElementById('profile-modal');
    const modalCloseBtn = document.getElementById('modal-close-btn');

    // Route the profile modal through the shared reference-counted page lock in
    // header.js. This used to fall back to bare classList.add('modal-open'), which
    // applied no freeze at all and — worse — poisoned the real lock: header.js read
    // that class as "already locked" and no-oped the next genuine lockScroll().
    // The ownership flag keeps the two close paths (close button, backdrop click)
    // from decrementing the shared counter twice for one open.
    let profileModalScrollLocked = false;

    const PROFILE_MODAL_LOCK = 'profile-edit-modal';

    function lockProfileModalScroll() {
        if (profileModalScrollLocked) return;
        profileModalScrollLocked = true;
        if (window.lockScroll) window.lockScroll(PROFILE_MODAL_LOCK);
    }

    function unlockProfileModalScroll() {
        if (!profileModalScrollLocked) return;
        profileModalScrollLocked = false;
        if (window.unlockScroll) window.unlockScroll(PROFILE_MODAL_LOCK);
    }
    const uploadArea = document.getElementById('upload-area');
    const avatarInput = document.getElementById('avatar-input');
    const telegramToggle = document.getElementById('telegram-toggle');
    const telegramStatus = document.getElementById('telegram-status');

    async function loadProfileBadges() {
        const section = document.getElementById('profile-badge-section');
        const list = document.getElementById('profile-badge-list');
        if (!section || !list) return;
        try {
            const resp = await fetch('/settings/my_badges', { credentials: 'same-origin' });
            const data = await resp.json();
            if (!data.success || !data.badges.length) { section.style.display = 'none'; return; }
            section.style.display = '';
            list.innerHTML = '';
            const noneItem = document.createElement('div');
            noneItem.className = 'profile-badge-item' + (data.badges.every(b => !b.is_active) ? ' active' : '');
            noneItem.dataset.badgeId = '';
            noneItem.title = 'Без значка';
            noneItem.innerHTML = '<span class="profile-badge-none">&#x2715;</span>';
            list.appendChild(noneItem);
            data.badges.forEach(badge => {
                const item = document.createElement('div');
                item.className = 'profile-badge-item' + (badge.is_active ? ' active' : '');
                item.dataset.badgeId = String(badge.id);
                item.title = badge.name;
                const img = document.createElement('img');
                img.src = badge.icon;
                img.alt = badge.name;
                item.appendChild(img);
                list.appendChild(item);
            });
            if (list.dataset.badgeClickBound) return;
            list.dataset.badgeClickBound = '1';
            list.addEventListener('click', async function handler(e) {
                const item = e.target.closest('.profile-badge-item');
                if (!item) return;
                const badgeId = item.dataset.badgeId ? parseInt(item.dataset.badgeId) : null;
                const csrfToken = window.__CSRF_TOKEN || '';
                try {
                    const r = await fetch('/settings/set_active_badge', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
                        credentials: 'same-origin',
                        body: JSON.stringify({ badge_id: badgeId })
                    });
                    const d = await r.json();
                    if (d.success) {
                        list.querySelectorAll('.profile-badge-item').forEach(i => i.classList.remove('active'));
                        item.classList.add('active');
                        Notify.show('success', 'Значок обновлён');
                        setTimeout(() => location.reload(), 800);
                    } else {
                        Notify.show('error', d.error || 'Ошибка');
                    }
                } catch { Notify.show('error', 'Ошибка сети'); }
            });
        } catch { section.style.display = 'none'; }
    }

    if (editBtns && editBtns.length) {
        editBtns.forEach(function (b) {
            b.addEventListener('click', function () {
                modal.classList.add('show');
                lockProfileModalScroll();
                loadProfileBadges();
            });
        });
    }
    
    if (modalCloseBtn) {
        modalCloseBtn.addEventListener('click', function () {
            modal.classList.remove('show');
            unlockProfileModalScroll();
        });
    }
    
    const avatarWrap = document.querySelector('.profile-modal-avatar-wrap');

    function ensureDeleteButton() {
        if (!avatarWrap) return;
        if (avatarWrap.querySelector('#delete-avatar-btn')) return;
        const btn = document.createElement('button');
        btn.id = 'delete-avatar-btn';
        btn.className = 'avatar-delete-btn';
        btn.title = 'Удалить фото';
        btn.textContent = '✕';
        avatarWrap.appendChild(btn);
    }

    function removeDeleteButton() {
        if (!avatarWrap) return;
        const btn = avatarWrap.querySelector('#delete-avatar-btn');
        if (btn) btn.remove();
    }

    function resetAvatarPlaceholder() {
        const icon = uploadArea && uploadArea.querySelector('.upload-icon');
        if (!icon) return;
        icon.innerHTML =
            '<div class="upload-placeholder">' +
            '<img src="/static/image/feed-image-icon.svg" alt="Upload" class="avatar-preview">' +
            '<span class="upload-text">нет фото</span>' +
            '</div>';
    }

    let deleteInProgress = false;
    if (modal) {
        modal.addEventListener('click', async function (e) {
            const btn = e.target.closest('#delete-avatar-btn');
            if (!btn || !modal.contains(btn)) return;
            e.preventDefault();
            e.stopPropagation();

            if (deleteInProgress) return;
            if (!confirm('Удалить аватар? Будет использована аватарка Twitch.')) return;

            deleteInProgress = true;
            btn.disabled = true;
            btn.style.opacity = '0.5';
            btn.style.pointerEvents = 'none';

            try {
                const csrfToken = window.__CSRF_TOKEN || '';
                if (!csrfToken) {
                    throw new Error('CSRF token not found');
                }

                const response = await fetch('/api/profile/delete-avatar', {
                    method: 'POST',
                    headers: {
                        'X-CSRF-Token': csrfToken
                    },
                    credentials: 'same-origin'
                });

                if (!response.ok) {
                    throw new Error('HTTP ' + response.status);
                }

                const data = await response.json();

                if (data.success) {
                    Notify.show('success', 'Аватар удален');
                    removeDeleteButton();
                    resetAvatarPlaceholder();
                    deleteInProgress = false;
                    setTimeout(() => {
                        window.location.reload();
                    }, 700);
                } else {
                    const errorMsg = data.error || 'Неизвестная ошибка';
                    Notify.show('error', errorMsg);
                    deleteInProgress = false;
                    btn.disabled = false;
                    btn.style.opacity = '1';
                    btn.style.pointerEvents = '';
                }
            } catch (error) {
                console.error('Delete error:', error);
                Notify.show('error', 'Ошибка удаления аватара');
                deleteInProgress = false;
                btn.disabled = false;
                btn.style.opacity = '1';
                btn.style.pointerEvents = '';
            }
        });
    }

    const profileFilterBtns = document.querySelectorAll('.filters-container .filter-btn');
    profileFilterBtns.forEach(btn => {
        btn.addEventListener('click', function () {
            if (window.matchMedia('(max-width: 480px)').matches) {
                profileFilterBtns.forEach(b => b.classList.remove('label-visible'));
                this.classList.add('label-visible');
            }
        });
    });



    if (modal) {
        modal.addEventListener('click', function (e) {
            if (e.target === modal) {
                modal.classList.remove('show');
                unlockProfileModalScroll();
            }
        });
    }

    if (uploadArea && avatarInput) {
        uploadArea.addEventListener('click', function () {
            avatarInput.click();
        });

        uploadArea.addEventListener('dragover', function (e) {
            e.preventDefault();
            uploadArea.classList.add('dragover');
        });

        uploadArea.addEventListener('dragleave', function (e) {
            e.preventDefault();
            uploadArea.classList.remove('dragover');
        });

        uploadArea.addEventListener('drop', function (e) {
            e.preventDefault();
            uploadArea.classList.remove('dragover');

            const files = e.dataTransfer.files;
            if (files.length > 0) {
                handleAvatarUpload(files[0]);
            }
        });

        avatarInput.addEventListener('change', function (e) {
            if (e.target.files.length > 0) {
                handleAvatarUpload(e.target.files[0]);
            }
        });
    }

    const telegramBtn = document.getElementById('telegram-btn');
    const telegramUnlinkBtn = document.getElementById('telegram-unlink-btn');
    
    if (telegramBtn) {
        telegramBtn.addEventListener('click', async (e) => {
            e.preventDefault();
        });
    }
    
    if (telegramUnlinkBtn) {
        telegramUnlinkBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            try {
                const resp = await fetch('/settings/telegram_unlink', {
                    method: 'POST',
                    credentials: 'same-origin'
                });
                if (resp.ok) {
                    location.reload();
                }
            } catch {
            }
        });
    }
    
    window.onTelegramAuth = function(user) {
        if (!user.username) {
            alert('У вашего Telegram аккаунта нет username. Создайте его в настройках Telegram и попробуйте снова.');
            return;
        }
        
        fetch('/settings/telegram_auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': window.__CSRF_TOKEN || '' },
            credentials: 'same-origin',
            body: JSON.stringify(user)
        })
        .then(resp => resp.json())
        .then(data => {
            if (data.success) {
                location.reload();
            }
        })
        .catch(err => {
        });
    };

    function handleAvatarUpload(file) {
        if (file.type && !file.type.startsWith('image/')) {
            Notify.show('error', 'Допустимы только изображения');
            return;
        }

        if (file.size > 5 * 1024 * 1024) {
            Notify.show('error', 'Максимальный размер файла 5 МБ');
            return;
        }

        const reader = new FileReader();
        reader.onload = function (e) {
            const preview = document.createElement('img');
            preview.src = e.target.result;
            preview.className = 'avatar-preview-uploaded';

            const icon = uploadArea.querySelector('.upload-icon');
            icon.innerHTML = '';
            icon.appendChild(preview);
        };
        reader.readAsDataURL(file);

        uploadAvatarToServer(file);
    }

    function uploadAvatarToServer(file) {
        const formData = new FormData();
        formData.append('avatar', file);

        const uploadIcon = uploadArea.querySelector('.upload-icon');
        const originalContent = uploadIcon.innerHTML;
        uploadIcon.innerHTML = '<div style="font-size:2em;">⏳</div>';
        uploadArea.style.pointerEvents = 'none';

        fetch('/api/profile/upload-avatar', {
            method: 'POST',
            headers: { 'X-CSRF-Token': window.__CSRF_TOKEN || '' },
            credentials: 'same-origin',
            body: formData
        })
            .then(response => response.json())
            .then(data => {
                uploadArea.style.pointerEvents = '';
                if (data.success) {

                    const cb = `?v=${Date.now()}`;
                    const newUrl = data.avatar_url + cb;


                    const profileLogin = window.location.pathname.split('/').pop();
                    const selectors = [
                        'img[style*="width:80px;height:80px;border-radius:50%"]',
                        '#header-avatar',
                        '.profile-avatar img',
                        '.profile-card-avatar img',
                        '.avatar-box img',
                        'img.avatar-img',
                        '.feed-card-avatar',
                        `img[src*="/profile/${profileLogin}/"]`
                    ];

                    selectors.forEach(sel => {
                        try {
                            document.querySelectorAll(sel).forEach(img => {

                                img.classList.add('avatar-loading');

                                setTimeout(() => {

                                    let base = img.getAttribute('src').split('?')[0];

                                    let rel = newUrl.replace(window.location.origin, '');

                                    if (!img.getAttribute('src').startsWith('http')) {
                                        img.setAttribute('src', rel);
                                    } else {
                                        img.setAttribute('src', newUrl);
                                    }

                                    img.addEventListener('load', function onload() {
                                        img.removeEventListener('load', onload);
                                        img.classList.remove('avatar-loading');
                                    });
                                }, 60);
                            });
                        } catch (e) { }
                    });

                    ensureDeleteButton();

                    setTimeout(() => {
                        const headerAvatar = document.getElementById('header-avatar');
                        if (headerAvatar && headerAvatar.getAttribute('src').indexOf(cb) === -1) {
                            window.location.reload();
                        }
                    }, 2000);

                    Notify.show('success', 'Аватар успешно обновлен');
                } else {
                    const errorMsg = data.error || 'Неизвестная ошибка';
                    Notify.show('error', errorMsg);
                }
            })
            .catch(error => {
                uploadArea.style.pointerEvents = '';
                if (uploadIcon) {
                    uploadIcon.innerHTML = originalContent;
                }
                console.error('Ошибка загрузки:', error);
                Notify.show('error', 'Ошибка загрузки аватарки');
            });
    }
});


document.addEventListener('DOMContentLoaded', function () {
    const filterBtns = document.querySelectorAll('.content-filter-btn');

    filterBtns.forEach(btn => {
        btn.addEventListener('click', function () {
            filterBtns.forEach(b => {
                b.classList.remove('active');
            });

            this.classList.add('active');

            const contentType = this.dataset.type;
        });
    });
});


