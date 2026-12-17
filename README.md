# Loop – mini social media app

Node.js + Express API, PostgreSQL database, plain HTML/CSS/JavaScript frontend.

Features: accounts (register/login with JWT), user profiles (bio, edit, followers/following lists), posts, comments, likes, follow/unfollow, a Following feed, and people search.

## Run it

Requires Node 22.5+ (uses the built-in SQLite). No database server needed.

```
npm install
npm start
```

Open http://localhost:3000. The database file is created automatically at `data/loop.db`. Delete it to reset all data. Optionally set `JWT_SECRET` in `.env` (see `.env.example`).

## Database

`db/schema.sqlite.sql` defines `users`, `posts`, `comments`, `likes` and `followers`; `db.js` opens the file and applies it on startup. The PostgreSQL version (`db/schema.sql`, `scripts/setup-db.js`) is kept for later but is not used right now.

## API (all JSON, `Authorization: Bearer <token>`)

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /api/auth/register, /api/auth/login | Create account / log in |
| GET / PUT | /api/me | Current user / update display name and bio |
| GET | /api/users/search?q=, /api/users/suggestions | Find people |
| GET | /api/users/:username (+ /posts, /followers, /following) | Profile data |
| POST | /api/users/:username/follow | Toggle follow |
| GET / POST | /api/posts (`?feed=following`) | Feed / create post |
| GET / DELETE | /api/posts/:id | Single post / delete own post |
| POST | /api/posts/:id/like | Toggle like |
| GET / POST | /api/posts/:id/comments | List / add comments |
| DELETE | /api/comments/:id | Delete own comment |

## Deploy to Cloudflare (Workers + D1)

The `worker/` folder is the Cloudflare version of the API (Hono + D1). `public/` is served as static assets. The local Express app (`server.js`) is unchanged.

```
npx wrangler login        # opens the browser once
npm run cf:deploy         # creates the D1 database on first deploy, then publishes
```

Test it locally first with `npm run cf:dev` (http://localhost:8787, uses a local D1 copy). Tables and the JWT secret are created automatically on the first request. To use your own secret: `npx wrangler secret put JWT_SECRET`. Photos are stored in D1 (max about 1 MB each after the browser shrinks them).
