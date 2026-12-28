const fs = require('fs');
const path = require('path');

const STATIC_REV = '24';
const ORIGIN = (process.env.ORIGIN || 'http://127.0.0.1:3007').replace(/\/$/, '');
const SITE_NAME = process.env.SITE_NAME || 'eblo';
const REPO_URL = process.env.REPO_URL || 'https://github.com/m8gd9/supa-eblo';
const MOD_BADGE_ICON = process.env.MOD_BADGE_ICON || '';

function now() {
  return Math.floor(Date.now() / 1000);
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

module.exports = function factory({ DB, publicUser, currentUser }) {

  const feedFileRow = (row) => {
    let owner = null;
    if (row.user_id) owner = DB.prepare('SELECT login, display_name, avatar FROM users WHERE id=?').get(row.user_id);
    const isAlbum = !!row.is_album;
    let previewType = row.type;
    let previewCode = row.short_code;
    if (isAlbum) {
      const first = DB.prepare('SELECT type, short_code FROM posts WHERE section_code=? AND short_code != ? ORDER BY id LIMIT 1').get(row.section_code, row.short_code)
        || DB.prepare('SELECT type, short_code FROM posts WHERE section_code=? ORDER BY id LIMIT 1').get(row.section_code);
      if (first) { previewType = first.type; previewCode = first.short_code; }
    }
    return {
      short_code: row.short_code,
      type: row.type,
      is_album: isAlbum,
      preview_type: previewType,
      preview_code: previewCode,
      saved_filename: row.saved_filename,
      thumbnail_url: row.type === 'audio' ? '' : ('/uploads/thumbs/' + row.short_code + '_thumb.webp'),
      title: row.title,
      description: row.description,
      views: row.views,
      comments_count: row.comments_count,
      blur: row.blur ? '1' : '0',
      created: row.created,
      owner_login: owner ? owner.login : 'anonymous',
      owner_display_name: owner ? (owner.display_name || owner.login) : '',
      owner_avatar: owner ? owner.avatar : '',
    };
  };

  function getToken(req) {
    const m = /eblo_session=([^;]+)/.exec(req.headers.cookie || '');
    return m ? m[1] : '';
  }
  function sessionUser(req) {
    const m = /eblo_session=([^;]+)/.exec(req.headers.cookie || '');
    if (!m) return null;
    const row = DB.prepare('SELECT s.user_id, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND u.banned = 0').get(m[1]);
    return row || null;
  }

  function head({ title, desc, css, bodyAttrs, req }) {
    const attrs = bodyAttrs || '';
    return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${esc(title)}</title><meta name="robots" content="index, follow"><meta name="description" content="${esc(desc || '')}"><link rel="canonical" href="${ORIGIN}${esc(req.path)}"><link rel="stylesheet" href="/static/style.css?v=${STATIC_REV}"><link rel="stylesheet" href="/static/css/utilities.css?v=${STATIC_REV}"><link rel="stylesheet" href="/static/css/head.css?v=${STATIC_REV}">${css || ''}<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&family=Unbounded:wght@400;500;600;700&display=swap" rel="stylesheet"><link rel="stylesheet" href="/static/css/supa-theme.css?v=2"><link rel="icon" type="image/svg+xml" href="/static/image/favicon.svg?v=${STATIC_REV}"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta name="mobile-web-app-capable" content="yes"><link rel="manifest" href="/static/manifest.webmanifest?v=${STATIC_REV}"></head><body${attrs ? ' ' + attrs : ''}>`;
  }

  const IMG_RETRY = `<script>(function(){var MAX_RETRIES=3;function scheduleRetry(img){if(!img||img.tagName&&img.tagName.toLowerCase()!=='img')return;var src=img.getAttribute('src')||'';if(!src||src.indexOf('data:')===0)return;if(!(src.charAt(0)==='/'||src.indexOf(location.origin)===0))return;if(img.hasAttribute('onerror')||img.dataset.noRetry==='1')return;var n=parseInt(img.dataset.retryCount||'0',10)||0;if(n>=MAX_RETRIES)return;img.dataset.retryCount=String(n+1);var base=src.split('#')[0];var sep=base.indexOf('?')===-1?'?':'&';var nextSrc=base+sep+'_r='+(n+1);var delay=300*(n+1);setTimeout(function(){if(img.complete&&img.naturalWidth>0)return;img.src=nextSrc;},delay);}
document.addEventListener('error',function(e){var t=e&&e.target;if(t&&t.tagName&&t.tagName.toLowerCase()==='img'){scheduleRetry(t);}},true);})();</script>`;

  const NOTIFY_STUB = `<script>(function(){if(!window.__notify_queue)window.__notify_queue=[];if(!window.Notify){window.Notify={show:function(type,msg,meta){window.__notify_queue.push([type,msg,meta]);}};}})();</script>`;

  const SETTINGS_SCRIPT = `<script>document.addEventListener('DOMContentLoaded',function(){var settingsModal=document.getElementById('settings-modal');var settingsClose=document.getElementById('settings-modal-close');var openSettingsBtn=document.getElementById('open-settings-btn');var nsfwConsentToggle=document.getElementById('nsfw-consent-toggle');var nsfwConsentNotice=document.getElementById('nsfw-consent-notice');var nsfwConsentActions=document.getElementById('nsfw-consent-actions');var nsfwConsentConfirm=document.getElementById('nsfw-consent-confirm');var nsfwConsentCancel=document.getElementById('nsfw-consent-cancel');var notifSoundToggle=document.getElementById('notif-sound-toggle');var notifyLikesToggle=document.getElementById('notify-likes-toggle');var notifyCommentsToggle=document.getElementById('notify-comments-toggle');var notifPrefsLoaded=false;function fetchNotifPrefs(){fetch('/settings/notification_prefs',{credentials:'same-origin'}).then(function(r){return r.json();}).then(function(d){if(d.success){if(notifyLikesToggle)notifyLikesToggle.checked=!!d.notify_likes;if(notifyCommentsToggle)notifyCommentsToggle.checked=!!d.notify_comments;notifPrefsLoaded=true;}}).catch(function(){});}
function saveNotifPref(key,value){var body={};body[key]=value;if(notifyLikesToggle)body.notify_likes=notifyLikesToggle.checked;if(notifyCommentsToggle)body.notify_comments=notifyCommentsToggle.checked;fetch('/settings/notification_prefs',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-CSRF-Token':window.__CSRF_TOKEN||''},body:JSON.stringify(body)}).catch(function(){});}
function openSettings(){if(settingsModal){settingsModal.classList.add('show');if(window.lockScroll)window.lockScroll();else document.body.style.overflow='hidden';}
if(!notifPrefsLoaded)fetchNotifPrefs();var dropdownMenu=document.getElementById('dropdown-menu');if(dropdownMenu)dropdownMenu.style.display='none';var mobileDropdown=document.getElementById('mobile-dropdown');if(mobileDropdown){mobileDropdown.style.display='none';}}
function closeSettings(){if(settingsModal){settingsModal.classList.remove('show');if(window.unlockScroll)window.unlockScroll();else document.body.style.overflow='';}
if(nsfwConsentNotice)nsfwConsentNotice.style.display='none';if(nsfwConsentActions)nsfwConsentActions.style.display='none';}
function syncConsentToggle(){if(!nsfwConsentToggle)return;try{nsfwConsentToggle.checked=localStorage.getItem('nsfw_consent')==='1';}catch(e){nsfwConsentToggle.checked=false;}}
function syncNotifSoundToggle(){if(!notifSoundToggle)return;try{var raw=localStorage.getItem('notif_sound_enabled');notifSoundToggle.checked=raw===null?true:(raw==='1'||raw==='true');}catch(e){notifSoundToggle.checked=true;}}
syncConsentToggle();syncNotifSoundToggle();if(openSettingsBtn)openSettingsBtn.addEventListener('click',function(e){e.preventDefault();e.stopPropagation();openSettings();});if(settingsClose)settingsClose.addEventListener('click',closeSettings);if(settingsModal){settingsModal.addEventListener('click',function(e){if(e.target===settingsModal)closeSettings();});document.addEventListener('keydown',function(e){if(e.key==='Escape'&&settingsModal.classList.contains('show'))closeSettings();});}
if(nsfwConsentToggle){nsfwConsentToggle.addEventListener('change',function(){if(nsfwConsentToggle.checked){if(nsfwConsentNotice)nsfwConsentNotice.style.display='flex';if(nsfwConsentActions)nsfwConsentActions.style.display='flex';nsfwConsentToggle.checked=false;}else{try{localStorage.removeItem('nsfw_consent');}catch(e){}
if(nsfwConsentNotice)nsfwConsentNotice.style.display='none';if(nsfwConsentActions)nsfwConsentActions.style.display='none';if(window.FeedState&&window.FeedLoad){window.FeedState.clearCaches();window.FeedLoad.loadFeed(true);}}});}
if(nsfwConsentConfirm){nsfwConsentConfirm.addEventListener('click',function(){try{localStorage.setItem('nsfw_consent','1');}catch(e){}
if(nsfwConsentToggle)nsfwConsentToggle.checked=true;if(nsfwConsentNotice)nsfwConsentNotice.style.display='none';if(nsfwConsentActions)nsfwConsentActions.style.display='none';if(document.getElementById('profile-files-grid')){if(typeof window.reloadProfilePosts==='function'){window.reloadProfilePosts();}
else{location.reload();}}else if(window.FeedState&&window.FeedLoad){window.FeedState.clearCaches();window.FeedLoad.loadFeed(true);}});}
if(nsfwConsentCancel){nsfwConsentCancel.addEventListener('click',function(){if(nsfwConsentNotice)nsfwConsentNotice.style.display='none';if(nsfwConsentActions)nsfwConsentActions.style.display='none';});}
if(notifSoundToggle){notifSoundToggle.addEventListener('change',function(){var enabled=!!notifSoundToggle.checked;try{localStorage.setItem('notif_sound_enabled',enabled?'1':'0');}catch(e){}
try{window.dispatchEvent(new CustomEvent('notif-sound-changed',{detail:{enabled:enabled}}));}catch(e){}});}
if(notifyLikesToggle){notifyLikesToggle.addEventListener('change',function(){saveNotifPref('notify_likes',notifyLikesToggle.checked);});}
if(notifyCommentsToggle){notifyCommentsToggle.addEventListener('change',function(){saveNotifPref('notify_comments',notifyCommentsToggle.checked);});}});</script>`;

  function authScript(req) {
    const u = sessionUser(req);
    const token = getToken(req);
    return `<script>window.__CSRF_TOKEN="${esc(token)}";window.CURRENT_USER_LOGIN=${u ? '"' + esc(u.login) + '"' : 'null'};window.IS_AUTHENTICATED=${u ? 'true' : 'false'};window.CURRENT_USER_DISPLAY=${u ? '"' + esc(u.display_name || u.login) + '"' : 'null'};window.CURRENT_USER_AVATAR=${u && u.avatar ? '"' + esc(u.avatar) + '"' : 'null'};window.IS_ADMIN=${u && u.is_admin ? 'true' : 'false'};window.USER_PERMISSIONS=[];window.TURNSTILE_SITE_KEY="";window.TURNSTILE_REQUIRED=false;window.__UNREAD_WARNINGS=0;</script>` + SETTINGS_SCRIPT;
  }

  function headerMarkup(req, { active } = {}) {
    const u = sessionUser(req);
    const next = encodeURIComponent(req.path);
    const loginHref = '/login?next=' + next;
    const cls = (name) => active === name ? ' active' : '';
    const authSection = u
      ? `<div class="auth-section"><button class="avatar-btn" id="avatar-btn" type="button" aria-label="Профиль"><img src="${esc(u.avatar || '/static/image/user.svg')}" alt="avatar" class="avatar-img"></button><div class="dropdown-menu" id="dropdown-menu"><div class="dropdown-header"><img src="${esc(u.avatar || '/static/image/user.svg')}" alt="avatar" class="dropdown-avatar"><div class="dropdown-user-info"><span class="dropdown-username">${esc(u.display_name || u.login)}</span><span class="dropdown-user-badge">@${esc(u.login)}</span></div></div><div class="dropdown-divider"></div><div class="dropdown-group"><a href="/@${esc(u.login)}" class="dropdown-item"><img src="/static/image/view-icon.svg?v=${STATIC_REV}" alt="" class="dropdown-icon">Профиль</a><button type="button" class="dropdown-item" id="open-settings-btn" data-open-settings><img src="/static/image/suggest.svg?v=${STATIC_REV}" alt="" class="dropdown-icon">Настройки</button></div><div class="dropdown-divider"></div><div class="dropdown-group"><a href="/logout" class="dropdown-item logout-item"><img src="/static/image/report.svg?v=${STATIC_REV}" alt="" class="dropdown-icon">Выйти</a></div></div></div>`
      : `<div class="auth-section"><a href="${loginHref}" class="auth-btn"><span class="auth-btn-text">Войти</span><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="auth-btn-icon"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></a></div>`;
    const meTab = u
      ? `<a href="/@${esc(u.login)}" class="mobile-tab " id="tab-me"><span class="mobile-tab-avatar"><img src="${esc(u.avatar || '/static/image/user.svg')}" alt=""></span><span>Профиль</span></a>`
      : `<a href="${loginHref}" class="mobile-tab " id="tab-me"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg><span>Войти</span></a>`;
    return `<div class="mobile-header"><div class="mobile-left"><a href="/" class="block"><img src="/static/image/phone-logo.svg?v=${STATIC_REV}" alt="Logo" decoding="async"></a></div><div class="mobile-search"><input type="text" class="search-input" placeholder="Поиск"></div><button class="mobile-fullscreen-btn" id="mobile-fullscreen-btn" aria-label="Во весь экран" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="fullscreen-icon-svg"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg></button></div><nav class="mobile-tabbar" id="mobile-tabbar"><a href="/" class="mobile-tab ${active === 'feed' ? 'active' : ''}" id="tab-feed"><span class="mobile-tab-icon mobile-tab-icon--feed"></span><span>Лента</span></a><a href="/videos" class="mobile-tab ${active === 'videos' ? 'active' : ''}" id="tab-videos"><span class="mobile-tab-icon mobile-tab-icon--videos"></span><span>Видосы</span></a><a href="/new" class="mobile-tab mobile-tab--new ${active === 'new' ? 'active' : ''}" id="tab-new"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></a><a href="${loginHref}" class="mobile-tab " id="tab-notif"><span class="mobile-tab-icon mobile-tab-icon--notif"></span><span>Уведомления</span></a>${meTab}</nav><div class="main-header"><div class="nav-section"><a href="/" class="no-decoration"><img src="/static/image/eblo-logo.svg?v=${STATIC_REV}" alt="Logo" class="logo logo-desktop" decoding="async"><img src="/static/image/phone-logo.svg?v=${STATIC_REV}" alt="Logo" class="logo logo-tablet" decoding="async"></a><a href="/new" class="nav-btn hide-tablet ${active === 'new' ? 'active' : ''}">Новый пост</a><a href="/" class="nav-btn ${active === 'feed' ? 'active' : ''}">Лента</a><a href="/videos" class="nav-btn ${active === 'videos' ? 'active' : ''}">Видосы</a><a href="/games" class="nav-btn ${active === 'games' ? 'active' : ''}">Игры</a></div><div class="search-section"><input type="text" class="search-input" placeholder="Поиск" id="global-search-input"></div>${authSection}</div>
${supportModal()}${settingsModal()}`;
  }

  function supportModal() {
    return `<div class="support-modal" id="support-modal"><div class="support-modal-content"><div class="support-modal-header"><h2 class="support-modal-title">Нашли баг или нужна помощь?</h2><button class="support-modal-close" id="support-modal-close" aria-label="Закрыть"><svg width="16" height="16" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M1 1L13 13M1 13L13 1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button></div><div class="support-divider"></div><div class="support-notice"><div class="support-notice-line"></div><p class="support-notice-text">Если вы заметили ошибку или у вас есть вопрос, откройте issue в репозитории проекта.</p></div><div class="support-modal-cards"><a href="${REPO_URL}/issues" target="_blank" rel="noopener" class="support-card-new"><div class="support-card-icon-container"><img src="/static/image/support.svg?v=${STATIC_REV}" alt="" decoding="async"></div><div class="support-card-info"><div class="support-card-title">GitHub Issues</div><div class="support-card-subtitle">Сообщить о проблеме или предложить идею</div></div></a></div></div></div>`;
  }

  function settingsModal() {
    return `<div class="settings-modal" id="settings-modal"><div class="settings-modal-content"><button class="settings-modal-close" id="settings-modal-close">&times;</button><div class="settings-modal-title">Настройки</div><div class="settings-section"><div class="settings-row"><div class="settings-row-info"><span class="settings-row-label">Не для стрима</span><span class="settings-row-desc">Убрать цензуру на постах «Не для стрима»</span></div><label class="settings-toggle"><input type="checkbox" id="nsfw-consent-toggle"><span class="settings-toggle-slider"></span></label></div><div class="settings-row"><div class="settings-row-info"><span class="settings-row-label">Звук уведомлений</span><span class="settings-row-desc">Включить звук при новых уведомлениях</span></div><label class="settings-toggle"><input type="checkbox" id="notif-sound-toggle"><span class="settings-toggle-slider"></span></label></div><div class="settings-row"><div class="settings-row-info"><span class="settings-row-label">Уведомления о лайках</span><span class="settings-row-desc">Получать уведомления при лайках на ваших постах</span></div><label class="settings-toggle"><input type="checkbox" id="notify-likes-toggle" checked><span class="settings-toggle-slider"></span></label></div><div class="settings-row"><div class="settings-row-info"><span class="settings-row-label">Уведомления о комментариях</span><span class="settings-row-desc">Получать уведомления при новых комментариях и ответах</span></div><label class="settings-toggle"><input type="checkbox" id="notify-comments-toggle" checked><span class="settings-toggle-slider"></span></label></div><div class="settings-consent-notice" id="nsfw-consent-notice" style="display:none;"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ff9800" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg><span>Я подтверждаю, что согласен на просмотр нецензурированного контента «Не для стрима»</span></div><div class="settings-consent-actions" id="nsfw-consent-actions" style="display:none;"><button class="settings-consent-btn" id="nsfw-consent-confirm">Подтвердить</button><button class="settings-consent-btn settings-consent-cancel" id="nsfw-consent-cancel">Отмена</button></div></div></div></div>`;
  }

  function footerMarkup() {
    return `<div class="footer"><div class="footer-content"><div class="footer-credits-grid"><div class="footer-credit-col"><div class="footer-credit-label">ПРОЕКТ</div><div class="footer-credit-name"><a href="${REPO_URL}" target="_blank" rel="noopener noreferrer">Исходный код</a></div></div></div><div class="terms-container"><div class="terms-links"><a href="/terms">Правила сайта</a></div></div></div></div>`;
  }

  function previewModalMarkup() {
    return `<div id="post-preview-modal" class="post-preview-modal hidden" role="dialog" aria-modal="true" aria-label="Просмотр поста"><div class="post-preview-modal-overlay"></div><div class="post-preview-modal-container"><div class="post-preview-modal-body" id="post-preview-modal-body"></div></div><button type="button" id="post-nav-prev" class="post-nav-plate post-nav-prev" aria-label="Предыдущий пост" disabled><span class="post-nav-plate__chev" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg></span><span class="post-nav-plate__label" aria-hidden="true">пред&nbsp;пост</span></button><button type="button" id="post-nav-next" class="post-nav-plate post-nav-next" aria-label="Следующий пост" disabled><span class="post-nav-plate__chev" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg></span><span class="post-nav-plate__label" aria-hidden="true">след&nbsp;пост</span></button><button type="button" id="preview-close" class="preview-close" aria-label="Закрыть"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div>`;
  }

  function commonScripts(extra) {
    return `<script src="/static/js/header.js?v=${STATIC_REV}" defer></script><script src="/static/js/date_helper.js?v=${STATIC_REV}" defer></script><script src="/static/js/utils/escape.js?v=${STATIC_REV}" defer></script><script src="/static/js/notify.js?v=${STATIC_REV}" defer></script><script src="/static/js/hashtags.js?v=${STATIC_REV}" defer></script><script src="/static/js/warnings.js?v=${STATIC_REV}" defer></script><script src="/static/js/session_auth.js?v=${STATIC_REV}" defer></script>${extra || ''}`;
  }

  function serverNotifBlock() {
    return `<script id="server-notifications" type="application/json">[]</script><script>document.addEventListener('DOMContentLoaded',function(){var serverNot=[];try{var el=document.getElementById('server-notifications');if(el&&el.textContent){serverNot=JSON.parse(el.textContent||'[]');}}catch(e){serverNot=[];}
if(window.Notify&&Array.isArray(serverNot)&&serverNot.length){serverNot.forEach(function(n){try{window.Notify.show(n.type||'info',n.message||n.msg||n.title||JSON.stringify(n),{timeout:n.timeout||6000});}catch(e){}});}});</script>`;
  }

  function relDate(ts) {
    if (!ts) return { text: '', title: '' };
    const d = new Date(ts * 1000);
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const targetDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const dayDiff = Math.round((startOfToday - targetDayStart) / 86400000);
    const pad = n => String(n).padStart(2, '0');
    const timePart = pad(d.getHours()) + ':' + pad(d.getMinutes());
    const full = d.toLocaleDateString('ru-RU') + ' ' + timePart;
    const plural = (n, forms) => { n = Math.abs(n) % 100; if (n >= 11 && n <= 19) return forms[2]; const m = n % 10; if (m === 1) return forms[0]; if (m >= 2 && m <= 4) return forms[1]; return forms[2]; };
    if (dayDiff === 0) return { text: 'сегодня в ' + timePart, title: full };
    if (dayDiff === 1) return { text: 'вчера в ' + timePart, title: full };
    if (dayDiff > 1 && dayDiff < 7) return { text: dayDiff + ' ' + plural(dayDiff, ['день', 'дня', 'дней']) + ' назад', title: full };
    if (dayDiff >= 7 && dayDiff < 30) { const weeks = Math.round(dayDiff / 7); return { text: weeks <= 1 ? 'неделю назад' : weeks + ' ' + plural(weeks, ['неделю', 'недели', 'недель']) + ' назад', title: full }; }
    if (dayDiff < 365) { const months = Math.round(dayDiff / 30); return { text: months <= 1 ? 'месяц назад' : months + ' ' + plural(months, ['месяц', 'месяца', 'месяцев']) + ' назад', title: full }; }
    const years = Math.round(dayDiff / 365);
    return { text: years + ' ' + plural(years, ['год', 'года', 'лет']) + ' назад', title: full };
  }

  function videoSubsSection(fu) {
    const uid = fu && fu.id ? fu.id : 0;
    const subs = DB.prepare(`SELECT v.id, v.youtube_id, v.title, v.description, v.channel, v.moderated_at, v.created,
      u.login, u.display_name, u.avatar,
      (SELECT COUNT(*) FROM video_sub_likes l WHERE l.video_id = v.id) AS like_count,
      (SELECT COUNT(*) FROM video_sub_likes l2 WHERE l2.video_id = v.id AND l2.user_id = ?) AS liked
      FROM video_subs v JOIN users u ON u.id = v.user_id
      WHERE v.status='approved' ORDER BY v.moderated_at DESC, v.created DESC`).all(uid);
    const cards = subs.map(v => {
      const ytUrl = 'https://www.youtube.com/watch?v=' + esc(v.youtube_id);
      const dateObj = relDate(v.moderated_at || v.created);
      const avatar = v.avatar && String(v.avatar).trim() ? v.avatar : '/static/image/favicon.svg';
      const display = v.display_name || v.login;
      return `<div class="feed-card" style="position:relative;"><a class="feed-card-link feed-card-preview-link" href="${ytUrl}" target="_blank" rel="noopener" tabindex="0" aria-label="Открыть видео на YouTube"><div class="feed-card-preview"><img class="yt-card-img" data-lazy-src="https://i.ytimg.com/vi/${esc(v.youtube_id)}/hqdefault.jpg" alt="${esc(String(v.title || '').slice(0, 42))}" src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMSIgaGVpZ2h0PSIxIiB2aWV3Qm94PSIwIDAgMSAxIiBmaWxsPSJub25lIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==" style="width:100% !important;height:100% !important;object-fit:cover !important;opacity:0;transition:opacity 0.3s ease;"></div></a><div class="feed-card-info"><div class="feed-card-author"><a href="/@${esc(v.login)}" style="display:flex;align-items:center;gap:8px;text-decoration:none;color:inherit;"><img src="${esc(avatar)}" alt="avatar" class="feed-card-avatar"><span class="feed-card-username">${esc(display)}</span></a><span class="feed-card-author-date" title="${esc(dateObj.title)}">${esc(dateObj.text)}</span></div><div class="feed-card-body"><a class="feed-card-link feed-card-info-link" href="${ytUrl}" target="_blank" rel="noopener"><div class="feed-card-title">${esc(String(v.title || '').slice(0, 42))}</div></a><div class="feed-card-description">${esc(String(v.description || '').slice(0, 42))}</div><div class="feed-card-stats"><button type="button" class="feed-card-likes yt-like-btn${v.liked ? ' liked' : ''}" data-id="${v.id}" data-auth="${fu && fu.id ? '1' : '0'}" title="Нравится"><img src="/static/image/like.svg" style="width:18px;height:18px;"><span>${v.like_count}</span></button></div></div></div></div>`;
    }).join('');
    const form = fu && fu.id
      ? `<button type="button" class="video-submit-toggle" id="video-submit-toggle">Предложить видео с YouTube</button><form class="video-submit-form" id="video-submit-form" hidden><input type="url" id="video-submit-url" placeholder="Ссылка на видео YouTube (youtube.com или youtu.be)" required maxlength="200"><textarea id="video-submit-desc" rows="2" placeholder="Короткое описание (необязательно)" maxlength="500"></textarea><button type="submit" class="video-submit-btn" id="video-submit-btn">Отправить</button></form>`
      : `<a class="video-submit-login" href="/login?next=/videos">Войдите, чтобы предлагать видео</a>`;
    return `<section class="video-subs-section"><div class="video-subs-header"><h2 class="video-subs-title">Предложка</h2></div>${form}<div class="feed-grid" id="yt-feed-grid">${cards || '<p class="yt-empty">Одобренных видео пока нет</p>'}</div></section>`;
  }

  function videoSubsScript() {
    return `<script>(function(){var toggle=document.getElementById('video-submit-toggle'),form=document.getElementById('video-submit-form');if(toggle&&form){toggle.addEventListener('click',function(){form.hidden=!form.hidden});form.addEventListener('submit',function(e){e.preventDefault();var btn=document.getElementById('video-submit-btn'),url=document.getElementById('video-submit-url'),desc=document.getElementById('video-submit-desc');if(!url.value.trim())return;btn.disabled=true;var csrf=document.body.getAttribute('data-csrf-token')||'',headers={'Content-Type':'application/json','Accept':'application/json'};if(csrf)headers['X-CSRF-Token']=csrf;fetch('/api/video-submit',{method:'POST',headers:headers,credentials:'same-origin',body:JSON.stringify({url:url.value,description:desc.value})}).then(function(r){return r.json().catch(function(){return{}}).then(function(d){return{ok:r.ok,d:d}})}).then(function(r){if(r.ok&&r.d.success){if(window.Notify&&window.Notify.show)window.Notify.show('success','Предложка отправлена модераторам');form.hidden=true;url.value='';desc.value=''}else{var msg=(r.d&&r.d.error)||'Ошибка отправки';if(window.Notify&&window.Notify.show)window.Notify.show('error',msg);else alert(msg)}}).catch(function(){if(window.Notify&&window.Notify.show)window.Notify.show('error','Ошибка отправки');else alert('Ошибка')}).finally(function(){btn.disabled=false})})}function loadYtImg(el){var done=false;function show(){if(!done){done=true;el.style.opacity='1'}}function fail(){var src=el.getAttribute('data-lazy-src')||'';if(src.indexOf('hqdefault')!==-1&&!el.dataset.fallback){el.dataset.fallback='1';el.src=src.replace('hqdefault','mqdefault');setTimeout(timed,7000)}else{show()}}function timed(){if(!done&&el.complete&&el.naturalWidth===0)fail();else if(!done&&!el.complete)fail()}el.addEventListener('load',show);el.addEventListener('error',fail);el.src=el.getAttribute('data-lazy-src');setTimeout(timed,7000)}var ytImgs=document.querySelectorAll('.yt-card-img');if(ytImgs.length){if('IntersectionObserver' in window){var ytIo=new IntersectionObserver(function(entries){entries.forEach(function(en){if(en.isIntersecting){loadYtImg(en.target);ytIo.unobserve(en.target)}})},{rootMargin:'200px'});ytImgs.forEach(function(el){ytIo.observe(el)})}else{ytImgs.forEach(loadYtImg)}}document.querySelectorAll('.yt-like-btn').forEach(function(b){b.addEventListener('click',function(){if(b.getAttribute('data-auth')!=='1'){location.href='/login?next=/videos';return}var id=parseInt(b.getAttribute('data-id'),10);var csrf=document.body.getAttribute('data-csrf-token')||'',headers={'Content-Type':'application/json','Accept':'application/json'};if(csrf)headers['X-CSRF-Token']=csrf;fetch('/api/video-sub-like',{method:'POST',headers:headers,credentials:'same-origin',body:JSON.stringify({id:id})}).then(function(r){return r.json().catch(function(){return{}}).then(function(d){return{ok:r.ok,d:d}})}).then(function(r){if(r.ok&&r.d.success){b.classList.toggle('liked',!!r.d.liked);var s=b.querySelector('span');if(s)s.textContent=r.d.count;b.title=r.d.liked?'Не нравится':'Нравится'}else{alert((r.d&&r.d.error)||'Ошибка')}}).catch(function(){alert('Ошибка')})})})})();</script>`;
  }

  function feedPage(req, res, { videos = false, pagePath } = {}) {
    const title = videos ? 'Видосы - eblo' : (pagePath === '/feed' ? 'Лента - eblo' : 'Лента - eblo');
    const fu = sessionUser(req);
    const bodyAttrs = 'data-profile-login="' + (videos ? 'videos' : 'feed') + '"' + (fu && (fu.is_moderator || fu.is_admin) ? ' data-posts-moderator="1"' : '') + ' data-csrf-token="' + esc(getToken(req)) + '"';
    const feedFilters = '<div class="feed-filters"><div class="filter-dropdown"><button class="filter-dropdown-btn" data-filter="type"><span class="filter-label">Все</span><span class="filter-arrow">▼</span></button><div class="filter-dropdown-menu"><button class="filter-option active" data-type="all">Всё</button><button class="filter-option" data-type="image">Изображения</button><button class="filter-option" data-type="video">Видео</button><button class="filter-option" data-type="audio">Аудио</button><button class="filter-option" data-type="albums">Альбомы</button></div></div><div class="filter-dropdown"><button class="filter-dropdown-btn" data-filter="sort"><span class="filter-label">Лучшее</span><span class="filter-arrow">▼</span></button><div class="filter-dropdown-menu"><button class="filter-option active" data-sort="best">Лучшее</button><button class="filter-option" data-sort="new">Новые</button><div class="filter-separator" role="separator" aria-hidden="true"></div><button class="filter-option" data-sort="popular">По просмотрам</button><button class="filter-option" data-sort="top_liked">По лайкам</button><button class="filter-option" data-sort="top_commented">По комментариям</button></div></div><div class="filter-dropdown"><button class="filter-dropdown-btn" data-filter="time"><span class="filter-label">Сегодня</span><span class="filter-arrow">▼</span></button><div class="filter-dropdown-menu"><button class="filter-option active" data-time="today">Сегодня</button><button class="filter-option" data-time="week">Неделя</button><button class="filter-option" data-time="month">Месяц</button><button class="filter-option" data-time="year">Год</button><button class="filter-option" data-time="all">Всё время</button></div></div><button type="button" id="tag-filter-header" class="tag-filter-chip hidden"></button><button class="nsfw-toggle-btn" id="nsfw-toggle" data-tooltip><span class="nsfw-toggle-icon" aria-hidden="true"></span><span class="nsfw-toggle-label">Для стрима</span></button></div>';
    const inner = videos
      ? videoSubsSection(fu)
      : `${feedFilters}<div id="feed-grid" class="feed-grid"></div><div id="empty-state" class="empty-state hidden">Нет файлов для отображения</div><div class="load-more"><button id="load-more-btn" class="load-more-btn hidden">Загрузить ещё</button></div>`;
    const html = `${head({ title, desc: videos ? 'Видосы с YouTube на eblo.' : 'Лента публикаций eblo: изображения, видео, аудио и альбомы.', css: '<link rel="stylesheet" href="/static/css/feed.css?v=' + STATIC_REV + '">', bodyAttrs, req })}
${IMG_RETRY}${headerMarkup(req, { active: videos ? 'videos' : 'feed' })}
<div class="feed-container"><div class="content-wrapper">${inner}</div></div>
${videos ? videoSubsScript() : previewModalMarkup()}
${authScript(req)}${NOTIFY_STUB}${commonScripts(videos ? '' : `<script src="/static/js/feed.js?v=${STATIC_REV}" defer></script>`)}${serverNotifBlock()}
</body></html>`;
    res.type('html').send(html);
  }

  function postPage(req, res, code, { embed = false } = {}) {
    const row = DB.prepare('SELECT * FROM posts WHERE short_code=? AND deleted=0').get(code);
    if (!row) return res.status(404).type('html').send(notFoundHtml(req));
    const u = sessionUser(req);
    const token = getToken(req);
    const owner = row.user_id ? DB.prepare('SELECT * FROM users WHERE id=?').get(row.user_id) : null;
    const isOwner = u && owner && u.id === owner.id;
    const items = row.is_album
      ? DB.prepare('SELECT * FROM posts WHERE section_code=? AND id != ? AND deleted=0 ORDER BY id').all(row.short_code, row.id)
      : [];
    if (row.is_private && !isOwner && !(u && u.is_admin)) {
      return res.status(404).type('html').send(notFoundHtml(req));
    }
    const ip = req.headers['cf-connecting-ip'] || req.ip || '0.0.0.0';
    if (!isOwner) {
      const ins = DB.prepare('INSERT OR IGNORE INTO ip_views (short_code, ip, created) VALUES (?,?,?)').run(row.short_code, ip, now());
      if (ins.changes > 0) {
        DB.prepare('UPDATE posts SET views = views + 1 WHERE id=?').run(row.id);
      }
    }
    const vote = u ? DB.prepare('SELECT vote FROM post_votes WHERE post_id=? AND user_id=?').get(row.id, u.id) : null;
    const score = DB.prepare('SELECT COALESCE(SUM(vote),0) s FROM post_votes WHERE post_id=?').get(row.id).s;
    const postVote = vote ? (vote.vote > 0 ? 'up' : vote.vote < 0 ? 'down' : null) : null;
    const canModerate = u && (u.is_admin || u.is_moderator || (owner && u.id === owner.id));
    const canEdit = u && (u.is_admin || (owner && u.id === owner.id));

    const date = new Date(row.created * 1000);
    const dateStr = [
      String(date.getDate()).padStart(2, '0'),
      String(date.getMonth() + 1).padStart(2, '0'),
      date.getFullYear(),
    ].join('.');

    const pluralComments = (n) => {
      n = Math.abs(n) % 100;
      if (n >= 11 && n <= 19) return n + ' комментариев';
      const m = n % 10;
      if (m === 1) return n + ' комментарий';
      if (m >= 2 && m <= 4) return n + ' комментария';
      return n + ' комментариев';
    };

    const descBlock = row.description
      ? `<div class="desc-wrapper"><div id="post-desc" class="desc-text" data-original="${esc(row.description)}">${esc(row.description)}</div></div>`
      : '';

    const mediaHtml = mediaMarkup(row, items, owner);
    const voteScore = DB.prepare('SELECT COALESCE(SUM(vote),0) s FROM post_votes WHERE post_id=?').get(row.id).s;

    const css = '<link rel="stylesheet" href="/static/css/preview.css?v=' + STATIC_REV + '">';
    const title = (row.title || 'eblo').slice(0, 60);
    const bodyAttrs = [
      'data-short-code="' + esc(row.short_code) + '"',
      'data-media-type="' + esc(row.type) + '"',
      'data-album="' + (row.is_album ? '1' : '0') + '"',
      'data-blur="' + (row.blur ? '1' : '0') + '"',
      'data-private="' + (row.is_private ? '1' : '0') + '"',
      'data-logged-in="' + (u ? 'true' : 'false') + '"',
      'data-current-user="' + esc(u ? u.login : '') + '"',
      'data-current-avatar="' + esc(u && u.avatar ? u.avatar : '') + '"',
      u && u.display_name ? 'data-current-display="' + esc(u.display_name) + '"' : '',
      'data-owner-login="' + esc(owner ? owner.login : 'anonymous') + '"',
      'data-vote-score="' + voteScore + '"',
      'data-user-vote="' + (postVote || '') + '"',
      'data-comments-count="' + row.comments_count + '"',
      'data-target-comment-id="' + (embed ? '0' : esc(req.query.comment || '0')) + '"',
      'data-csrf-token="' + esc(token) + '"',
      u && u.is_admin ? 'data-is-admin="1"' : '',
      canModerate ? 'data-posts-moderator="1"' : '',
      embed ? 'class="preview-page embed-mode"' : 'class="preview-page"',
    ].join(' ');

    const media = (() => {
      if (row.is_album) {
        const slides = [row, ...items].map((it, i) => {
          const inner = singleMedia(it, it === row);
          return `<div class="album-slide ${i === 0 ? 'active' : ''}" data-slide-index="${i}">${inner}</div>`;
        }).join('');
        return `<div id="media-container" class="media-container album-wrap"><div class="album-slides">${slides}</div></div>`;
      }
      return `<div id="media-container" class="media-container">${singleMedia(row, true)}</div>`;
    })();

    const ownerBadge = owner && owner.is_moderator
      ? (MOD_BADGE_ICON ? `<img class="user-badge-icon" src="${MOD_BADGE_ICON}" alt="Модератор" title="Модератор">` : `<span class="user-badge-icon" title="Модератор">M</span>`)
      : '';
    const authorHtml = owner
      ? `<div class="author-left"><a href="/@${esc(owner.login)}" class="author-link"><img src="${esc(owner.avatar || '/static/image/user.svg')}" alt="avatar" class="author-avatar"></a><div class="author-info"><div class="author-name-row"><span class="badge-name-wrap">${ownerBadge}<a href="/@${esc(owner.login)}" class="author-name">${esc(owner.display_name || owner.login)}</a></span><span class="author-date">${dateStr}</span></div></div></div>`
      : `<div class="author-left"><span class="author-link"><img src="/static/image/user.svg" alt="avatar" class="author-avatar"></span><div class="author-info"><div class="author-name-row"><span class="badge-name-wrap"><span class="author-name">Аноним</span></span><span class="author-date">${dateStr}</span></div></div></div>`;

    const authorActions = (canEdit || canModerate)
      ? `<div class="author-actions">${canEdit ? `<button class="author-action-btn" id="edit-btn" type="button" aria-label="Редактировать" title="Редактировать"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg></button>` : ''}${canModerate ? `<button class="author-action-btn author-action-danger" id="delete-btn" type="button" aria-label="Удалить" title="Удалить"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg></button>` : ''}</div>`
      : '';
    const html = `${head({ title: `${esc(title)} - eblo`, desc: 'Просмотр медиа файла на eblo', css, bodyAttrs, req })}
${IMG_RETRY}${embed ? '' : headerMarkup(req, {})}
<div class="centered-form preview-wrapper"><div id="page-wrap" class="preview-content preview-layout"><div class="post-card"><div id="author-block">${authorHtml}<div class="author-right">${score >= 0 ? '' : ''}${authorActions}</div></div><div class="title-wrapper"><div id="post-title" class="edit-text" data-original="${esc(row.title)}">${esc(row.title)} </div></div>${descBlock}<div class="media-stage"><div class="media-ambient" aria-hidden="true"></div><div class="media-vignette" aria-hidden="true"></div>${media}</div><div id="interaction-panel" class="interaction-panel"><div class="interaction-actions"><button class="action-btn" id="download-btn" aria-label="Скачать" title="Скачать"><img src="/static/image/download-btn.svg?v=${STATIC_REV}" alt="download" class="action-icon"></button><button class="action-btn" id="share-btn" aria-label="Поделиться" title="Поделиться"><img src="/static/image/link-copy.svg?v=${STATIC_REV}" alt="share" class="action-icon"></button><button class="action-btn action-danger" id="report-btn" aria-label="Жалоба" title="Жалоба"><img src="/static/image/report.svg?v=${STATIC_REV}" alt="report" class="action-icon"></button></div></div></div><div class="preview-side"><div class="side-stats"><div class="vote-group"><button class="vote-btn vote-up" id="vote-up-btn" aria-label="Апвоут" title="Апвоут"><img src="/static/image/btn-arrow-off.svg?v=${STATIC_REV}" width="16" height="16" alt="up" class="btn-arrow arrow-up"></button><span class="vote-score" id="vote-score">${score}</span><button class="vote-btn vote-down" id="vote-down-btn" aria-label="Даунвоут" title="Даунвоут"><img src="/static/image/btn-arrow-off.svg?v=${STATIC_REV}" width="16" height="16" alt="down" class="btn-arrow arrow-down"></button></div><div class="stat-group views-group"><img src="/static/image/view-icon.svg?v=${STATIC_REV}" alt="views" class="stat-img-sm"><span class="stat-value-muted">${row.views}</span></div></div><div id="comments-section" class="comments-section"><div class="comments-header"><h3 class="comments-title"><span id="comments-total">${pluralComments(row.comments_count)}</span></h3><div class="comments-sort-wrap"><button class="comments-sort-btn" id="comments-sort-btn" type="button"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5h10M11 9h7M11 13h4M3 17l3 3 3-3M6 18V4"/></svg><span id="comments-sort-label">Упорядочить</span></button><div class="comments-sort-menu" id="comments-sort-menu" style="display:none;"><button class="sort-option active" data-sort="best" type="button">По рейтингу</button><button class="sort-option" data-sort="new" type="button">Сначала новые</button><button class="sort-option" data-sort="top" type="button">Популярные</button><button class="sort-option" data-sort="controversial" type="button">Спорные</button></div></div></div>${u ? commentForm() : commentLoginPrompt()}<div class="comments-list" id="comments-list"></div></div></div></div></div>
${embed ? reportModal() + editModal(u && u.is_admin ? '1' : '0') : reportModal() + editModal(u && u.is_admin ? '1' : '0') + footerMarkup()}
${authScript(req)}${NOTIFY_STUB}${commonScripts(`<script src="/static/js/emote_picker.js?v=${STATIC_REV}" defer></script><script src="/static/js/preview.js?v=${STATIC_REV}" defer></script><script src="/static/js/comments.js?v=${STATIC_REV}" defer></script>`)}${serverNotifBlock()}
</body></html>`;
    res.type('html').send(html);
  }

  function mediaMarkup(row, items, owner) { return ''; }

  function singleMedia(row, isMain) {
    if (row.type === 'video') {
      const poster = row.is_album ? '' : '/uploads/thumbs/' + row.short_code + '_thumb.webp';
      return `<video id="${isMain && !poster ? 'preview-video' : ''}" src="/uploads/${esc(row.saved_filename)}"${poster ? ' poster="' + poster + '"' : ''} controls playsinline preload="metadata" class="media-video " data-filename="${esc(row.original_filename)}" data-blur="${row.blur ? '1' : '0'}"></video>`;
    }
    if (row.type === 'audio') {
      return `<audio id="preview-audio" src="/uploads/${esc(row.saved_filename)}" class="media-audio " controls autoplay data-filename="${esc(row.original_filename)}" data-blur="${row.blur ? '1' : '0'}"></audio>`;
    }
    return `<img id="preview-image" src="/uploads/${esc(row.saved_filename)}" alt="${esc(row.title)}" class="media-image ${row.blur ? 'blurred' : ''}" decoding="async" fetchpriority="high" data-filename="${esc(row.original_filename)}" data-blur="${row.blur ? '1' : '0'}">`;
  }

  function commentForm() {
    const u = null;
    return `<div class="comment-form-wrapper" id="comment-form-wrapper"><form id="comment-form" class="comment-form"><textarea id="comment-input" class="comment-input" placeholder="Написать комментарий..." maxlength="2000" rows="2"></textarea><div class="comment-form-actions"><button type="submit" id="comment-submit-btn" class="comment-submit-btn" disabled>Отправить</button></div></form></div>`;
  }
  function commentLoginPrompt() {
    return `<div class="comment-login-prompt">Чтобы комментировать, <a href="/login?next=${esc('')}">войдите</a>.</div>`;
  }

  function reportModal() {
    return `<div id="report-modal" class="modal-overlay"><div class="complaint-modal" id="report-modal-content"><div class="report-form-state" id="report-form-state"><div class="report-header"><h2 class="report-modal-title">Пожаловаться на пост</h2><button class="report-modal-close" id="report-modal-close-btn" aria-label="Закрыть"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg></button></div><div class="report-divider"></div><div class="report-notice"><div class="report-notice-line"></div><p class="report-notice-text">После Вашей жалобы модератор рассмотрит её и в случае нарушения предпримет действия.</p></div><div class="report-section-title">Укажите причину жалобы</div><div class="report-options-list"><div class="report-option-item" data-reason="Контент для взрослых (18+)"><div class="report-radio"><div class="report-radio-inner"></div></div><span class="report-option-label">Контент для взрослых (18+)</span></div><div class="report-option-item" data-reason="Незаконный контент"><div class="report-radio"><div class="report-radio-inner"></div></div><span class="report-option-label">Незаконный контент</span></div><div class="report-option-item" data-reason="Реклама"><div class="report-radio"><div class="report-radio-inner"></div></div><span class="report-option-label">Реклама</span></div><div class="report-option-item" data-reason="Спам"><div class="report-radio"><div class="report-radio-inner"></div></div><span class="report-option-label">Спам</span></div><div class="report-option-item" data-reason="Другое" id="reason-other-item"><div class="report-radio"><div class="report-radio-inner"></div></div><span class="report-option-label">Другое</span></div></div><div class="report-other-input-container" id="report-other-input-container" style="display: none;"><textarea id="report-reason" rows="3" placeholder="Опишите причину подробнее..." maxlength="1000"></textarea></div><div class="report-footer"><button id="submit-report-btn" class="report-submit-btn" disabled>Отправить</button></div></div><div class="report-success-state" id="report-success-state" style="display: none;"><div class="success-icon-container"><div class="success-icon-box"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div></div><div class="success-text-box"><h3 class="success-title">Жалоба отправлена</h3><p class="success-sub">Модератор рассмотрит Вашу жалобу в ближайшее время. Спасибо за помощь.</p></div><div class="success-footer"><button id="success-done-btn" class="success-button">Понятно</button></div></div></div></div>`;
  }

  function editModal(isAdminFlag) {
    return `<div id="edit-modal" class="modal-overlay" data-private="0" data-blur="0" data-is-admin="${isAdminFlag || '0'}"><div class="edit-modal-content" id="edit-modal-content"><div class="edit-modal-header"><h2 class="edit-modal-title">РЕДАКТИРОВАНИЕ ПОСТА</h2></div><div class="edit-modal-body"><div class="edit-field"><label class="edit-label">Заголовок поста</label><div class="edit-input-wrapper"><input type="text" id="edit-title-input" class="edit-input" placeholder="НАЗВАНИЕ ПОСТА" maxlength="200"></div></div><div class="edit-field"><label class="edit-label">Описание</label><div class="edit-textarea-wrapper"><textarea id="edit-desc-input" class="edit-textarea" maxlength="2000"></textarea></div></div><div class="edit-toggles-row"><div class="edit-toggle-group"><label class="edit-label">Уровень доступа</label><div class="edit-toggle-wrapper"><button type="button" class="edit-toggle-btn active" id="edit-access-public"><img src="/static/image/view-icon.svg?v=${STATIC_REV}" alt="public">Публичный</button><button type="button" class="edit-toggle-btn" id="edit-access-private"><img src="/static/image/link-copy.svg?v=${STATIC_REV}" alt="private">По ссылке</button></div></div><div class="edit-toggle-group"><label class="edit-label">Дисклеймер</label><div class="edit-switch-wrapper" id="edit-disclaimer-btn"><div class="edit-switch-inner"><img src="/static/image/censor-icon.svg?v=${STATIC_REV}" alt="censor"><span id="edit-disclaimer-text">Неактивен</span></div><div class="edit-switch-track" id="edit-disclaimer-track"><div class="edit-switch-thumb" id="edit-disclaimer-thumb"></div></div></div></div></div></div><div class="edit-modal-footer"><button class="edit-cancel-btn" id="edit-cancel-btn">Отмена</button><button class="edit-save-btn" id="edit-save-btn">СОХРАНИТЬ ИЗМЕНЕНИЯ</button></div></div></div>`;
  }

  function notFoundHtml(req) {
    return `${head({ title: '404 - eblo', desc: 'Страница не найдена', req })}
${IMG_RETRY}${headerMarkup(req, {})}
<div style="max-width:640px;margin:80px auto;text-align:center;padding:0 20px;"><h1 style="font-size:2.6rem;margin-bottom:16px;">404</h1><p style="color:var(--fg-dim);margin-bottom:24px;">Такой страницы не существует или пост был удалён.</p><a href="/" style="display:inline-flex;align-items:center;gap:8px;padding:10px 20px;border-radius:999px;background:var(--surface);border:1px solid var(--border);color:var(--fg);text-decoration:none;">На ленту</a></div>
${authScript(req)}${NOTIFY_STUB}${commonScripts('')}${serverNotifBlock()}
</body></html>`;
  }

  function newPage(req, res) {
    const u = sessionUser(req);
    if (!u) {
      const html = `${head({ title: 'Новый пост - eblo', desc: 'Загрузка нового поста на eblo', css: '<link rel="stylesheet" href="/static/css/index.css?v=' + STATIC_REV + '">', req })}
${IMG_RETRY}${headerMarkup(req, { active: 'new' })}
<div class="container"><div class="login-cta-wrapper"><div class="card login-cta-card"><div class="login-cta-content"><div class="cta-logo"><img src="/static/image/eblo-logo.svg?v=${STATIC_REV}" alt="eblo"></div><div class="cta-title">Войдите, чтобы загружать файлы</div><div class="cta-desc">Регистрация занимает пару секунд: логин и пароль. Дальше — перетаскивайте файлы в окно загрузки.</div><a href="/login?next=/new" class="cta-btn"><span>Войти</span></a></div></div></div></div>
${authScript(req)}${NOTIFY_STUB}${commonScripts('')}${serverNotifBlock()}
</body></html>`;
      return res.type('html').send(html);
    }
    const maxBytes = 512 * 1024 * 1024;
    const albumMaxFiles = 10;
    const html = `${head({ title: 'Новый пост - eblo', desc: 'Загрузка нового поста на eblo', css: '<link rel="stylesheet" href="/static/css/index.css?v=' + STATIC_REV + '">', req, bodyAttrs: `data-upload-page="1" data-max-size="${maxBytes}" data-album-max-files="${albumMaxFiles}"` })}
${IMG_RETRY}${headerMarkup(req, { active: 'new' })}
<div class="container upload-container">
<div class="upload-card">
<div class="upload-header"><h1 class="upload-title">Новый пост</h1><div class="upload-subtitle">JPG, PNG, GIF, MP4, MP3, PDF &middot; до 512 МБ каждый файл &middot; до ${albumMaxFiles} файлов в альбоме</div></div>
<div class="drag-drop-zone" id="drag-drop-zone"><div class="drop-inner" id="drop-inner"><div class="drop-icon-wrap"><img src="/static/image/feed-file-icon.svg?v=${STATIC_REV}" alt="" class="drop-icon-img" decoding="async"></div><div class="drop-title">Перетащите файлы сюда</div><div class="drop-sub">или</div><button class="choose-file-btn" id="choose-file-btn" type="button">Выбрать файлы</button><input type="file" id="file-input" multiple hidden></div></div>
<div class="current-section hidden" id="current-section"><div class="current-head"><div class="current-title">Выбрано файлов: <span class="upload-file-count" id="file-count-indicator"></span></div></div><div class="current-grid" id="current-grid"></div></div>
<div class="upload-fields">
<div class="field-group"><label class="field-label" for="title">Название</label><div class="input-counter-wrap"><input type="text" id="title" class="field-input" placeholder="Название поста" maxlength="100"><span class="count-hint hidden" id="title-counter">0/100</span></div></div>
<div class="field-group"><label class="field-label" for="desc">Описание</label><div class="input-counter-wrap"><textarea id="desc" class="field-textarea" placeholder="Описание, хэштеги #тег" maxlength="1000"></textarea><span class="count-hint hidden" id="desc-counter">0/1000</span></div></div>
</div>
<div class="upload-options">
<div class="access-row"><div class="access-controls"><div class="access-buttons" role="radiogroup" aria-label="Доступ к посту"><label class="access-option"><input type="radio" name="access" value="public" checked><span>В ленте</span></label><label class="access-option"><input type="radio" name="access" value="link"><span>По ссылке</span></label></div></div></div>
<label class="opt-toggle"><input type="checkbox" id="not-for-stream" class="opt-toggle-input"><span class="opt-text">Не для стрима</span><span class="switch track"><span class="switch-thumb"></span></span></label>
</div>
<div class="upload-actions"><button class="next-btn" id="next-btn" type="button" disabled>Добавьте файл</button></div>
<div class="upload-terms">Загружая файлы, вы соглашаетесь с <a href="/terms" class="terms-link-inline">правилами сайта</a>.</div>
</div>
</div>
<div class="modal-overlay yt-modal-overlay" id="youtube-warning-modal"><div class="yt-modal"><button class="yt-modal-close" id="youtube-warning-modal-close-btn" type="button" aria-label="Закрыть"><svg width="16" height="16" viewBox="0 0 14 14" fill="none"><path d="M1 1L13 13M1 13L13 1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button><div class="yt-modal-icon"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#ff5252" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="3"/><path d="M10 9l5 3-5 3z"/></svg></div><h2 class="yt-modal-title">Ссылка на YouTube</h2><p class="yt-modal-text">Похоже, вы вставляете ссылку на YouTube. Опубликовать её здесь нельзя — для стримов есть отдельный раздел.</p><div class="yt-modal-actions"><button class="yt-btn yt-btn-dark" id="youtube-btn-post" type="button">Продолжить пост</button><button class="yt-btn" id="youtube-btn-stream" type="button">К видосам</button></div></div></div>
${authScript(req)}${NOTIFY_STUB}${commonScripts(`<script src="/static/js/upload.js?v=${STATIC_REV}" defer></script>`)}${serverNotifBlock()}
</body></html>`;
    res.type('html').send(html);
  }

  function loginPage(req, res) {
    const next = String(req.query.next || '/');
    const css = '<link rel="stylesheet" href="/static/css/index.css?v=' + STATIC_REV + '">';
    const html = `${head({ title: 'Вход - eblo', desc: 'Вход и регистрация на eblo', css, req, bodyAttrs: 'data-login-page="1"' })}
${IMG_RETRY}${headerMarkup(req, {})}
<div class="container"><div class="auth-card"><div class="auth-tabs"><button class="auth-tab active" data-tab="login" type="button">Вход</button><button class="auth-tab" data-tab="register" type="button">Регистрация</button></div>
<form id="auth-form" class="auth-form" data-next="${esc(next)}" autocomplete="on">
<div class="auth-field"><label class="field-label" for="auth-login">Логин</label><input id="auth-login" class="field-input" name="login" required maxlength="24" autocomplete="username"></div>
<div class="auth-field register-field" style="display:none;"><label class="field-label" for="auth-display">Отображаемое имя</label><input id="auth-display" class="field-input" name="display_name" maxlength="32" autocomplete="nickname"></div>
<div class="auth-field"><label class="field-label" for="auth-password">Пароль</label><input id="auth-password" class="field-input" type="password" name="password" required minlength="6" autocomplete="current-password"></div>
<div class="auth-error" id="auth-error" style="display:none;"></div>
<button type="submit" class="auth-submit" id="auth-submit">Войти</button></form></div></div>
${authScript(req)}${NOTIFY_STUB}<script>
(function(){
const tabs=document.querySelectorAll('.auth-tab');
const errorEl=document.getElementById('auth-error');
let mode='login';
document.getElementById('auth-login').value=localStorage.getItem('eblo_last_login')||'';
tabs.forEach(t=>t.addEventListener('click',function(){
mode=this.dataset.tab;tabs.forEach(x=>x.classList.toggle('active',x===this));
document.querySelector('.register-field').style.display=mode==='register'?'':'none';
document.getElementById('auth-submit').textContent=mode==='register'?'Зарегистрироваться':'Войти';
errorEl.style.display='none';
}));
document.getElementById('auth-form').addEventListener('submit',function(e){
e.preventDefault();
const login=document.getElementById('auth-login').value.trim();
const password=document.getElementById('auth-password').value;
const display=document.getElementById('auth-display').value.trim();
const url=mode==='register'?'/api/auth/register':'/api/auth/login';
const body=mode==='register'?JSON.stringify({login,password,display_name:display}):JSON.stringify({login,password});
errorEl.style.display='none';
fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body,credentials:'same-origin'})
.then(r=>r.json()).then(d=>{
if(d.success){try{localStorage.setItem('eblo_last_login',login);}catch(e){}
const next=document.getElementById('auth-form').getAttribute('data-next')||'/';
if(next.indexOf('//')>=0||!next.startsWith('/')){location.href='/';}else{location.href=next;}
}else{errorEl.textContent=d.error||'Ошибка';errorEl.style.display='block';}
}).catch(function(){errorEl.textContent='Сеть недоступна';errorEl.style.display='block';});
});
})();</script>${serverNotifBlock()}
</body></html>`;
    res.type('html').send(html);
  }

  function gamesPage(req, res) {
    const message = 'Игры скоро появятся. Пока можно посмотреть ленту.';
    const html = `${head({ title: 'Игры - eblo', desc: 'Игры на eblo', css: '<link rel="stylesheet" href="/static/css/index.css?v=' + STATIC_REV + '">', req })}
${IMG_RETRY}${headerMarkup(req, { active: 'games' })}
<div class="container" style="text-align:center;padding-top:60px;"><div class="upload-card" style="padding:40px 20px;"><div class="cta-title" style="font-size:1.4rem;margin-bottom:12px;">Игры</div><div class="cta-desc">${esc(message)}</div><a href="/" class="cta-btn" style="display:inline-flex;margin-top:20px;">На ленту</a></div></div>
${authScript(req)}${NOTIFY_STUB}${commonScripts('')}${serverNotifBlock()}
</body></html>`;
    res.type('html').send(html);
  }

  function profilePage(req, res, login) {
    const user = DB.prepare('SELECT * FROM users WHERE login=? COLLATE NOCASE').get(login);
    if (!user) return res.status(404).type('html').send(notFoundHtml(req));
    const u = sessionUser(req);
    const isOwner = u && u.id === user.id;
    const postsCount = DB.prepare('SELECT COUNT(*) c FROM posts WHERE user_id=? AND deleted=0' + (isOwner ? '' : ' AND is_private=0')).get(user.id).c;
    const avatar = user.avatar || '/static/image/user.svg';
    const css = '<link rel="stylesheet" href="/static/css/feed.css?v=' + STATIC_REV + '"><link rel="stylesheet" href="/static/css/profile.css?v=' + STATIC_REV + '">';
    const bodyAttrs = [
      'data-profile-login="' + esc(user.login) + '"',
      'data-is-owner="' + (isOwner ? 'true' : 'false') + '"',
      'data-csrf-token="' + esc(getToken(req)) + '"',
    ].join(' ');
    const editBtn = isOwner ? '<button class="profile-edit-btn" id="edit-profile-btn" type="button">Редактировать</button>' : '';
    const modBadge = user.is_moderator ? (MOD_BADGE_ICON ? `<img class="user-badge-icon profile-badge-icon" src="${MOD_BADGE_ICON}" alt="Модератор" title="Модератор">` : `<span class="user-badge-icon profile-badge-icon" title="Модератор">M</span>`) : '';
    const avatarModal = isOwner ? `<div class="modal-overlay" id="profile-modal"><div class="modal-content"><div class="modal-header"><h3 class="modal-title">Редактирование профиля</h3><button type="button" class="modal-close" id="modal-close-btn" aria-label="Закрыть">&#10005;</button></div><div class="profile-modal-body"><div class="profile-modal-avatar-row"><div class="profile-modal-avatar-wrap"><div class="upload-area" id="upload-area"><div class="upload-icon"><div class="upload-placeholder"><img src="/static/image/feed-image-icon.svg?v=${STATIC_REV}" alt="Загрузить фото" class="avatar-preview" decoding="async"><span class="upload-text">Загрузите фото</span></div></div></div><input type="file" id="avatar-input" accept="image/*" hidden></div><div class="profile-modal-identity"><span class="profile-modal-username">@${esc(user.login)}</span></div></div><div class="upload-formats">JPG, PNG, GIF &middot; до 5 МБ</div></div></div></div>` : '';
    const MONTHS = ['Января', 'Февраля', 'Марта', 'Апреля', 'Мая', 'Июня', 'Июля', 'Августа', 'Сентября', 'Октября', 'Ноября', 'Декабря'];
    const since = user.created ? (() => { const d = new Date(user.created * 1000); return MONTHS[d.getMonth()] + ' ' + d.getFullYear(); })() : '';
    const plural = n => { n = n % 100; if (n >= 11 && n <= 19) return 'публикаций'; const m = n % 10; if (m === 1) return 'публикация'; if (m >= 2 && m <= 4) return 'публикации'; return 'публикаций'; };
    const sinceBlock = since ? '<span class="profile-since">На сайте с ' + since + '</span>' : '';
    const statsLine = '<div class="profile-stats"><b>' + postsCount + '</b> <span>' + plural(postsCount) + '</span>' + (sinceBlock ? '<span class="profile-stats-sep">&bull;</span>' + sinceBlock : '') + '</div>';
    const hiddenOption = isOwner ? '<button class="filter-option" data-type="hidden" type="button">Скрытые</button>' : '';
    const html = `${head({ title: `${user.display_name || user.login} - eblo`, desc: 'Профиль @' + user.login + ' на eblo', css, bodyAttrs, req })}
${IMG_RETRY}${headerMarkup(req, {})}
<div class="desktop-only"><div class="profile-card"><div class="profile-main-content">
<div class="profile-avatar"><img src="${esc(avatar)}" alt="avatar" decoding="async" fetchpriority="high"></div>
<div class="profile-info">
<div class="profile-name-row"><h1 class="profile-name">${esc(user.display_name || user.login)}</h1>${modBadge}<span class="profile-handle">@${esc(user.login)}</span></div>
${statsLine}
</div>
${editBtn}
</div></div></div>
<div class="mobile-only"><div class="profile-block"><div class="profile-row">
<div class="avatar-box"><img src="${esc(avatar)}" alt="avatar" decoding="async" fetchpriority="high"></div>
<div class="profile-info">
<div class="profile-name-row"><div class="username">${esc(user.display_name || user.login)}</div>${modBadge}</div>
${statsLine}
</div>
${editBtn}
</div></div></div>
<div class="content-wrapper">
<h2 class="profile-title">${isOwner ? 'Ваши публикации' : 'Публикации ' + esc(user.display_name || user.login)}</h2>
<div class="feed-filters">
<div class="filter-dropdown">
<button class="filter-dropdown-btn" data-filter="type" type="button"><span class="filter-label">Все</span><span class="filter-arrow">&#9660;</span></button>
<div class="filter-dropdown-menu">
<button class="filter-option active" data-type="all" type="button">Все</button>
<button class="filter-option" data-type="image" type="button">Изображения</button>
<button class="filter-option" data-type="video" type="button">Видео</button>
<button class="filter-option" data-type="audio" type="button">Аудио</button>
<button class="filter-option" data-type="album" type="button">Альбомы</button>
${hiddenOption}
</div>
</div>
<div class="filter-dropdown">
<button class="filter-dropdown-btn" data-filter="sort" type="button"><span class="filter-label">Новые</span><span class="filter-arrow">&#9660;</span></button>
<div class="filter-dropdown-menu">
<button class="filter-option" data-sort="best" type="button">Лучшее</button>
<button class="filter-option active" data-sort="new" type="button">Новые</button>
<div class="filter-separator" role="separator" aria-hidden="true"></div>
<button class="filter-option" data-sort="popular" type="button">По просмотрам</button>
<button class="filter-option" data-sort="top_liked" type="button">По лайкам</button>
<button class="filter-option" data-sort="top_commented" type="button">По комментариям</button>
</div>
</div>
<div class="filter-dropdown">
<button class="filter-dropdown-btn" data-filter="time" type="button"><span class="filter-label">Всё время</span><span class="filter-arrow">&#9660;</span></button>
<div class="filter-dropdown-menu">
<button class="filter-option" data-time="today" type="button">Сегодня</button>
<button class="filter-option" data-time="week" type="button">Неделя</button>
<button class="filter-option" data-time="month" type="button">Месяц</button>
<button class="filter-option" data-time="year" type="button">Год</button>
<button class="filter-option active" data-time="all" type="button">Всё время</button>
</div>
</div>
</div>
<div id="profile-files-grid" class="feed-grid"></div>
<div class="load-more"><button id="load-more-btn" class="load-more-btn hidden" type="button">Загрузить ещё</button></div>
<div id="profile-empty" class="empty-state hidden">Пока пусто</div>
</div>
${avatarModal}
${previewModalMarkup()}
${authScript(req)}${NOTIFY_STUB}${commonScripts(`<script src="/static/js/profile.js?v=${STATIC_REV}" defer></script><script src="/static/profile_tabs.js?v=${STATIC_REV}" defer></script><script src="/static/js/feed.js?v=${STATIC_REV}" defer></script>`)}${serverNotifBlock()}
</body></html>`;
    res.type('html').send(html);
  }

  function searchPage(req, res) {
    const q = String(req.query.q || '').trim().slice(0, 100);
    let files = [], users = [];
    if (q.length >= 2) {
      const like = '%' + q + '%';
      files = DB.prepare('SELECT * FROM posts WHERE deleted=0 AND is_private=0 AND title LIKE ? ORDER BY created DESC LIMIT 30').all(like);
      users = DB.prepare('SELECT * FROM users WHERE login LIKE ? OR display_name LIKE ? LIMIT 20').all(like, like);
    }
    const css = '<link rel="stylesheet" href="/static/css/index.css?v=' + STATIC_REV + '">';
    const html = `${head({ title: 'Поиск - eblo', desc: 'Поиск на eblo', css, req })}
${IMG_RETRY}${headerMarkup(req, {})}
<div class="container"><div class="search-page"><h1 class="search-page-title">Поиск</h1><form action="/search" method="get" class="search-page-form"><input type="text" name="q" class="field-input" value="${esc(q)}" placeholder="Поиск по названиям и авторам"><button type="submit" class="auth-submit">Найти</button></form>
${q && files.length === 0 && users.length === 0 ? '<div class="search-empty">Ничего не найдено</div>' : ''}
${users.length ? '<h2 class="search-section-title">Пользователи</h2><div class="search-users">' + users.map(u => '<a href="/@' + esc(u.login) + '" class="search-user"><img src="' + esc(u.avatar || '/static/image/user.svg') + '" alt="" class="search-user-avatar"><span>' + esc(u.display_name || u.login) + '</span></a>').join('') + '</div>' : ''}
${files.length ? '<h2 class="search-section-title">Посты</h2><div class="feed-grid">' + files.map(f => '<a href="/' + esc(f.short_code) + '" class="search-file"><img src="' + esc(f.type === 'image' || f.type === 'video' ? '/uploads/thumbs/' + f.short_code + '_thumb.webp' : '/static/image/feed-file-icon.svg') + '" alt="" class="search-file-thumb"><span class="search-file-title">' + esc(f.title || 'Без названия') + '</span></a>').join('') + '</div>' : ''}
</div></div>
${authScript(req)}${NOTIFY_STUB}${commonScripts('')}${serverNotifBlock()}
</body></html>`;
    res.type('html').send(html);
  }

  function termsPage(req, res) {
    const html = `${head({ title: 'Правила - eblo', desc: 'Правила сайта eblo', css: '<link rel="stylesheet" href="/static/css/index.css?v=' + STATIC_REV + '">', req })}
${IMG_RETRY}${headerMarkup(req, {})}
<div class="container"><div class="terms-card"><h1>Правила сайта</h1><p>eblo — некоммерческая платформа для обмена файлами. На сайте запрещается размещать: незаконные материалы; сексуальный контент и любые материалы 18+; оскорбления, угрозы и травлю; контент, нарушающий авторские права; вредоносное ПО.</p><p>Администрация может удалять контент и ограничивать доступ при нарушении правил. По вопросам: <a href="${REPO_URL}/issues">issues в репозитории проекта</a>.</p></div></div>
${authScript(req)}${NOTIFY_STUB}${commonScripts('')}${serverNotifBlock()}
</body></html>`;
    res.type('html').send(html);
  }

  return {
    handle(req, res) {
      const p = req.path;
      if (p === '/' || p === '/feed') return feedPage(req, res, { pagePath: p });
      if (p === '/videos') return feedPage(req, res, { videos: true, pagePath: p });
      if (p === '/new') return newPage(req, res);
      if (p === '/login') return loginPage(req, res);
      if (p === '/games') return gamesPage(req, res);
      if (p === '/search') return searchPage(req, res);
      if (p === '/terms') return termsPage(req, res);
      if (p === '/logout') {
        const m = /eblo_session=([^;]+)/.exec(req.headers.cookie || '');
        if (m) DB.prepare('DELETE FROM sessions WHERE token=?').run(m[1]);
        res.clearCookie('eblo_session', { path: '/' });
        return res.redirect('/');
      }
      const mAt = p.match(/^\/@(.+)$/);
      if (mAt) return profilePage(req, res, decodeURIComponent(mAt[1]));
      if (/^\/[0-9a-zA-Z]{5,10}$/.test(p)) {
        const embed = req.query.embed === '1';
        return postPage(req, res, p.slice(1), { embed });
      }
      return res.status(404).type('html').send(notFoundHtml(req));
    },
  };
};
