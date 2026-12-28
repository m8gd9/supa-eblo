const express = require('express');
const multer = require('multer');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const THUMB_DIR = path.join(UPLOAD_DIR, 'thumbs');
const PUBLIC_DIR = path.join(ROOT, 'public');
const PROFILES_DIR = path.join(DATA_DIR, 'profiles');
const TMP_DIR = path.join(DATA_DIR, 'tmp');
const MAX_FILE_MB = 512;
const SITE_NAME = process.env.SITE_NAME || 'eblo';
const LISTEN_HOST = process.env.HOST || '127.0.0.1';
const LISTEN_PORT = Number(process.env.PORT) || 3007;
const FFMPEG_BIN = process.env.FFMPEG_BIN || 'ffmpeg';
const FFPROBE_BIN = process.env.FFPROBE_BIN || 'ffprobe';
const ZIP_BIN = process.env.ZIP_BIN || 'zip';

for (const dir of [DATA_DIR, UPLOAD_DIR, THUMB_DIR, PROFILES_DIR, TMP_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

const DB = new Database(path.join(DATA_DIR, 'data.sqlite'));
const SEVEN_TV_CACHE = new Map();
DB.pragma('journal_mode = WAL');
DB.pragma('foreign_keys = ON');

const userCols = DB.prepare('PRAGMA table_info(users)').all().map(c => c.name);
if (!userCols.includes('is_moderator')) {
  DB.exec('ALTER TABLE users ADD COLUMN is_moderator INTEGER NOT NULL DEFAULT 0');
}

DB.exec(`CREATE TABLE IF NOT EXISTS video_subs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 0,
  youtube_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  created INTEGER NOT NULL DEFAULT 0,
  moderated_by INTEGER NOT NULL DEFAULT 0,
  moderated_at INTEGER NOT NULL DEFAULT 0
)`);
const subCols = DB.prepare('PRAGMA table_info(video_subs)').all().map(c => c.name);
if (!subCols.includes('channel')) {
  DB.exec("ALTER TABLE video_subs ADD COLUMN channel TEXT NOT NULL DEFAULT ''");
}
DB.exec(`CREATE TABLE IF NOT EXISTS video_sub_likes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  video_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created INTEGER NOT NULL DEFAULT 0,
  UNIQUE(video_id, user_id)
)`);
if (!DB.prepare("SELECT name FROM pragma_table_info('users') WHERE name='banned'").get()) {
  DB.exec('ALTER TABLE users ADD COLUMN banned INTEGER NOT NULL DEFAULT 0');
}

function parseYoutubeId(input) {
  const s = String(input).trim();
  const m = /(?:youtube\.com\/(?:watch\?.*v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/.exec(s);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  return null;
}

const MOD_BADGE_ICON = process.env.MOD_BADGE_ICON || '';
function userBadge(u) {
  if (!u) return null;
  if (u.is_moderator) return { icon: MOD_BADGE_ICON, name: 'Модератор' };
  return null;
}

DB.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  login TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  is_admin INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  short_code TEXT UNIQUE NOT NULL,
  user_id INTEGER,
  section_code TEXT NOT NULL DEFAULT '',
  is_album INTEGER NOT NULL DEFAULT 0,
  type TEXT NOT NULL DEFAULT 'file',
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  saved_filename TEXT NOT NULL DEFAULT '',
  original_filename TEXT NOT NULL DEFAULT '',
  ext TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL DEFAULT 0,
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  duration REAL NOT NULL DEFAULT 0,
  blur INTEGER NOT NULL DEFAULT 0,
  is_private INTEGER NOT NULL DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0,
  likes_count INTEGER NOT NULL DEFAULT 0,
  dislikes_count INTEGER NOT NULL DEFAULT 0,
  comments_count INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_posts_feed ON posts(deleted, is_private, created);
CREATE INDEX IF NOT EXISTS idx_posts_section ON posts(section_code);
CREATE TABLE IF NOT EXISTS post_votes (
  post_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  vote INTEGER NOT NULL,
  created INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (post_id, user_id)
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  user_id INTEGER,
  parent_id INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL DEFAULT '',
  score INTEGER NOT NULL DEFAULT 0,
  is_deleted INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, created);
CREATE TABLE IF NOT EXISTS comment_votes (
  comment_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  vote INTEGER NOT NULL,
  created INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (comment_id, user_id)
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS tags (
  tag TEXT PRIMARY KEY,
  posts_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS post_tags (
  post_id INTEGER NOT NULL,
  tag TEXT NOT NULL,
  PRIMARY KEY (post_id, tag)
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER,
  user_id INTEGER,
  reason TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  created INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ip_views (
  short_code TEXT NOT NULL,
  ip TEXT NOT NULL,
  created INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (short_code, ip)
);
`);

const now = () => Math.floor(Date.now() / 1000);
const CHAR_SET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
function makeCode(len = 7) {
  let out = '';
  const buf = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) out += CHAR_SET[buf[i] % CHAR_SET.length];
  return out;
}
function uniqueCode() {
  for (let i = 0; i < 20; i++) {
    const c = makeCode();
    if (!DB.prepare('SELECT 1 FROM posts WHERE short_code=?').get(c)) return c;
  }
  throw new Error('code collision');
}

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return salt.toString('hex') + ':' + hash.toString('hex');
}
function verifyPassword(pw, stored) {
  try {
    const [s, h] = String(stored).split(':');
    const hash = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64);
    return crypto.timingSafeEqual(Buffer.from(h, 'hex'), hash);
  } catch (e) { return false; }
}

const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'];
const VIDEO_EXT = ['mp4', 'm4v', 'webm', 'mov', 'avi', 'mkv', 'mpg', 'mpeg'];
const AUDIO_EXT = ['mp3', 'wav', 'ogg', 'oga', 'opus', 'flac', 'm4a', 'aac'];
function typeOf(ext) {
  ext = String(ext).toLowerCase().replace(/^\./, '');
  if (IMAGE_EXT.includes(ext)) return 'image';
  if (VIDEO_EXT.includes(ext)) return 'video';
  if (AUDIO_EXT.includes(ext)) return 'audio';
  return 'file';
}
function extOf(name) {
  const i = String(name).lastIndexOf('.');
  return i >= 0 ? String(name).slice(i + 1).toLowerCase() : '';
}
function safeName(name) {
  return String(name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file';
}

function ffprobe(file) {
  return new Promise((resolve) => {
    execFile(FFPROBE_BIN, ['-v', 'error', '-show_entries', 'stream=width,height,duration', '-of', 'json', file], (err, stdout) => {
      if (err) return resolve(null);
      try {
        const j = JSON.parse(stdout);
        const s = (j.streams || []).find(x => x.width || x.height);
        const d = (j.streams || []).find(x => x.duration);
        resolve({
          width: s ? Number(s.width) || 0 : 0,
          height: s ? Number(s.height) || 0 : 0,
          duration: d ? Number(d.duration) || 0 : 0,
        });
      } catch (e) { resolve(null); }
    });
  });
}

function makeThumb(type, src, out) {
  return new Promise((resolve) => {
    let args;
    if (type === 'image') {
      args = ['-y', '-i', src, '-vf', "scale='min(900,iw)':-2", '-c:v', 'libwebp', '-quality', '82', out];
    } else if (type === 'video') {
      args = ['-y', '-i', src, '-ss', '0.5', '-frames:v', '1', '-vf', "scale='min(900,iw)':-2", '-c:v', 'libwebp', '-quality', '78', out];
    } else {
      return resolve(false);
    }
    execFile(FFMPEG_BIN, args, (err) => resolve(!err));
  });
}

const IMAGE_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif' };
const VIDEO_MIME = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', avi: 'video/x-msvideo', mkv: 'video/x-matroska', mpg: 'video/mpeg', mpeg: 'video/mpeg' };
const AUDIO_MIME = { mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac' };
function mimeOf(type, ext) {
  ext = String(ext).toLowerCase();
  if (type === 'image') return IMAGE_MIME[ext] || 'application/octet-stream';
  if (type === 'video') return VIDEO_MIME[ext] || 'video/mp4';
  if (type === 'audio') return AUDIO_MIME[ext] || 'audio/mpeg';
  return 'application/octet-stream';
}

function publicUser(u) {
  if (!u) return null;
  return {
    login: u.login,
    display_name: u.display_name || u.login,
    avatar: u.avatar || '',
    created: u.created,
    is_admin: !!u.is_admin,
  };
}

function getSession(req) {
  const m = /eblo_session=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return null;
  const row = DB.prepare('SELECT s.user_id, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND u.banned = 0').get(m[1]);
  if (!row) return null;
  return row;
}
function anonymousUser() {
  return { id: 0, login: 'anonymous', display_name: 'Аноним', avatar: '', is_admin: 0 };
}
function currentUser(req) {
  const s = getSession(req);
  return s || anonymousUser();
}
function csrfOk(req, user) {
  if (!user || !user.id) return true;
  const m = /eblo_session=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return false;
  const token = req.headers['x-csrf-token'] || (req.body && req.body.csrf_token) || '';
  return token === m[1];
}

function feedFileRow(row) {
  if (!row) return null;
  let owner = null;
  if (row.user_id) {
    owner = DB.prepare('SELECT login, display_name, avatar, is_moderator FROM users WHERE id=?').get(row.user_id);
  }
  const isAlbum = !!row.is_album;
  let previewType = row.type;
  let previewCode = row.short_code;
  if (isAlbum) {
    const first = DB.prepare('SELECT type, short_code FROM posts WHERE section_code=? AND short_code != ? ORDER BY id LIMIT 1').get(row.section_code, row.short_code) ||
      DB.prepare('SELECT type, short_code FROM posts WHERE section_code=? ORDER BY id LIMIT 1').get(row.section_code);
    if (first) { previewType = first.type; previewCode = first.short_code; }
  }
  return {
    short_code: row.short_code,
    type: row.type,
    is_album: isAlbum,
    preview_type: previewType,
    preview_code: previewCode,
    saved_filename: row.saved_filename,
    original_filename: row.original_filename,
    thumbnail_url: row.type === 'audio' ? '' : ('/uploads/thumbs/' + row.short_code + '_thumb.webp'),
    title: row.title,
    description: row.description,
    views: row.views,
    likes_count: row.likes_count,
    comments_count: row.comments_count,
    blur: row.blur ? '1' : '0',
    created: row.created,
    owner_login: owner ? owner.login : 'anonymous',
    owner_display_name: owner ? (owner.display_name || owner.login) : '',
    owner_avatar: owner ? owner.avatar : '',
    owner_badge_icon: owner ? (userBadge(owner) ? userBadge(owner).icon : '') : '',
    owner_badge_name: owner ? (userBadge(owner) ? userBadge(owner).name : '') : '',
  };
}

function extractTags(text) {
  const tags = [];
  const re = /#([\p{L}\p{N}_]+)/gu;
  let m;
  while ((m = re.exec(text || ''))) tags.push(m[1].toLowerCase());
  return [...new Set(tags)];
}
function applyTags(postId, title, description) {
  DB.prepare('DELETE FROM post_tags WHERE post_id=?').run(postId);
  const ins = DB.prepare('INSERT OR IGNORE INTO post_tags (post_id, tag) VALUES (?,?)');
  const tagIns = DB.prepare('INSERT INTO tags (tag, posts_count) VALUES (?, 1) ON CONFLICT(tag) DO UPDATE SET posts_count = posts_count + 1');
  for (const t of extractTags(title + ' ' + description)) {
    ins.run(postId, t);
    tagIns.run(t);
  }
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

const upload = multer({
  storage: multer.diskStorage({ destination: (req, f, cb) => cb(null, TMP_DIR) }),
  limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 60 },
});

app.use('/static', express.static(path.join(PUBLIC_DIR, 'static'), { maxAge: '7d', immutable: false, index: false }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '30d', index: false, fallthrough: true }));
app.use('/profile', express.static(PROFILES_DIR, { maxAge: '1d', index: false, fallthrough: true }));

const pages = require('./pages')({ DB, publicUser, currentUser });

app.get(['/', '/feed', '/videos', '/new', '/games', '/login', '/@:login', '/search', '/terms'], (req, res) => pages.handle(req, res));
app.get('/session-status', (req, res) => {
  const u = getSession(req);
  res.json({ authenticated: !!u, user: u ? publicUser(u) : null });
});
function modAuthed(req) {
  if (adminAuthed(req)) return true;
  const u = currentUser(req);
  return !!(u && u.id && (u.is_moderator || u.is_admin));
}

function reportsRows() {
  const reps = DB.prepare(`SELECT r.id, r.post_id, r.reason, r.text, r.created,
    p.short_code, p.title, p.deleted AS post_deleted,
    u.login AS reporter_login
    FROM reports r
    LEFT JOIN posts p ON p.id = r.post_id
    LEFT JOIN users u ON u.id = r.user_id
    WHERE r.status='new'
    ORDER BY r.created DESC`).all();
  if (!reps.length) return '<tr><td colspan="6" style="color:#888">Новых жалоб нет</td></tr>';
  return reps.map(r => {
    const date = new Date(r.created * 1000);
    const ds = [String(date.getDate()).padStart(2, '0'), String(date.getMonth() + 1).padStart(2, '0'), date.getFullYear()].join('.') + ' ' + String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
    const postCell = r.post_deleted
      ? '<span style="color:#888">пост удалён</span>'
      : `<a href="/${escapeHtml(r.short_code)}" target="_blank" rel="noopener" style="color:#789d2a;text-decoration:none">/${escapeHtml(r.short_code)}</a> <span style="color:#aaa">${escapeHtml(String(r.title || '').slice(0, 60))}</span>`;
    return `<tr data-report-id="${r.id}"><td>${postCell}</td><td>${escapeHtml(r.reason)}</td><td>${escapeHtml(String(r.text || '').slice(0, 80))}</td><td>${escapeHtml(r.reporter_login || 'аноним')}</td><td>${ds}</td><td><button class="rep-del" data-id="${r.id}">Удалить пост</button> <button class="rep-dismiss" data-id="${r.id}">Отклонить</button></td></tr>`;
  }).join('');
}

function videoSubsRows() {
  const subs = DB.prepare(`SELECT v.id, v.youtube_id, v.title, v.description, v.status, v.created,
    u.login AS submitter_login
    FROM video_subs v LEFT JOIN users u ON u.id = v.user_id
    WHERE v.status IN ('new','approved')
    ORDER BY v.created DESC`).all();
  if (!subs.length) return '<tr><td colspan="5" style="color:#888">Предложек нет</td></tr>';
  return subs.map(v => {
    const date = new Date(v.created * 1000);
    const ds = [String(date.getDate()).padStart(2, '0'), String(date.getMonth() + 1).padStart(2, '0'), date.getFullYear()].join('.') + ' ' + String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
    const statusLabel = v.status === 'approved' ? '<span style="color:#789d2a">Одобрено</span>' : '<span style="color:#e0b64a">Новая</span>';
    const actions = v.status === 'new'
      ? `<button class="video-approve" data-id="${v.id}">Одобрить</button> <button class="video-reject" data-id="${v.id}">Отклонить</button>`
      : `<button class="video-del" data-id="${v.id}">Убрать</button>`;
    return `<tr><td><a href="https://www.youtube.com/watch?v=${escapeHtml(v.youtube_id)}" target="_blank" rel="noopener" style="color:#789d2a;text-decoration:none">${escapeHtml(String(v.title).slice(0, 50))}</a><br><span style="color:#888;font-size:13px">${escapeHtml(v.youtube_id)}${v.description ? ' &middot; ' + escapeHtml(String(v.description).slice(0, 60)) : ''}</span></td><td>${escapeHtml(v.submitter_login || 'аноним')}</td><td>${ds}</td><td>${statusLabel}</td><td>${actions}</td></tr>`;
  }).join('');
}

app.get('/admin', (req, res) => {
  if (!ADMIN_ENABLED) return res.status(503).type('html').send('Админ-панель не настроена');
  const isFullAdmin = adminAuthed(req);
  const siteUser = currentUser(req);
  const isMod = !isFullAdmin && siteUser && siteUser.id && (siteUser.is_moderator || siteUser.is_admin);
  if (!isFullAdmin && !isMod) {
    const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Вход - Админ-панель</title><meta name="viewport" content="width=device-width, initial-scale=1.0"><style>body{background:#141414;color:#ebebeb;font-family:'Handjet',Arial,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}.login-box{background:#1f1f1f;border:1px solid rgba(255,255,255,0.1);border-radius:14px;padding:36px;width:340px;box-sizing:border-box}h1{color:#789d2a;font-size:24px;letter-spacing:1px;text-transform:uppercase;margin:0 0 20px}input{width:100%;box-sizing:border-box;background:#141414;border:1px solid rgba(255,255,255,0.15);border-radius:8px;color:#fff;font:inherit;font-size:18px;padding:12px 14px;outline:none}input:focus{border-color:#789d2a}button{width:100%;margin-top:16px;background:#789d2a;border:none;border-radius:8px;color:#fff;cursor:pointer;font:inherit;font-size:18px;font-weight:700;letter-spacing:1.3px;padding:13px 0;text-transform:uppercase}.err{color:#ff6b6b;font-size:15px;margin-top:12px}</style></head><body><form class="login-box" method="post" action="/admin/login"><h1>Админ-панель</h1><input type="password" name="password" placeholder="Пароль" autofocus required>${req.query.err ? '<div class="err">Неверный пароль</div>' : ''}<button type="submit">Войти</button></form></body></html>`;
    return res.type('html').send(html);
  }
  let usersTable = '';
  if (isFullAdmin) {
    const users = DB.prepare(`SELECT u.id, u.login, u.display_name, u.avatar, u.is_admin, u.is_moderator, u.banned, u.created,
      (SELECT COUNT(*) FROM posts p WHERE p.user_id=u.id AND p.deleted=0) AS posts_count
      FROM users u ORDER BY u.created DESC`).all();
    const rows = users.map(u => {
      const role = u.is_admin ? 'Администратор' : (u.is_moderator ? 'Модератор' : 'Пользователь');
      const roleCls = u.is_admin ? 'role-admin' : (u.is_moderator ? 'role-mod' : '');
      const roleCell = u.banned ? '<span class="role role-ban">Забанен</span>' : `<span class="role ${roleCls}">${role}</span>`;
      const date = new Date(u.created * 1000);
      const ds = [String(date.getDate()).padStart(2, '0'), String(date.getMonth() + 1).padStart(2, '0'), date.getFullYear()].join('.');
      return `<tr><td><img class="avatar" src="${escapeHtml(u.avatar || '/static/image/user.svg')}" alt=""></td><td class="login">${escapeHtml(u.login)}</td><td>${escapeHtml(u.display_name || '')}</td><td>${roleCell}</td><td>${ds}</td><td>${u.posts_count}</td><td>${u.is_admin ? '' : `<button class="toggle-mod" data-login="${escapeHtml(u.login)}">${u.is_moderator ? 'Снять модератора' : 'Сделать модератором'}</button><button class="ban-btn" data-login="${escapeHtml(u.login)}">${u.banned ? 'Разбанить' : 'Забанить'}</button><button class="del-user-btn" data-login="${escapeHtml(u.login)}">Удалить</button>`}</td></tr>`;
    }).join('');
    usersTable = `<table><thead><tr><th>Аватар</th><th>Логин</th><th>Имя</th><th>Роль</th><th>Регистрация</th><th>Постов</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  const heading = isFullAdmin ? 'Админ-панель' : 'Модерация';
  const modNote = isFullAdmin ? '' : `<div style="color:#888;font-size:15px;margin-bottom:20px">Вы вошли как модератор: ${escapeHtml(siteUser.login)}</div>`;
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${heading}</title><meta name="viewport" content="width=device-width, initial-scale=1.0"><style>body{background:#141414;color:#ebebeb;font-family:'Handjet',Arial,sans-serif;margin:0;padding:24px}.wrap{max-width:900px;margin:0 auto}h1{color:#789d2a;font-size:24px;letter-spacing:1px;text-transform:uppercase;display:inline-block;margin:0}.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:20px}.logout{color:#aaa;font-size:16px;text-decoration:none}.logout:hover{color:#fff}h2{color:#aaa;font-size:15px;letter-spacing:1.2px;text-transform:uppercase;margin:28px 0 10px}table{width:100%;border-collapse:collapse;background:#1f1f1f;border:1px solid rgba(255,255,255,0.1);border-radius:14px;overflow:hidden}th,td{padding:12px 16px;text-align:left;font-size:16px;border-bottom:1px solid rgba(255,255,255,0.06)}th{color:#aaa;font-size:13px;letter-spacing:1.2px;text-transform:uppercase;background:#262626}tr:last-child td{border-bottom:none}.avatar{width:36px;height:36px;border-radius:50%;object-fit:cover;vertical-align:middle}.login{font-weight:700}.role{font-size:14px;font-weight:600;padding:4px 10px;border-radius:999px;background:rgba(255,255,255,0.06);color:#aaa}.role-mod{background:rgba(120,157,42,0.15);color:#789d2a}.role-admin{background:rgba(200,100,255,0.15);color:#c864ff}.toggle-mod{background:transparent;border:1px solid rgba(120,157,42,0.5);border-radius:8px;color:#789d2a;cursor:pointer;font:inherit;font-size:14px;padding:7px 12px}.toggle-mod:hover{background:rgba(120,157,42,0.15)}.rep-del,.rep-dismiss,.video-approve,.video-reject,.video-del,.ban-btn,.del-user-btn{background:transparent;border:1px solid rgba(255,255,255,0.2);border-radius:8px;color:#ebebeb;cursor:pointer;font:inherit;font-size:14px;padding:7px 12px}.rep-del,.video-del,.del-user-btn{border-color:rgba(255,107,107,0.5);color:#ff6b6b}.rep-del:hover,.video-del:hover,.del-user-btn:hover{background:rgba(255,107,107,0.12)}.ban-btn{border-color:rgba(234,179,8,0.5);color:#eab308}.ban-btn:hover{background:rgba(234,179,8,0.12)}.role-ban{background:rgba(255,107,107,0.15);color:#ff6b6b}.rep-dismiss:hover,.video-reject:hover{background:rgba(255,255,255,0.08)}.video-approve{border-color:rgba(120,157,42,0.5);color:#789d2a}.video-approve:hover{background:rgba(120,157,42,0.15)}#msg{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#789d2a;color:#fff;border-radius:8px;padding:10px 18px;font-size:16px;opacity:0;transition:opacity .3s;pointer-events:none}#msg.show{opacity:1}</style></head><body><div class="wrap"><div class="top"><h1>${heading}</h1><a class="logout" href="/admin/logout">Выйти</a></div>${modNote}<h2>Жалобы</h2><table><thead><tr><th>Пост</th><th>Причина</th><th>Текст</th><th>Репортер</th><th>Дата</th><th></th></tr></thead><tbody id="reports-tbody">${reportsRows()}</tbody></table><h2>Видео предложки</h2><table><thead><tr><th>Видео</th><th>Автор</th><th>Дата</th><th>Статус</th><th></th></tr></thead><tbody id="video-subs-tbody">${videoSubsRows()}</tbody></table>${usersTable ? '<h2>Пользователи</h2>' + usersTable : ''}</div><div id="msg"></div><script>document.querySelectorAll('.toggle-mod').forEach(function(b){b.addEventListener('click',function(){var l=b.dataset.login;fetch('/admin/toggle-mod',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({login:l})}).then(function(r){return r.json()}).then(function(d){if(d.success){b.textContent=d.is_moderator?'Снять модератора':'Сделать модератором';var td=b.parentElement.parentElement;var r=td.parentElement.querySelector('.role');r.textContent=d.is_moderator?'Модератор':'Пользователь';r.className='role '+(d.is_moderator?'role-mod':'');var m=document.getElementById('msg');m.textContent='Готово';m.classList.add('show');setTimeout(function(){m.classList.remove('show')},1500)}})});});document.querySelectorAll('.ban-btn').forEach(function(b){b.addEventListener('click',function(){var l=b.dataset.login;fetch('/admin/toggle-ban',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({login:l})}).then(function(r){return r.json()}).then(function(d){if(d.success)location.reload();else alert(d.error||'Ошибка')})})});document.querySelectorAll('.del-user-btn').forEach(function(b){b.addEventListener('click',function(){if(!confirm('Удалить аккаунт вместе со всеми его постами и комментариями? Это необратимо.'))return;var l=b.dataset.login;fetch('/admin/delete-user',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({login:l})}).then(function(r){return r.json()}).then(function(d){if(d.success)location.reload();else alert(d.error||'Ошибка')})})});document.querySelectorAll('.rep-del').forEach(function(b){b.addEventListener('click',function(){if(!confirm('Удалить пост?'))return;fetch('/admin/reports/'+b.dataset.id+'/delete',{method:'POST'}).then(function(r){return r.json()}).then(function(d){if(d.success)location.reload();else alert(d.error||'Ошибка')})})});document.querySelectorAll('.rep-dismiss').forEach(function(b){b.addEventListener('click',function(){fetch('/admin/reports/'+b.dataset.id+'/dismiss',{method:'POST'}).then(function(r){return r.json()}).then(function(d){if(d.success)location.reload();else alert(d.error||'Ошибка')})})});document.querySelectorAll('.video-approve').forEach(function(b){b.addEventListener('click',function(){fetch('/admin/video-subs/'+b.dataset.id+'/approve',{method:'POST'}).then(function(r){return r.json()}).then(function(d){if(d.success)location.reload();else alert(d.error||'Ошибка')})})});document.querySelectorAll('.video-reject').forEach(function(b){b.addEventListener('click',function(){fetch('/admin/video-subs/'+b.dataset.id+'/reject',{method:'POST'}).then(function(r){return r.json()}).then(function(d){if(d.success)location.reload();else alert(d.error||'Ошибка')})})});document.querySelectorAll('.video-del').forEach(function(b){b.addEventListener('click',function(){if(!confirm('Убрать видео из ленты?'))return;fetch('/admin/video-subs/'+b.dataset.id+'/delete',{method:'POST'}).then(function(r){return r.json()}).then(function(d){if(d.success)location.reload();else alert(d.error||'Ошибка')})})});</script></body></html>`;
  res.type('html').send(html);
});

app.post('/admin/reports/:id/dismiss', (req, res) => {
  if (!modAuthed(req)) return res.status(401).json({ success: false, error: 'Не авторизовано' });
  const id = parseInt(req.params.id, 10);
  if (!id) return res.status(400).json({ success: false, error: 'Неверный id' });
  const r = DB.prepare("SELECT * FROM reports WHERE id=? AND status='new'").get(id);
  if (!r) return res.status(404).json({ success: false, error: 'Жалоба не найдена' });
  DB.prepare("UPDATE reports SET status='processed' WHERE id=?").run(id);
  res.json({ success: true });
});

app.post('/admin/reports/:id/delete', (req, res) => {
  if (!modAuthed(req)) return res.status(401).json({ success: false, error: 'Не авторизовано' });
  const id = parseInt(req.params.id, 10);
  if (!id) return res.status(400).json({ success: false, error: 'Неверный id' });
  const r = DB.prepare("SELECT * FROM reports WHERE id=? AND status='new'").get(id);
  if (!r) return res.status(404).json({ success: false, error: 'Жалоба не найдена' });
  const post = DB.prepare('SELECT * FROM posts WHERE id=?').get(r.post_id);
  if (!post) return res.status(404).json({ success: false, error: 'Пост не найден' });
  DB.prepare('UPDATE posts SET deleted=1 WHERE id=? OR section_code=?').run(post.id, post.short_code);
  try {
    for (const row of DB.prepare('SELECT * FROM posts WHERE id=? OR section_code=?').all(post.id, post.short_code)) {
      const dir = path.join(UPLOAD_DIR, row.short_code);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(path.join(THUMB_DIR, row.short_code + '_thumb.webp'), { force: true });
      fs.rmSync(path.join(THUMB_DIR, row.short_code + '_thumb.jpg'), { force: true });
    }
  } catch (e) { }
  DB.prepare("UPDATE reports SET status='deleted' WHERE post_id=? AND status='new'").run(post.id);
  res.json({ success: true });
});

app.post('/admin/login', (req, res) => {
  if (!ADMIN_ENABLED) return res.status(503).send('Не настроено');
  const pw = String((req.body || {}).password || '');
  if (!checkAdminPassword(pw)) return res.redirect('/admin?err=1');
  res.setHeader('Set-Cookie', 'eblo_admin=' + ADMIN_SESSION_TOKEN + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800');
  res.redirect('/admin');
});

app.post('/admin/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'eblo_admin=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  res.redirect('/admin');
});

app.post('/admin/toggle-mod', (req, res) => {
  if (!adminAuthed(req)) return res.status(401).json({ success: false, error: 'Не авторизовано' });
  const login = String((req.body || {}).login || '');
  const user = DB.prepare('SELECT id, is_admin, is_moderator FROM users WHERE login=? COLLATE NOCASE').get(login);
  if (!user) return res.status(404).json({ success: false, error: 'Пользователь не найден' });
  if (user.is_admin) return res.status(400).json({ success: false, error: 'Нельзя менять роль администратора' });
  const next = user.is_moderator ? 0 : 1;
  DB.prepare('UPDATE users SET is_moderator=? WHERE id=?').run(next, user.id);
  res.json({ success: true, is_moderator: !!next });
});

app.post('/admin/toggle-ban', (req, res) => {
  if (!adminAuthed(req)) return res.status(401).json({ success: false, error: 'Не авторизовано' });
  const login = String((req.body || {}).login || '');
  const user = DB.prepare('SELECT id, is_admin, banned FROM users WHERE login=? COLLATE NOCASE').get(login);
  if (!user) return res.status(404).json({ success: false, error: 'Пользователь не найден' });
  if (user.is_admin) return res.status(400).json({ success: false, error: 'Нельзя забанить администратора' });
  const next = user.banned ? 0 : 1;
  DB.prepare('UPDATE users SET banned=? WHERE id=?').run(next, user.id);
  if (next) DB.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
  res.json({ success: true, banned: !!next });
});

app.post('/admin/delete-user', (req, res) => {
  if (!adminAuthed(req)) return res.status(401).json({ success: false, error: 'Не авторизовано' });
  const login = String((req.body || {}).login || '');
  const user = DB.prepare('SELECT id, is_admin FROM users WHERE login=? COLLATE NOCASE').get(login);
  if (!user) return res.status(404).json({ success: false, error: 'Пользователь не найден' });
  if (user.is_admin) return res.status(400).json({ success: false, error: 'Нельзя удалить администратора' });
  const id = user.id;
  DB.prepare('DELETE FROM post_votes WHERE user_id=?').run(id);
  DB.prepare('DELETE FROM comment_votes WHERE user_id=?').run(id);
  DB.prepare('DELETE FROM comments WHERE user_id=?').run(id);
  DB.prepare('UPDATE posts SET deleted=1 WHERE user_id=? AND deleted=0').run(id);
  DB.prepare('DELETE FROM video_sub_likes WHERE user_id=?').run(id);
  DB.prepare("UPDATE video_subs SET status='deleted' WHERE user_id=? AND status != 'deleted'").run(id);
  DB.prepare('DELETE FROM reports WHERE user_id=?').run(id);
  DB.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
  DB.prepare('DELETE FROM users WHERE id=?').run(id);
  res.json({ success: true });
});

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
app.get('/:code', (req, res) => pages.handle(req, res));

module.exports = { app, DB, feedFileRow, publicUser, currentUser, uniqueCode };

app.post('/api/auth/login', (req, res) => {
  const { login, password } = req.body || {};
  if (!login || !password) return res.status(400).json({ success: false, error: 'Введите логин и пароль' });
  const user = DB.prepare('SELECT * FROM users WHERE login = ? COLLATE NOCASE').get(String(login).trim());
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ success: false, error: 'Неверный логин или пароль' });
  }
  if (user.banned) return res.status(403).json({ success: false, error: 'Аккаунт заблокирован' });
  const token = crypto.randomBytes(32).toString('hex');
  DB.prepare('INSERT INTO sessions (token, user_id, created) VALUES (?,?,?)').run(token, user.id, now());
  res.cookie('eblo_session', token, { maxAge: 365 * 24 * 3600 * 1000, httpOnly: true, sameSite: 'lax', secure: true, path: '/' });
  res.json({ success: true, user: publicUser(user) });
});

app.post('/api/auth/register', (req, res) => {
  const { login, password, display_name } = req.body || {};
  const loginS = String(login || '').trim().replace(/[^a-zA-Z0-9_]/g, '');
  if (loginS.length < 3 || loginS.length > 24) return res.status(400).json({ success: false, error: 'Логин: 3–24 символа (буквы, цифры, _)' });
  if (!password || String(password).length < 6) return res.status(400).json({ success: false, error: 'Пароль: минимум 6 символов' });
  const exists = DB.prepare('SELECT 1 FROM users WHERE login = ? COLLATE NOCASE').get(loginS);
  if (exists) return res.status(409).json({ success: false, error: 'Такой логин уже занят' });
  const display = String(display_name || loginS).trim().slice(0, 32) || loginS;
  const info = DB.prepare('INSERT INTO users (login, password_hash, display_name, avatar, created) VALUES (?,?,?,?,?)')
    .run(loginS, hashPassword(String(password)), display, '', now());
  const token = crypto.randomBytes(32).toString('hex');
  DB.prepare('INSERT INTO sessions (token, user_id, created) VALUES (?,?,?)').run(token, info.lastInsertRowid, now());
  res.cookie('eblo_session', token, { maxAge: 365 * 24 * 3600 * 1000, httpOnly: true, sameSite: 'lax', secure: true, path: '/' });
  const user = DB.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid);
  res.json({ success: true, user: publicUser(user) });
});

app.post('/api/auth/logout', (req, res) => {
  const m = /eblo_session=([^;]+)/.exec(req.headers.cookie || '');
  if (m) DB.prepare('DELETE FROM sessions WHERE token=?').run(m[1]);
  res.clearCookie('eblo_session', { path: '/' });
  res.json({ success: true });
});

app.get('/api/feed', (req, res) => {
  const q = req.query;
  const sort = String(q.sort || 'best');
  const type = String(q.type || 'all');
  const time = String(q.time || 'all');
  const tag = String(q.tag || '').replace(/^#/, '').toLowerCase().trim();
  const limit = Math.min(Math.max(parseInt(q.limit) || 15, 1), 60);
  const offset = Math.max(parseInt(q.offset) || 0, 0);

  const where = ['deleted = 0', 'is_private = 0'];
  if (type !== 'all') where.push(type === 'albums' ? 'is_album = 1' : `type = '${type}'`);
  if (sort !== 'new') {
    const t = now();
    const day = 86400;
    const periods = { today: t - day, week: t - 7 * day, month: t - 30 * day, year: t - 365 * day };
    if (periods[time]) where.push(`created >= ${periods[time]}`);
  }
  if (tag) {
    const tagRow = DB.prepare('SELECT 1 FROM tags WHERE tag=?').get(tag);
    if (!tagRow) {
      return res.json({ files: [], has_more: false, offset: 0, cursor: null, invalid_tag: true, feed_hash: null });
    }
    where.push(`id IN (SELECT post_id FROM post_tags WHERE tag=?)`);
  }
  const orderMap = {
    new: 'created DESC, id DESC',
    popular: 'views DESC, created DESC',
    top_liked: 'likes_count DESC, created DESC',
    top_commented: 'comments_count DESC, created DESC',
    best: '(likes_count*5 + comments_count*8 + views*0.3) DESC, created DESC',
  };
  const order = orderMap[sort] || orderMap.best;

  const base = `FROM posts WHERE ${where.join(' AND ')}`;
  const rows = tag
    ? DB.prepare(`SELECT * ${base} ORDER BY ${order} LIMIT ? OFFSET ?`).all(tag, limit, offset)
    : DB.prepare(`SELECT * ${base} ORDER BY ${order} LIMIT ? OFFSET ?`).all(limit, offset);
  const nextOffset = offset + rows.length;
  const hasMore = rows.length === limit && DB.prepare(`SELECT 1 ${base} LIMIT 1 OFFSET ?`).get(tag ? [tag, nextOffset] : [nextOffset]);
  const feedHash = crypto.createHash('md5').update(sort + type + time + tag + rows.map(r => r.short_code).join(',')).digest('hex').slice(0, 16);
  res.json({
    files: rows.map(feedFileRow),
    has_more: !!hasMore,
    next_offset: nextOffset,
    cursor: null,
    feed_hash: feedHash,
    invalid_tag: false,
  });
});

app.get('/api/post/:code', (req, res) => {
  const code = String(req.params.code);
  const row = DB.prepare('SELECT * FROM posts WHERE short_code=? AND deleted=0').get(code);
  if (!row) return res.status(404).json({ success: false, error: 'Пост не найден' });
  const user = currentUser(req);
  let user_vote = null;
  if (user.id) {
    const v = DB.prepare('SELECT vote FROM post_votes WHERE post_id=? AND user_id=?').get(row.id, user.id);
    if (v) user_vote = v.vote > 0 ? 'up' : v.vote < 0 ? 'down' : null;
  }
  res.json({ success: true, post: feedFileRow(row), user_vote });
});

app.post('/api/post/:code/vote', (req, res) => {
  const code = String(req.params.code);
  const user = currentUser(req);
  if (!csrfOk(req, user)) return res.status(403).json({ success: false, error: 'CSRF: обновите страницу' });
  const post = DB.prepare('SELECT * FROM posts WHERE short_code=? AND deleted=0').get(code);
  if (!post) return res.status(404).json({ success: false, error: 'Пост не найден' });
  const raw = (req.body && req.body.vote !== undefined) ? req.body.vote : 0;
  let v;
  if (raw === 1 || raw === '1' || raw === 'up' || raw === true) v = 1;
  else if (raw === -1 || raw === '-1' || raw === 'down' || raw === false) v = -1;
  else v = 0;
  if (!user.id) return res.status(401).json({ success: false, error: 'Войдите, чтобы голосовать' });
  const prev = DB.prepare('SELECT vote FROM post_votes WHERE post_id=? AND user_id=?').get(post.id, user.id);
  if (!prev) {
    DB.prepare('INSERT INTO post_votes (post_id, user_id, vote, created) VALUES (?,?,?,?)').run(post.id, user.id, v, now());
  } else if (prev.vote === v) {
    DB.prepare('DELETE FROM post_votes WHERE post_id=? AND user_id=?').run(post.id, user.id);
    v === 0 || DB.prepare('UPDATE posts SET likes_count = max(0, likes_count - ?), dislikes_count = max(0, dislikes_count - ?) WHERE id=?').run(v > 0 ? 1 : 0, v < 0 ? 1 : 0, post.id);
  } else {
    DB.prepare('UPDATE post_votes SET vote=? WHERE post_id=? AND user_id=?').run(v, post.id, user.id);
    DB.prepare('UPDATE posts SET likes_count = max(0, likes_count + ?), dislikes_count = max(0, dislikes_count + ?) WHERE id=?')
      .run(v > 0 ? 1 : 0, v < 0 ? 1 : 0, post.id);
    if (prev.vote > 0) DB.prepare('UPDATE posts SET likes_count = max(0, likes_count - 1) WHERE id=?').run(post.id);
    if (prev.vote < 0) DB.prepare('UPDATE posts SET dislikes_count = max(0, dislikes_count - 1) WHERE id=?').run(post.id);
  }
  const score = DB.prepare('SELECT COALESCE(SUM(vote),0) AS s FROM post_votes WHERE post_id=?').get(post.id).s;
  const row = DB.prepare('SELECT * FROM posts WHERE id=?').get(post.id);
  DB.prepare('UPDATE posts SET likes_count=?, dislikes_count=? WHERE id=?').run(
    DB.prepare('SELECT COUNT(*) c FROM post_votes WHERE post_id=? AND vote>0').get(post.id).c,
    DB.prepare('SELECT COUNT(*) c FROM post_votes WHERE post_id=? AND vote<0').get(post.id).c, post.id);
  const uv = DB.prepare('SELECT vote FROM post_votes WHERE post_id=? AND user_id=?').get(post.id, user.id);
  res.json({ success: true, score, user_vote: uv ? (uv.vote > 0 ? 'up' : uv.vote < 0 ? 'down' : null) : null });
});

function commentJson(c) {
  let author = { login: 'anon', name: 'Аноним', avatar: '' };
  if (c.user_id) {
    const u = DB.prepare('SELECT login, display_name, avatar, is_moderator FROM users WHERE id=?').get(c.user_id);
    if (u) {
      const badge = userBadge(u);
      author = { login: u.login, name: u.display_name || u.login, avatar: u.avatar };
      if (badge) { author.badge_icon = badge.icon; author.badge_name = badge.name; }
    }
  }
  return {
    id: c.id,
    content: c.content,
    parent_id: c.parent_id,
    score: c.score,
    created_at: c.created,
    is_deleted: !!c.is_deleted,
    pinned: !!c.pinned,
    author,
  };
}

app.get('/api/post/:code/comments', (req, res) => {
  const post = DB.prepare('SELECT * FROM posts WHERE short_code=? AND deleted=0').get(String(req.params.code));
  if (!post) return res.status(404).json({ success: false, error: 'Пост не найден' });
  const sort = String(req.query.sort || 'best');
  const order = { new: 'created DESC, id DESC', top: 'score DESC, created ASC', controversial: '(score * -1) ASC, created ASC' }[sort] || 'score DESC, created ASC';
  const rows = DB.prepare(`SELECT * FROM comments WHERE post_id=? ORDER BY ${order}`).all(post.id);
  const user = currentUser(req);
  const list = rows.map(c => {
    let user_vote = null;
    if (user.id) {
      const v = DB.prepare('SELECT vote FROM comment_votes WHERE comment_id=? AND user_id=?').get(c.id, user.id);
      if (v) user_vote = v.vote === 1 ? 'up' : 'down';
    }
    const j = commentJson(c);
    j.user_vote = user_vote;
    return j;
  });
  const pinned = DB.prepare('SELECT id FROM comments WHERE post_id=? AND pinned=1 LIMIT 1').get(post.id);
  res.json({ success: true, comments: list, total: list.length, pinned_comment_id: pinned ? pinned.id : 0 });
});

app.post('/api/post/:code/comments', (req, res) => {
  const user = currentUser(req);
  const post = DB.prepare('SELECT * FROM posts WHERE short_code=? AND deleted=0').get(String(req.params.code));
  if (!post) return res.status(404).json({ success: false, error: 'Пост не найден' });
  if (!post.is_private && !user.id) return res.status(401).json({ success: false, error: 'Войдите, чтобы комментировать' });
  const b = req.body || {};
  const text = String(b.text != null ? b.text : (b.content != null ? b.content : '')).trim();
  if (!text || text.length > 2000) return res.status(400).json({ success: false, error: 'Комментарий: 1–2000 символов' });
  const parentId = Math.max(0, Number((req.body || {}).parent_id) || 0);
  const info = DB.prepare('INSERT INTO comments (post_id, user_id, parent_id, content, created) VALUES (?,?,?,?,?)')
    .run(post.id, user.id || null, parentId, text, now());
  DB.prepare('UPDATE posts SET comments_count = (SELECT COUNT(*) FROM comments WHERE post_id=? AND is_deleted=0) WHERE id=?').run(post.id, post.id);
  const c = DB.prepare('SELECT * FROM comments WHERE id=?').get(info.lastInsertRowid);
  const j = commentJson(c);
  j.user_vote = null;
  res.json({ success: true, comment: j, total: post.comments_count + 1 });
});

app.delete('/api/comment/:id', (req, res) => {
  const user = currentUser(req);
  if (!csrfOk(req, user)) return res.status(403).json({ success: false, error: 'CSRF' });
  const c = DB.prepare('SELECT * FROM comments WHERE id=?').get(Number(req.params.id));
  if (!c) return res.status(404).json({ success: false, error: 'Комментарий не найден' });
  const canDelete = user.id && (c.user_id === user.id || user.is_admin);
  if (!canDelete) return res.status(403).json({ success: false, error: 'Нельзя удалить чужой комментарий' });
  DB.prepare('UPDATE comments SET is_deleted=1, content=? WHERE id=?').run('[удалено]', c.id);
  DB.prepare('UPDATE posts SET comments_count = (SELECT COUNT(*) FROM comments WHERE post_id=? AND is_deleted=0) WHERE id=?').run(c.post_id, c.post_id);
  res.json({ success: true });
});

app.post('/api/comment/:id/vote', (req, res) => {
  const user = currentUser(req);
  const c = DB.prepare('SELECT * FROM comments WHERE id=?').get(Number(req.params.id));
  if (!c) return res.status(404).json({ success: false, error: 'Комментарий не найден' });
  if (!user.id) return res.status(401).json({ success: false, error: 'Войдите, чтобы голосовать' });
  const dir = req.body && req.body.vote === 'down' ? -1 : 1;
  const prev = DB.prepare('SELECT vote FROM comment_votes WHERE comment_id=? AND user_id=?').get(c.id, user.id);
  if (prev && prev.vote === dir) {
    DB.prepare('DELETE FROM comment_votes WHERE comment_id=? AND user_id=?').run(c.id, user.id);
  } else if (prev) {
    DB.prepare('UPDATE comment_votes SET vote=? WHERE comment_id=? AND user_id=?').run(dir, c.id, user.id);
  } else {
    DB.prepare('INSERT INTO comment_votes (comment_id, user_id, vote, created) VALUES (?,?,?,?)').run(c.id, user.id, dir, now());
  }
  const score = DB.prepare('SELECT COALESCE(SUM(vote),0) s FROM comment_votes WHERE comment_id=?').get(c.id).s;
  DB.prepare('UPDATE comments SET score=? WHERE id=?').run(score, c.id);
  const uv = DB.prepare('SELECT vote FROM comment_votes WHERE comment_id=? AND user_id=?').get(c.id, user.id);
  res.json({ success: true, score, user_vote: uv ? (uv.vote === 1 ? 'up' : 'down') : null });
});

function pinCommentAction(req, res, action) {
  const user = currentUser(req);
  const post = DB.prepare('SELECT * FROM posts WHERE short_code=? AND deleted=0').get(String(req.params.code));
  if (!post) return res.status(404).json({ success: false, error: 'Пост не найден' });
  const can = user.id && (post.user_id === user.id || user.is_admin);
  if (!can) return res.status(403).json({ success: false, error: 'Недостаточно прав' });
  const cid = Number((req.body || {}).comment_id) || 0;
  if (action === 'pin') DB.prepare('UPDATE comments SET pinned=1 WHERE id=? AND post_id=?').run(cid, post.id);
  else DB.prepare('UPDATE comments SET pinned=0 WHERE id=? AND post_id=?').run(cid, post.id);
  res.json({ success: true });
}
app.post('/api/post/:code/pin_comment', (req, res) => pinCommentAction(req, res, 'pin'));
app.post('/api/post/:code/unpin_comment', (req, res) => pinCommentAction(req, res, 'unpin'));

app.delete('/api/delete/:code', (req, res) => {
  const user = currentUser(req);
  if (!csrfOk(req, user)) return res.status(403).json({ success: false, error: 'CSRF' });
  const code = String(req.params.code);
  const post = DB.prepare('SELECT * FROM posts WHERE short_code=?').get(code);
  if (!post) return res.status(404).json({ success: false, error: 'Пост не найден' });
  const can = user.id && (post.user_id === user.id || user.is_admin || user.is_moderator);
  if (!can) return res.status(403).json({ success: false, error: 'Недостаточно прав' });
  DB.prepare('UPDATE posts SET deleted=1 WHERE id=? OR section_code=?').run(post.id, post.section_code && post.is_album ? post.short_code : post.short_code);
  try {
    for (const row of DB.prepare('SELECT * FROM posts WHERE id=? OR section_code=?').all(post.id, post.short_code)) {
      const dir = path.join(UPLOAD_DIR, row.short_code);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(path.join(THUMB_DIR, row.short_code + '_thumb.webp'), { force: true });
      fs.rmSync(path.join(THUMB_DIR, row.short_code + '_thumb.jpg'), { force: true });
    }
  } catch (e) { }
  DB.prepare("UPDATE reports SET status='deleted' WHERE post_id=? AND status='new'").run(post.id);
  res.json({ success: true });
});

app.post('/api/update/:code', (req, res) => {
  const user = currentUser(req);
  const code = String(req.params.code);
  const post = DB.prepare('SELECT * FROM posts WHERE short_code=? AND deleted=0').get(code);
  if (!post) return res.status(404).json({ success: false, error: 'Пост не найден' });
  const can = user.id && (post.user_id === user.id || user.is_admin);
  if (!can) return res.status(403).json({ success: false, error: 'Недостаточно прав' });
  const b = req.body || {};
  const title = String(b.title === undefined ? post.title : b.title).slice(0, 200);
  const desc = String(b.description === undefined ? post.description : b.description).slice(0, 2000);
  const priv = b.private !== undefined ? (b.private === '1' || b.private === true ? 1 : 0) : post.is_private;
  const blur = b.blur !== undefined ? (b.blur === '1' || b.blur === true ? 1 : 0) : post.blur;
  DB.prepare('UPDATE posts SET title=?, description=?, is_private=?, blur=? WHERE id=?').run(title, desc, priv, blur, post.id);
  DB.prepare('UPDATE posts SET title=?, description=?, is_private=?, blur=? WHERE section_code=? AND id != ?')
    .run(title, desc, priv, blur, post.short_code, post.id);
  applyTags(post.id, title, desc);
  res.json({ success: true });
});

app.post('/api/report', (req, res) => {
  const user = currentUser(req);
  const b = req.body || {};
  const code = String(b.post_code || b.code || '');
  const post = DB.prepare('SELECT id FROM posts WHERE short_code=?').get(code);
  if (!post) return res.status(404).json({ success: false, error: 'Пост не найден' });
  DB.prepare('INSERT INTO reports (post_id, user_id, reason, text, created) VALUES (?,?,?,?,?)')
    .run(post.id, user.id || null, String(b.reason || '').slice(0, 100), String(b.text || '').slice(0, 2000), now());
  res.json({ success: true });
});

async function fetchYoutubeMeta(id) {
  for (const url of [
    'https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=' + encodeURIComponent(id) + '&format=json',
    'https://noembed.com/embed?url=https://www.youtube.com/watch?v=' + encodeURIComponent(id)
  ]) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (r.ok) {
        const j = await r.json();
        if (j && j.title) return { title: String(j.title).slice(0, 200), channel: String(j.author_name || '').slice(0, 100) };
      }
    } catch (e) { }
  }
  return { title: '', channel: '' };
}

app.get('/api/7tv/emotes', async (req, res) => {
  const twitchId = String(req.query.twitch_id || '').trim();
  const key = twitchId || 'global';
  const cached = SEVEN_TV_CACHE.get(key);
  if (cached && Date.now() - cached.ts < 6 * 3600 * 1000) return res.json({ success: true, emotes: cached.emotes });
  try {
    const url = twitchId
      ? 'https://7tv.io/v3/users/twitch/' + encodeURIComponent(twitchId)
      : 'https://7tv.io/v3/emote-sets/global';
    const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error('7TV http ' + r.status);
    const j = await r.json();
    const list = twitchId ? (j && j.emote_set && j.emote_set.emotes) : (j && j.emotes);
    if (!Array.isArray(list)) throw new Error('7TV bad payload');
    const emotes = list
      .map(e => ({ id: String(e.id || ''), name: String(e.name || '') }))
      .filter(e => e.id && e.name);
    SEVEN_TV_CACHE.set(key, { ts: Date.now(), emotes });
    return res.json({ success: true, emotes });
  } catch (e) {
    const stale = SEVEN_TV_CACHE.get(key);
    if (stale) return res.json({ success: true, emotes: stale.emotes });
    return res.status(502).json({ success: false, error: '7TV недоступен' });
  }
});

app.post('/api/video-submit', async (req, res) => {
  const user = currentUser(req);
  if (!user || !user.id) return res.status(401).json({ success: false, error: 'Войдите, чтобы предлагать видео' });
  if (!csrfOk(req, user)) return res.status(403).json({ success: false, error: 'CSRF' });
  const b = req.body || {};
  const yid = parseYoutubeId(b.url || '');
  if (!yid) return res.status(400).json({ success: false, error: 'Укажите ссылку на видео YouTube' });
  const pending = DB.prepare("SELECT COUNT(*) c FROM video_subs WHERE user_id=? AND status='new'").get(user.id).c;
  if (pending >= 3) return res.status(429).json({ success: false, error: 'Не больше 3 ожидающих предложок' });
  const dup = DB.prepare("SELECT id FROM video_subs WHERE youtube_id=? AND status != 'rejected' AND status != 'deleted'").get(yid);
  if (dup) return res.status(400).json({ success: false, error: 'Это видео уже предложено' });
  const meta = await fetchYoutubeMeta(yid);
  let title = meta.title;
  if (!title) title = String(b.title || '').trim().slice(0, 200);
  if (!title) title = 'YouTube видео';
  DB.prepare('INSERT INTO video_subs (user_id, youtube_id, title, description, channel, created) VALUES (?,?,?,?,?,?)')
    .run(user.id, yid, title, String(b.description || '').trim().slice(0, 500), meta.channel, now());
  res.json({ success: true });
});

app.post('/api/video-sub-like', (req, res) => {
  const user = currentUser(req);
  if (!user || !user.id) return res.status(401).json({ success: false, error: 'Войдите, чтобы ставить лайки' });
  if (!csrfOk(req, user)) return res.status(403).json({ success: false, error: 'CSRF' });
  const id = parseInt((req.body || {}).id, 10);
  if (!id) return res.status(400).json({ success: false, error: 'Неверный id' });
  const v = DB.prepare("SELECT id FROM video_subs WHERE id=? AND status='approved'").get(id);
  if (!v) return res.status(404).json({ success: false, error: 'Видео не найдено' });
  const ex = DB.prepare('SELECT id FROM video_sub_likes WHERE video_id=? AND user_id=?').get(id, user.id);
  if (ex) DB.prepare('DELETE FROM video_sub_likes WHERE id=?').run(ex.id);
  else DB.prepare('INSERT INTO video_sub_likes (video_id, user_id, created) VALUES (?,?,?)').run(id, user.id, now());
  const count = DB.prepare('SELECT COUNT(*) c FROM video_sub_likes WHERE video_id=?').get(id).c;
  res.json({ success: true, liked: !ex, count });
});

app.post('/admin/video-subs/:id/approve', (req, res) => {
  if (!modAuthed(req)) return res.status(401).json({ success: false, error: 'Не авторизовано' });
  const id = parseInt(req.params.id, 10);
  if (!id) return res.status(400).json({ success: false, error: 'Неверный id' });
  const v = DB.prepare("SELECT * FROM video_subs WHERE id=? AND status='new'").get(id);
  if (!v) return res.status(404).json({ success: false, error: 'Предложка не найдена' });
  const mod = currentUser(req);
  DB.prepare("UPDATE video_subs SET status='approved', moderated_by=?, moderated_at=? WHERE id=?").run(mod && mod.id ? mod.id : 0, now(), id);
  res.json({ success: true });
});

app.post('/admin/video-subs/:id/reject', (req, res) => {
  if (!modAuthed(req)) return res.status(401).json({ success: false, error: 'Не авторизовано' });
  const id = parseInt(req.params.id, 10);
  if (!id) return res.status(400).json({ success: false, error: 'Неверный id' });
  const v = DB.prepare("SELECT * FROM video_subs WHERE id=? AND status='new'").get(id);
  if (!v) return res.status(404).json({ success: false, error: 'Предложка не найдена' });
  DB.prepare("UPDATE video_subs SET status='rejected', moderated_by=?, moderated_at=? WHERE id=?").run(0, now(), id);
  res.json({ success: true });
});

app.post('/admin/video-subs/:id/delete', (req, res) => {
  if (!modAuthed(req)) return res.status(401).json({ success: false, error: 'Не авторизовано' });
  const id = parseInt(req.params.id, 10);
  if (!id) return res.status(400).json({ success: false, error: 'Неверный id' });
  const v = DB.prepare("SELECT * FROM video_subs WHERE id=? AND status='approved'").get(id);
  if (!v) return res.status(404).json({ success: false, error: 'Видео не найдено' });
  DB.prepare("UPDATE video_subs SET status='deleted', moderated_by=?, moderated_at=? WHERE id=?").run(0, now(), id);
  res.json({ success: true });
});

app.get('/download/file/:code', (req, res) => {
  const code = String(req.params.code);
  const post = DB.prepare('SELECT * FROM posts WHERE short_code=? AND deleted=0').get(code);
  if (!post) return res.status(404).type('html').send('Пост не найден');
  const user = currentUser(req);
  const isOwner = user.id && post.user_id === user.id;
  if (post.is_private && !isOwner && !user.is_admin) return res.status(404).type('html').send('Пост не найден');
  const file = path.join(UPLOAD_DIR, post.saved_filename);
  if (!file.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(file)) return res.status(404).type('html').send('Файл не найден');
  res.download(file, path.basename(post.original_filename || post.saved_filename));
});

app.get('/download/album/:code', (req, res) => {
  const code = String(req.params.code);
  const album = DB.prepare('SELECT * FROM posts WHERE short_code=? AND deleted=0 AND is_album=1').get(code);
  if (!album) return res.status(404).type('html').send('Альбом не найден');
  const user = currentUser(req);
  const isOwner = user.id && album.user_id === user.id;
  if (album.is_private && !isOwner && !user.is_admin) return res.status(404).type('html').send('Альбом не найден');
  const slides = DB.prepare('SELECT * FROM posts WHERE section_code=? AND deleted=0 ORDER BY id').all(album.short_code);
  const files = [];
  const names = new Set();
  for (const s of [album, ...slides]) {
    const f = path.join(UPLOAD_DIR, s.saved_filename);
    if (!f.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(f)) continue;
    let name = path.basename(s.original_filename || s.saved_filename);
    if (names.has(name)) {
      const ext = path.extname(name);
      const base = path.basename(name, ext);
      let i = 2;
      while (names.has(base + '_' + i + ext)) i++;
      name = base + '_' + i + ext;
    }
    names.add(name);
    files.push({ file: f, name });
  }
  if (!files.length) return res.status(404).type('html').send('Файлы не найдены');
  const zipPath = path.join(TMP_DIR, album.short_code + '_' + Date.now() + '.zip');
  const args = ['-j', '-q', zipPath];
  for (const f of files) args.push(f.file);
  execFile(ZIP_BIN, args, (err) => {
    if (err) {
      try { fs.unlinkSync(zipPath); } catch (e) {}
      return res.status(500).type('html').send('Ошибка создания архива');
    }
    res.download(zipPath, album.short_code + '.zip', () => {
      try { fs.unlinkSync(zipPath); } catch (e) {}
    });
  });
});

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH || '';
const ADMIN_ENABLED = !!(ADMIN_PASSWORD || ADMIN_PASSWORD_HASH);
const ADMIN_SESSION_TOKEN = process.env.ADMIN_SESSION_TOKEN || (ADMIN_ENABLED
  ? crypto.createHmac('sha256', ADMIN_PASSWORD_HASH || ADMIN_PASSWORD).update('eblo-admin-session').digest('hex')
  : '');
function checkAdminPassword(pw) {
  if (ADMIN_PASSWORD_HASH) return verifyPassword(pw, ADMIN_PASSWORD_HASH);
  if (!ADMIN_PASSWORD) return false;
  const a = crypto.createHash('sha256').update(String(pw)).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}
function adminAuthed(req) {
  const m = /eblo_admin=([^;]+)/.exec(req.headers.cookie || '');
  if (!ADMIN_SESSION_TOKEN || !m) return false;
  const supplied = Buffer.from(m[1]);
  const expected = Buffer.from(ADMIN_SESSION_TOKEN);
  return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}


app.get('/api/hashtags', (req, res) => {
  const q = String(req.query.q || '').toLowerCase();
  const rows = q
    ? DB.prepare('SELECT tag, posts_count FROM tags WHERE tag LIKE ? ORDER BY posts_count DESC LIMIT 10').all(q + '%')
    : DB.prepare('SELECT tag, posts_count FROM tags ORDER BY posts_count DESC LIMIT 10').all();
  res.json({ success: true, tags: rows.map(r => ({ tag: r.tag, count: r.posts_count })) });
});

app.get('/api/search/all', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (q.length < 2) return res.json({ success: true, files: [], videos: [], users: [] });
  const like = '%' + q + '%';
  const files = DB.prepare('SELECT * FROM posts WHERE deleted=0 AND is_private=0 AND title LIKE ? ORDER BY created DESC LIMIT 5').all(like)
    .map(r => {
      const f = feedFileRow(r);
      return { short_code: f.short_code, title: f.title, filename: f.saved_filename, type: f.type, thumb_url: f.thumbnail_url };
    });
  const users = DB.prepare('SELECT * FROM users WHERE login LIKE ? OR display_name LIKE ? ORDER BY created DESC LIMIT 5').all(like, like)
    .map(publicUser);
  res.json({ success: true, files, videos: [], users });
});

app.get('/api/user/:login/feed', (req, res) => {
  const user = DB.prepare('SELECT * FROM users WHERE login=? COLLATE NOCASE').get(String(req.params.login));
  if (!user) return res.status(404).json({ success: false, error: 'Пользователь не найден' });
  const q = req.query;
  const type = String(q.type || 'all');
  const sort = String(q.sort || 'best');
  const time = String(q.time || 'all');
  const limit = Math.min(Math.max(parseInt(q.limit) || 15, 1), 60);
  const page = Math.max(parseInt(q.page) || 0, 0);
  const offset = page * limit;
  const where = ['deleted=0', 'user_id=?'];
  if (type !== 'all') where.push(type === 'albums' ? 'is_album=1' : `type='${type}'`);
  if (sort !== 'new') {
    const t = now();
    const periods = { today: t - 86400, week: t - 7 * 86400, month: t - 30 * 86400, year: t - 365 * 86400 };
    if (periods[time]) where.push(`created >= ${periods[time]}`);
  }
  const orderMap = { new: 'created DESC, id DESC', popular: 'views DESC, created DESC', top_liked: 'likes_count DESC, created DESC', top_commented: 'comments_count DESC, created DESC', best: '(likes_count*5 + comments_count*8 + views*0.3) DESC, created DESC' };
  const rows = DB.prepare(`SELECT * FROM posts WHERE ${where.join(' AND ')} ORDER BY ${orderMap[sort] || orderMap.best} LIMIT ? OFFSET ?`).all(user.id, limit, offset);
  const total = DB.prepare(`SELECT COUNT(*) c FROM posts WHERE ${where.join(' AND ')}`).get(user.id).c;
  res.json({ success: true, files: rows.map(feedFileRow), has_more: offset + rows.length < total, total, next_offset: offset + rows.length });
});

app.get('/api/profile/:login/:tab', (req, res) => {
   const login = String(req.params.login);
   const tab = String(req.params.tab);
   const user = DB.prepare('SELECT * FROM users WHERE login=? COLLATE NOCASE').get(login);
   if (!user) return res.status(404).json({ success: false, error: 'Пользователь не найден' });
   const viewer = getSession(req);
   const isOwner = viewer && viewer.id === user.id;
   const page = Math.max(parseInt(req.query.page) || 0, 0);
   const limit = Math.min(Math.max(parseInt(req.query.limit) || 15, 1), 60);
   const offset = Math.max(page - 1, 0) * limit;
   const type = String(req.query.type || (req.query.hidden ? 'hidden' : 'all')).slice(0, 20);
   const sort = String(req.query.sort || 'new').slice(0, 20);
   const timeFilter = String(req.query.time_filter || 'all').slice(0, 20);
   let where = 'p.deleted=0 AND p.user_id=?';
   if (!isOwner) where += ' AND p.is_private=0';
   if (type === 'image') where += " AND p.type='image'";
   else if (type === 'video') where += " AND p.type='video'";
   else if (type === 'audio') where += " AND p.type='audio'";
   else if (type === 'album') where += ' AND p.is_album=1';
   else if (type === 'hidden') {
     if (!isOwner) return res.status(403).json({ success: false, error: 'Доступ запрещён' });
     where += ' AND p.is_private=1';
   }
   const timeCut = timeFilter === 'today' ? 86400 : timeFilter === 'week' ? 604800 : timeFilter === 'month' ? 2592000 : timeFilter === 'year' ? 31536000 : 0;
   if (timeCut > 0) where += ' AND p.created >= ' + (now() - timeCut);
   const order = sort === 'views' || sort === 'popular' ? 'p.views DESC, p.created DESC'
     : sort === 'likes' || sort === 'top_liked' ? 'p.likes_count DESC, p.created DESC'
     : sort === 'comments' || sort === 'top_commented' ? 'p.comments_count DESC, p.created DESC'
     : sort === 'best' ? '(p.likes_count * 10 + p.views) DESC, p.created DESC'
     : 'p.created DESC';
   let rows, total;
   if (tab === 'files') {
     rows = DB.prepare(`SELECT p.* FROM posts p WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(user.id, limit, offset);
     total = DB.prepare(`SELECT COUNT(*) c FROM posts p WHERE ${where}`).get(user.id).c;
   } else if (tab === 'albums') {
     rows = DB.prepare(`SELECT p.* FROM posts p WHERE ${where} AND p.is_album=1 ORDER BY ${order} LIMIT ? OFFSET ?`).all(user.id, limit, offset);
     total = DB.prepare(`SELECT COUNT(*) c FROM posts p WHERE ${where} AND p.is_album=1`).get(user.id).c;
   } else if (tab === 'liked') {
     rows = DB.prepare(`SELECT p.* FROM posts p JOIN post_votes pv ON pv.post_id=p.id AND pv.vote>0 WHERE p.deleted=0 AND pv.user_id=? ORDER BY pv.created DESC LIMIT ? OFFSET ?`).all(user.id, limit, offset);
     total = DB.prepare('SELECT COUNT(*) c FROM posts p JOIN post_votes pv ON pv.post_id=p.id AND pv.vote>0 WHERE p.deleted=0 AND pv.user_id=?').get(user.id).c;
   } else {
     return res.status(400).json({ success: false, error: 'bad tab' });
   }
   res.json({ success: true, files: rows.map(feedFileRow), has_more: offset + rows.length < total, total });
 });

const EMPTY_NOTIFS = { success: true, notifications: [], unread_count: 0 };
app.get('/api/notifications/list', (req, res) => res.json(EMPTY_NOTIFS));
app.post('/api/notifications/opened', (req, res) => res.json({ success: true }));
app.post('/api/notifications/opened-item', (req, res) => res.json({ success: true }));
app.post('/api/notifications/clear', (req, res) => res.json({ success: true }));
app.get('/api/warnings/unread', (req, res) => res.json({ success: true, warnings: [], unread: 0 }));
app.post('/api/warnings/ack', (req, res) => res.json({ success: true }));
app.get('/settings/notification_prefs', (req, res) => res.json({ success: true, notify_likes: true, notify_comments: true, notify_sound: true }));
app.post('/settings/notification_prefs', (req, res) => res.json({ success: true }));
app.get('/settings/my_badges', (req, res) => res.json({ success: true, badges: [] }));
app.post('/settings/set_active_badge', (req, res) => res.json({ success: true }));
app.get('/settings/telegram_auth', (req, res) => res.json({ success: false }));
app.post('/settings/telegram_unlink', (req, res) => res.json({ success: true }));
app.get('/admin/users/punishments/:login', (req, res) => res.json({ success: true, punishments: [] }));

const avatarUpload = multer({ storage: multer.diskStorage({ destination: (req, f, cb) => cb(null, TMP_DIR) }), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
app.post('/api/profile/upload-avatar', avatarUpload.single('avatar'), (req, res) => {
  const user = getSession(req);
  if (!user) return res.status(401).json({ success: false, error: 'Войдите' });
  if (!req.file) return res.status(400).json({ success: false, error: 'Файл не выбран' });
  const out = path.join(PROFILES_DIR, user.login + '.webp');
  execFile(FFMPEG_BIN, ['-y', '-i', req.file.path, '-vf', "scale='min(256,iw)':-2", '-loop', '0', '-c:v', 'libwebp_anim', '-quality', '85', out], (err) => {
    fs.rmSync(req.file.path, { force: true });
    if (err) return res.status(400).json({ success: false, error: 'Не удалось обработать изображение' });
    DB.prepare('UPDATE users SET avatar=? WHERE id=?').run('/profile/' + user.login + '.webp', user.id);
    res.json({ success: true, avatar: '/profile/' + user.login + '.webp', avatar_url: '/profile/' + user.login + '.webp' });
  });
});
app.post('/api/profile/delete-avatar', (req, res) => {
  const user = getSession(req);
  if (!user) return res.status(401).json({ success: false, error: 'Войдите' });
  DB.prepare('UPDATE users SET avatar=? WHERE id=?').run('', user.id);
  try { fs.rmSync(path.join(PROFILES_DIR, user.login + '.webp'), { force: true }); } catch (e) { }
  res.json({ success: true });
});

app.post('/upload_multi', upload.array('files'), async (req, res) => {
  const user = currentUser(req);
  const b = req.body || {};
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: 'Файлы не выбраны' });
  if (!user.id) return res.status(401).json({ error: 'Войдите, чтобы загружать файлы' });

  const title = String(b.title || '').trim().slice(0, 200);
  const description = String(b.description || '').trim().slice(0, 2000);
  const blur = b.blur === '1' || b.blur === true ? 1 : 0;
  const priv = b.private === '1' || b.private === true ? 1 : 0;

  const items = [];
  try {
    for (const f of files) {
      const ext = extOf(f.originalname);
      const type = typeOf(ext) === 'file' && f.mimetype ? (f.mimetype.startsWith('image/') ? 'image' : f.mimetype.startsWith('video/') ? 'video' : f.mimetype.startsWith('audio/') ? 'audio' : 'file') : typeOf(ext);
      const code = uniqueCode();
      const dir = path.join(UPLOAD_DIR, code);
      fs.mkdirSync(dir, { recursive: true });
      const savedName = safeName(f.originalname);
      const dest = path.join(dir, savedName);
      fs.copyFileSync(f.path, dest);
      fs.rmSync(f.path, { force: true });
      const meta = await ffprobe(dest);
      const info = DB.prepare('INSERT INTO posts (short_code, user_id, type, title, description, saved_filename, original_filename, ext, size, width, height, duration, blur, is_private, created) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(code, user.id, type, title, description, code + '/' + savedName, f.originalname.slice(0, 200), ext, f.size,
          meta ? meta.width : 0, meta ? meta.height : 0, meta ? meta.duration : 0, blur, priv, now());
      items.push({ code, type, id: info.lastInsertRowid });
      makeThumb(type, dest, path.join(THUMB_DIR, code + '_thumb.webp'));
    }
    let anchor = items[0].code;
    if (items.length > 1) {
      const first = items[0];
      const firstRow = DB.prepare('SELECT * FROM posts WHERE id=?').get(first.id);
      DB.prepare('UPDATE posts SET is_album=1, section_code=? WHERE id=?').run(firstRow.short_code, first.id);
      for (const it of items.slice(1)) {
        DB.prepare('UPDATE posts SET section_code=? WHERE id=?').run(firstRow.short_code, it.id);
      }
    } else {
      DB.prepare('UPDATE posts SET section_code=? WHERE id=?').run(anchor, items[0].id);
    }
    const anchorRow = DB.prepare('SELECT * FROM posts WHERE short_code=?').get(anchor);
    applyTags(anchorRow.id, title, description);
    res.json({ success: true, short_url: '/' + anchor });
  } catch (e) {
    for (const it of items) DB.prepare('UPDATE posts SET deleted=1 WHERE id=?').run(it.id);
    res.status(500).json({ error: 'Ошибка загрузки: ' + e.message });
  }
});

app.get(['/', '/feed', '/videos', '/new', '/games', '/login', '/@:login', '/search', '/terms', '/:embed'], (req, res) => {
  const path = req.path;
  if (path.startsWith('/api/') || path.startsWith('/static/') || path.startsWith('/uploads/') || path.startsWith('/profile/')) return next404(req, res);
  const pages = require('./pages')({ DB, publicUser, currentUser, getSession, req, res, app: { feedFileRow } });
  pages.handle(req, res);
});
function next404(req, res) { res.status(404).json({ error: 'Not Found' }); }

module.exports = { app, DB, feedFileRow, publicUser, currentUser, uniqueCode };

const server = app.listen(LISTEN_PORT, LISTEN_HOST, () => {
  console.log(`${SITE_NAME} listening on http://${LISTEN_HOST}:${LISTEN_PORT}`);
});
server.timeout = 15 * 60 * 1000;