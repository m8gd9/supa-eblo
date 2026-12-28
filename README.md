# supa-eblo

a small media board: posts with images, video, audio and albums, comments,
likes, profiles, reports and an admin moderation panel.

## stack

- node.js 20+, express 5
- sqlite (`better-sqlite3`), wal
- multer for file uploads
- `ffmpeg`/`ffprobe` for media previews and metadata
- `zip` for album downloads

## running

```bash
npm ci
cp .env.example .env    # fill in the values
npm start
```

the server listens on `HOST:PORT` (default `127.0.0.1:3007`). the `DATA_DIR` directory
is created automatically and contains `data.sqlite`, `uploads/`, `profiles/` and `tmp/`.
static assets and templates live in `public/`, `pages.js` and `server.js`.

all environment variables are listed in `.env.example`:

- `ORIGIN` — public origin of the site (canonical links, redirects).
- `DATA_DIR` — data directory (do not commit).
- `ADMIN_PASSWORD` or `ADMIN_PASSWORD_HASH` — administrator password;
  `ADMIN_SESSION_TOKEN` can be set separately if desired, otherwise it is derived from the password.
- `MOD_BADGE_ICON`, `FFMPEG_BIN`, `FFPROBE_BIN`, `ZIP_BIN` — additional settings.

## admin panel

`/admin` — administrator password login, user/role/ban management, reports and video requests.
regular moderators sign in with their own accounts. if no password is set, the admin panel responds with `503`.

## security

`.env`, `data/`, uploaded files, the database and profiles are not included in the repository.
public external endpoints (7tv, youtube, noembed) are used only for emoji and video metadata;
you can replace them in the sources if desired.
