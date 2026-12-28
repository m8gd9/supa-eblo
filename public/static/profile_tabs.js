window.isOwner = (typeof window.isOwner !== 'undefined' && (window.isOwner === true || window.isOwner === 'true'));

function _formatNum(n) {
    n = Number(n) || 0;
    if (n >= 1000000) {
        var m = n / 1000000;
        return (m % 1 === 0 ? m.toFixed(0) : m.toFixed(1).replace(/\.0$/, '')) + 'M';
    }
    if (n >= 1000) {
        var k = n / 1000;
        return (k % 1 === 0 ? k.toFixed(0) : k.toFixed(1).replace(/\.0$/, '')) + 'k';
    }
    return String(n);
}


let currentFilterType = 'all';
let currentSort = 'new';
let currentTime = 'all';
let allFiles = [];
let currentTab = 'files';
const PAGE_LIMIT = 10;
const MAX_PROFILE_PREFETCH_PAGES = 5;


const profileCache = {
    files: {
        pages: [],
        files: [],
        total: null
    }
};


function filterFiles(files, type) {
    if (type === 'all') {
        return files;
    }
    if (type === 'album') {
        return files.filter(file => file.type === 'album' || file.is_album === true);
    }
    if (type === 'file') {
        return files.filter(file => file.type === 'file' || (!file.type));
    }
    if (type === 'hidden') {

        return files;
    }
    return files.filter(file => file.type === type);
}


function updateFilterButtons(activeType) {
    const filterOptions = document.querySelectorAll('.filter-dropdown-menu .filter-option');
    filterOptions.forEach(opt => {
        const btnType = opt.getAttribute('data-type');
        if (btnType === activeType) {
            opt.classList.add('active');
            const dropdown = opt.closest('.filter-dropdown');
            if (dropdown) {
                const label = dropdown.querySelector('.filter-label');
                if (label) {
                    label.textContent = opt.textContent;
                }
            }
        } else {
            opt.classList.remove('active');
        }
    });
}


function stopAllVideos() {
    const profileVideos = document.querySelectorAll('#profile-files-grid video');
    profileVideos.forEach(video => {
        video.pause();
        video.currentTime = 0;
    });
}


function renderFilesGrid(files, append = false) {
    const grid = document.getElementById('profile-files-grid');

    if (!grid) {
        console.error('profile-files-grid element not found!');
        return;
    }


    const filesToRender = files || [];
    if (!append) {
        allFiles = filesToRender;
    }

    const filteredFiles = filterFiles(filesToRender, currentFilterType);

    if (!filteredFiles || !filteredFiles.length) {
        if (append) {
            return true;
        }
        const emptyEl = document.getElementById('profile-empty');
        if (emptyEl) {
            emptyEl.classList.remove('hidden');
        }
        grid.innerHTML = '';
        grid.style.minHeight = '220px';
        grid.style.opacity = 1;
        grid.style.transform = 'translateY(0)';
        return;
    }

    const emptyEl = document.getElementById('profile-empty');
    if (emptyEl) {
        emptyEl.classList.add('hidden');
    }

    const previousCardCount = append ? grid.querySelectorAll('.feed-card').length : 0;

    if (!window.FeedRender || typeof window.FeedRender.renderFeedCard !== 'function') {
        grid.innerHTML = '';
        const errorNode = document.createElement('div');
        errorNode.style.color = '#cfcfcf';
        errorNode.style.padding = '12px 16px';
        errorNode.textContent = 'Не удалось отобразить публикации.';
        grid.appendChild(errorNode);
        return false;
    }

    try {
        const parts = [];
        for (let i = 0; i < filteredFiles.length; i++) {
            const file = filteredFiles[i] || {};
            const createdRaw = Number(file.created || file.created_at || 0);
            const normalized = Object.assign({}, file);
            normalized.created = (Number.isFinite(createdRaw) && createdRaw > 0)
                ? createdRaw
                : Math.floor(Date.now() / 1000);
            normalized.views = (file.views !== undefined && file.views !== null)
                ? file.views
                : (file.views_count || 0);
            normalized.comments_count = (file.comments_count !== undefined && file.comments_count !== null)
                ? file.comments_count
                : (file.comments || 0);
            normalized.is_album = !!(
                file.is_album === true || file.type === 'album' || file.type === 'albums'
            );
            parts.push(window.FeedRender.renderFeedCard(normalized));
        }

        const renderedHtml = parts.join('');
        if (append) {
            if (previousCardCount === 0) {
                grid.innerHTML = '';
            }
            grid.insertAdjacentHTML('beforeend', renderedHtml);
        } else {
            grid.innerHTML = renderedHtml;
        }
    } catch (error) {
        console.error('profile_tabs: FeedRender failed', error);
        return false;
    }

    try {
        if (window.FeedLazy && typeof window.FeedLazy.init === 'function') {
            window.FeedLazy.init(grid);
        }
    } catch (e) {}

    const renderedCards = grid.querySelectorAll('.feed-card');
    const cardsForPostProcessing = append
        ? Array.prototype.slice.call(renderedCards, previousCardCount)
        : renderedCards;
    if (window.EmotePicker && window.EmotePicker.loaded) {
        cardsForPostProcessing.forEach(function (card) {
            card.querySelectorAll('.feed-card-title, .feed-card-description').forEach(function (el) {
                EmotePicker.renderInPlace(el);
            });
        });
    }

    grid.style.minHeight = '220px';


    if (!append) {
        grid.style.opacity = 0;
        grid.style.transform = 'translateY(30px)';
        setTimeout(() => {
            grid.style.transition = 'opacity 0.35s cubic-bezier(.4,0,.2,1), transform 0.35s cubic-bezier(.4,0,.2,1)';
            grid.style.opacity = 1;
            grid.style.transform = 'translateY(0)';
        }, 10);
    }


    const cards = append
        ? Array.prototype.slice.call(renderedCards, previousCardCount)
        : renderedCards;
    const viewerOwnsCards = (window.FeedRender && typeof window.FeedRender.viewerIsCardOwner === 'function')
        ? window.FeedRender.viewerIsCardOwner()
        : window.isOwner;
    if (viewerOwnsCards) {
        cards.forEach(card => {
            const bodyEl = card.querySelector('.feed-card-body');
            if (!bodyEl) {
                return;
            }
            bodyEl.addEventListener('dblclick', function(e) {
                if (e.target.closest && e.target.closest('.hashtag-link')) return;
                e.preventDefault();
                e.stopPropagation();
                const short = card.getAttribute('data-link')?.replace('/', '') || '';
                if (!short) return;
                const currentTitleEl = card.querySelector('.feed-card-title');
                const currentDescEl = card.querySelector('.feed-card-description');
                const fullOf = (el) => {
                    if (!el) return '';
                    const original = el.getAttribute('data-original');
                    return original !== null ? original : el.textContent;
                };
                const newTitle = prompt('Новый заголовок:', fullOf(currentTitleEl));
                if (newTitle === null) return;
                const newDesc = prompt('Новое описание:', fullOf(currentDescEl));
                if (newDesc === null) return;
                const csrfToken = (document.body && document.body.getAttribute('data-csrf-token')) || '';
                fetch(`/api/update/${encodeURIComponent(short)}`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-CSRF-Token': csrfToken
                    },
                    body: JSON.stringify({
                        title: newTitle,
                        description: newDesc
                    })
                }).then(r => r.json().catch(() => null).then(data => ({ ok: r.ok, data: data }))).then(result => {
                    if (result.ok && result.data && result.data.success) {
                        if (currentTitleEl) {
                            currentTitleEl.setAttribute('data-original', newTitle);
                            currentTitleEl.textContent = newTitle.length > 42 ? newTitle.substring(0, 42) + '...' : newTitle;
                            if (window.EmotePicker && window.EmotePicker.loaded && currentTitleEl.textContent) {
                                window.EmotePicker.applyRender(currentTitleEl, currentTitleEl.textContent);
                            }
                        }
                        if (currentDescEl) {
                            currentDescEl.setAttribute('data-original', newDesc);
                            const savedDesc = (window.FeedRender && typeof window.FeedRender.truncateRespectingHashtags === 'function')
                                ? window.FeedRender.truncateRespectingHashtags(newDesc, 42)
                                : (newDesc.length > 42 ? newDesc.substring(0, 42) + '...' : newDesc);
                            if (window.HashtagUtils) {
                                currentDescEl.innerHTML = window.HashtagUtils.renderHashtagsFromRaw(savedDesc);
                            } else {
                                currentDescEl.textContent = savedDesc;
                            }
                            if (window.EmotePicker && window.EmotePicker.loaded) {
                                window.EmotePicker.renderInPlace(currentDescEl);
                            }
                        }
                        alert('Сохранено');
                    } else {
                        alert('Ошибка: ' + ((result.data && result.data.error) || ''));
                    }
                }).catch(() => alert('Ошибка запроса'));
            });
        });
    }


    const videos = [];
    cards.forEach(card => {
        card.querySelectorAll('video').forEach(video => videos.push(video));
    });
    videos.forEach(video => {
        video.volume = 0.5;
    });

    const deleteButtons = [];
    cards.forEach(card => {
        card.querySelectorAll('.feed-card-delete').forEach(btn => deleteButtons.push(btn));
    });
    deleteButtons.forEach(btn => {
        btn.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            const code = this.getAttribute('data-code');
            if (!code) return;

            if (!document.querySelector('[data-admin="1"]')) {
                alert('Нет прав на удаление');
                return;
            }

            if (!confirm('Удалить пост?')) return;

            this.disabled = true;
            const csrfToken = (document.body && document.body.getAttribute('data-csrf-token')) || '';
            fetch('/api/delete/' + encodeURIComponent(code), {
                    method: 'DELETE',
                    headers: {
                        'Accept': 'application/json',
                        'X-CSRF-Token': csrfToken
                    },
                    credentials: 'same-origin'
                })
                .then(res => res.json().catch(() => null).then(data => ({ ok: res.ok, data: data })))
                .then(result => {
                    if (!result.ok || !(result.data && result.data.success)) {
                        const msg = (result.data && result.data.error) || 'Ошибка при удалении';
                        alert(msg);
                        this.disabled = false;
                        return;
                    }
                    const card = this.closest('.feed-card');
                    if (card) {
                        card.style.opacity = '0';
                        card.style.transform = 'scale(0.8)';
                        setTimeout(() => {
                            if (card.parentNode) card.parentNode.removeChild(card);
                        }, 300);
                    }
                })
                .catch(() => alert('Сервер недоступен. Попробуйте позже.'))
                .finally(() => {
                    try {
                        this.disabled = false;
                    } catch (e) {}
                });
        });
    });
}


async function loadTab(tab, reset = true) {

    stopAllVideos();

    const login = window.profileLogin;
    if (!login) {
        console.error('No profile login found!');
        return { ok: false, added: 0 };
    }


    const cache = profileCache[currentTab] || {
        pages: [],
        files: [],
        total: null
    };
    if (reset && cache.files && cache.files.length) {
        allFiles = cache.files.slice();
        renderFilesGrid(allFiles);

        window.__profile_has_more = !!(cache.total && allFiles.length < cache.total);
        return { ok: true, added: 0 };
    }


    const nextPage = reset ? 1 : ((cache.pages && cache.pages.length) ? cache.pages.length + 1 : 1);

    if (typeof cache.total === 'number' && cache.total >= 0) {
        const maxPages = Math.max(1, Math.ceil(cache.total / PAGE_LIMIT));
        if (nextPage > maxPages) {

            window.__profile_has_more = false;
            return { ok: true, added: 0 };
        }
    }

    let url = `/api/profile/${login}/files?page=${nextPage}&limit=${PAGE_LIMIT}`;

    if (currentSort) {
        url += '&sort=' + encodeURIComponent(currentSort);
    }
    if (currentTime) {
        url += '&time_filter=' + encodeURIComponent(currentTime);
    }
    if (currentFilterType !== 'all') {
        url += '&type=' + encodeURIComponent(currentFilterType);
    }

    try {
        const res = await fetch(url);
        if (!res.ok) {
            console.error('API error:', res.status, res.statusText);
            return { ok: false, added: 0 };
        }

        const data = await res.json();
        const pageFiles = Array.isArray(data.files) ? data.files : [];
        const previousFileCount = (profileCache[currentTab].files || []).length;

        if (reset) {
            profileCache[currentTab].pages = [pageFiles];
        } else {
            profileCache[currentTab].pages = (profileCache[currentTab].pages || []).concat([pageFiles]);
        }

        if (pageFiles.length === 0) {
            window.__profile_has_more = false;
        }

        const flat = [].concat(...(profileCache[currentTab].pages || []));
        const seen = {};
        const deduped = [];
        for (let file of flat) {
            if (!file) continue;
            const key = file.short_code || (file.saved_filename + '::' + (file.title || ''));
            if (!seen[key]) {
                seen[key] = true;
                deduped.push(file);
            }
        }
        profileCache[currentTab].files = deduped;
        const addedFiles = deduped.slice(reset ? 0 : previousFileCount);

        if (typeof data.total === 'number') {
            profileCache[currentTab].total = data.total;
        } else {
            if (pageFiles.length < PAGE_LIMIT) {
                const prevCount = (profileCache[currentTab].pages || [])
                    .slice(0, -1)
                    .reduce((acc, page) => acc + (page ? page.length : 0), 0);
                profileCache[currentTab].total = prevCount + pageFiles.length;
            } else {
                profileCache[currentTab].total = profileCache[currentTab].total || null;
            }
        }

        allFiles = profileCache[currentTab].files.slice();
        if (reset) {
            renderFilesGrid(allFiles);
        } else {
            renderFilesGrid(addedFiles, true);
        }
        window.__profile_has_more = !!(
            profileCache[currentTab].total && allFiles.length < profileCache[currentTab].total
        );
        return { ok: true, added: addedFiles.length };
    } catch (error) {
        console.error('Fetch error:', error);
        return { ok: false, added: 0 };
    }
}


window.addEventListener('DOMContentLoaded', function() {
    if (window.history && window.history.scrollRestoration) window.history.scrollRestoration = 'manual';

    window.profileLogin = document.body.getAttribute('data-profile-login');
    window.__profile_has_more = false;



    let prefetchInProgress = false;

    async function prefetchFilteredIfNeeded(filterType, targetCount = 20) {
        if (prefetchInProgress) return;
        prefetchInProgress = true;
        try {
            const cache = profileCache[currentTab] || {
                files: []
            };
            let currentCount = (filterFiles(cache.files || [], filterType) || []).length;
            let prefetchAttempts = 0;

            while (
                currentCount < targetCount &&
                prefetchAttempts < MAX_PROFILE_PREFETCH_PAGES
            ) {
                if (window.__profile_has_more === false) break;

                const loadResult = await loadTab(currentTab, false);
                prefetchAttempts++;
                if (!loadResult.ok || loadResult.added === 0) break;

                const updatedCache = profileCache[currentTab] || {
                    files: []
                };
                currentCount = (filterFiles(updatedCache.files || [], filterType) || []).length;

                if (!(updatedCache.pages && updatedCache.pages.length)) break;
            }
        } catch (e) {

        } finally {
            prefetchInProgress = false;
        }
    }


    try {
        sessionStorage.removeItem('profile_html');
        sessionStorage.removeItem('profile_login');
        sessionStorage.removeItem('profile_tab');
        sessionStorage.removeItem('profile_filter');
        sessionStorage.removeItem('profile_sort');
        sessionStorage.removeItem('profile_time');
        sessionStorage.removeItem('profile_saved_at');
    } catch (e) {}

    const dropdowns = document.querySelectorAll('.filter-dropdown');
    dropdowns.forEach(function(dropdown) {
        const btn = dropdown.querySelector('.filter-dropdown-btn');
        const menu = dropdown.querySelector('.filter-dropdown-menu');
        const label = btn.querySelector('.filter-label');
        const options = menu.querySelectorAll('.filter-option');

        if (!btn || !menu || !label || !options.length) return;

        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            const isOpen = dropdown.classList.contains('open');
            document.querySelectorAll('.filter-dropdown').forEach(function(d) {
                d.classList.remove('open');
            });
            if (!isOpen) {
                dropdown.classList.add('open');
            }
        });

        options.forEach(function(option) {
            option.addEventListener('click', async function(e) {
                e.stopPropagation();
                stopAllVideos();

                options.forEach(function(opt) {
                    opt.classList.remove('active');
                });
                option.classList.add('active');

                const textContent = option.textContent || option.innerText || '';
                label.textContent = textContent.substring(0, 50);

                if (option.dataset.type !== undefined) {
                    const filterType = String(option.getAttribute('data-type')).substring(0, 20);
                    const wasHidden = (currentFilterType === 'hidden');
                    currentFilterType = filterType || 'all';
                    updateFilterButtons(currentFilterType);

                    if (currentFilterType === 'hidden' || wasHidden) {
                        Object.keys(profileCache).forEach(tab => {
                            profileCache[tab] = {
                                pages: [],
                                files: [],
                                total: null
                            };
                        });
                    }

                    await loadTab(currentTab, true);
                    prefetchFilteredIfNeeded(currentFilterType, 20).catch(() => {});
                }

                if (option.dataset.sort !== undefined) {
                    const sortValue = String(option.getAttribute('data-sort')).substring(0, 20);
                    currentSort = sortValue || 'new';

                    const timeDropdown = document.querySelector('.filter-dropdown-btn[data-filter="time"]');
                    if (timeDropdown) {
                        const timeWrapper = timeDropdown.closest('.filter-dropdown');
                        if (currentSort === 'new') {
                            currentTime = 'all';
                            if (timeWrapper) timeWrapper.style.display = 'none';
                        } else {
                            if (timeWrapper) timeWrapper.style.display = '';
                        }
                    }

                    Object.keys(profileCache).forEach(tab => {
                        profileCache[tab] = {
                            pages: [],
                            files: [],
                            total: null
                        };
                    });
                    await loadTab(currentTab, true);
                }

                if (option.dataset.time !== undefined) {
                    const timeValue = String(option.getAttribute('data-time')).substring(0, 20);
                    currentTime = timeValue || 'all';
                    Object.keys(profileCache).forEach(tab => {
                        profileCache[tab] = {
                            pages: [],
                            files: [],
                            total: null
                        };
                    });
                    await loadTab(currentTab, true);
                }

                dropdown.classList.remove('open');
            });
        });
    });

    document.addEventListener('click', function() {
        document.querySelectorAll('.filter-dropdown').forEach(function(d) {
            d.classList.remove('open');
        });
    });

    const loadMoreBtn = document.getElementById('load-more-btn');
    if (loadMoreBtn) {

        loadMoreBtn.style.display = 'none';
    }


    let isLoadingMore = false;

    async function tryLoadMoreIfNeeded() {
        if (isLoadingMore) return;

        if (window.__profile_has_more === false) return;

        const scrollPos = window.scrollY + window.innerHeight;
        const docHeight = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);

        if (docHeight - scrollPos < 600) {
            isLoadingMore = true;
            try {
                await loadTab(currentTab, false);
            } finally {
                isLoadingMore = false;
            }
        }
    }


    function debounce(fn, wait) {
        let t = null;
        return function(...args) {
            clearTimeout(t);
            t = setTimeout(() => fn.apply(this, args), wait);
        };
    }

    const debouncedCheck = debounce(tryLoadMoreIfNeeded, 150);
    window.addEventListener('scroll', debouncedCheck);
    window.addEventListener('resize', debouncedCheck);


    const initialTimeDropdown = document.querySelector('.filter-dropdown-btn[data-filter="time"]');
    if (initialTimeDropdown) {
        const timeWrapper = initialTimeDropdown.closest('.filter-dropdown');
        if (timeWrapper) {
            timeWrapper.style.display = currentSort === 'new' ? 'none' : '';
        }
    }

    (async () => {
        await loadTab('files', true);
        prefetchFilteredIfNeeded(currentFilterType, 20).catch(() => {});
    })();
});

window.addEventListener('pagehide', function () {
    if (!document.getElementById('profile-files-grid')) return;
    Object.keys(profileCache).forEach(function (tab) {
        profileCache[tab] = { pages: [], files: [], total: null };
    });
    allFiles = [];
    document.getElementById('profile-files-grid').replaceChildren();
});

window.addEventListener('pageshow', function (event) {
    if (event.persisted && document.getElementById('profile-files-grid')) {
        document.documentElement.style.visibility = 'hidden';
        window.location.reload();
    }
});


document.addEventListener('DOMContentLoaded', function () {
    var channelId = document.body && document.body.getAttribute('data-7tv-channel');
    if (!channelId || !window.EmotePicker) return;
    EmotePicker.init(channelId);
    document.addEventListener('emotes-ready', function () {
        var grid = document.getElementById('profile-files-grid');
        if (!grid) return;
        grid.querySelectorAll('.feed-card-title, .feed-card-description').forEach(function (el) {
            EmotePicker.renderInPlace(el);
        });
    });
});

window.profileLoadMore = function () {
    if (typeof loadTab === 'function') {
        loadTab(currentTab, false);
    }
};

window.reloadProfilePosts = function () {
    if (typeof loadTab === 'function') {
        return loadTab(currentTab, true);
    }
};