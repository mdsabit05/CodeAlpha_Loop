require("dotenv").config();
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "dev-only-secret";
const pool = require("./db"); // local SQLite (see db.js)

const app = express();
const UPLOAD_DIR = path.join(
  process.env.DATA_DIR || path.join(__dirname, "data"),
  "uploads",
);
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
// photo posts and profile pictures carry a base64 image
const bigJson = express.json({ limit: "8mb" });
app.post("/api/posts", bigJson);
app.put("/api/me", bigJson);
app.use(express.json({ limit: "10kb" }));
app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "7d" }));
app.use(express.static(path.join(__dirname, "public")));

// ---------- helpers ----------
const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);
const fail = (res, code, message) => res.status(code).json({ error: message });
const clean = (s) => (typeof s === "string" ? s.trim() : "");
const hueFor = (s) =>
  [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
const sign = (u) => jwt.sign({ id: u.id }, JWT_SECRET, { expiresIn: "7d" });

function auth(required = true) {
  return (req, res, next) => {
    const token = (req.headers.authorization || "").replace(/^Bearer /, "");
    try {
      req.userId = jwt.verify(token, JWT_SECRET).id;
    } catch {
      if (required) return fail(res, 401, "Please log in to continue.");
      req.userId = null;
    }
    next();
  };
}

// Accepts a data URL (jpeg/png/webp, max 5 MB), stores it on disk, returns its public path.
function saveImage(dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,/.exec(dataUrl.slice(0, 40));
  if (!m) return null;
  const buf = Buffer.from(dataUrl.slice(m[0].length), "base64");
  if (!buf.length || buf.length > 5 * 1024 * 1024) return null;
  const name =
    crypto.randomBytes(12).toString("hex") +
    "." +
    (m[1] === "jpeg" ? "jpg" : m[1]);
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return "/uploads/" + name;
}
function removeImage(url) {
  if (url && url.startsWith("/uploads/"))
    fs.unlink(path.join(UPLOAD_DIR, path.basename(url)), () => {});
}

const USER_COLS = `u.id, u.username, u.display_name, u.bio, u.avatar_hue, u.avatar_url, u.banner_url, u.created_at`;

// Reused post projection: counts + whether the current user ($1) liked it.
const POST_SELECT = `
  SELECT p.id, p.content, p.image_url, p.created_at,
         u.id AS user_id, u.username, u.display_name, u.avatar_hue, u.avatar_url,
         (SELECT COUNT(*)::int FROM likes l WHERE l.post_id = p.id)    AS like_count,
         (SELECT COUNT(*)::int FROM comments c WHERE c.post_id = p.id) AS comment_count,
         EXISTS (SELECT 1 FROM likes l WHERE l.post_id = p.id AND l.user_id = $1) AS liked
  FROM posts p JOIN users u ON u.id = p.user_id`;

// ---------- auth ----------
app.post(
  "/api/auth/register",
  wrap(async (req, res) => {
    const username = clean(req.body.username).toLowerCase();
    const email = clean(req.body.email).toLowerCase();
    const password = req.body.password || "";
    const displayName = clean(req.body.display_name) || username;

    if (!/^[a-z0-9_]{3,20}$/.test(username))
      return fail(
        res,
        400,
        "Username must be 3-20 characters: letters, numbers or underscores.",
      );
    if (!/^\S+@\S+\.\S+$/.test(email))
      return fail(res, 400, "Enter a valid email address.");
    if (password.length < 6)
      return fail(res, 400, "Password must be at least 6 characters.");
    if (displayName.length > 50)
      return fail(res, 400, "Display name is limited to 50 characters.");

    const hash = await bcrypt.hash(password, 10);
    try {
      const { rows } = await pool.query(
        `INSERT INTO users (username, email, password_hash, display_name, avatar_hue)
       VALUES ($1,$2,$3,$4,$5) RETURNING id, username, display_name, bio, avatar_hue`,
        [username, email, hash, displayName, hueFor(username)],
      );
      res.status(201).json({ token: sign(rows[0]), user: rows[0] });
    } catch (e) {
      if (/UNIQUE/i.test(e.message))
        return fail(res, 409, "That username or email is already taken.");
      throw e;
    }
  }),
);

app.post(
  "/api/auth/login",
  wrap(async (req, res) => {
    const id = clean(req.body.username).toLowerCase();
    const { rows } = await pool.query(
      "SELECT * FROM users WHERE username = $1 OR email = $1",
      [id],
    );
    const u = rows[0];
    if (
      !u ||
      !(await bcrypt.compare(req.body.password || "", u.password_hash))
    ) {
      return fail(res, 401, "Wrong username or password.");
    }
    res.json({
      token: sign(u),
      user: {
        id: u.id,
        username: u.username,
        display_name: u.display_name,
        bio: u.bio,
        avatar_hue: u.avatar_hue,
        avatar_url: u.avatar_url,
        banner_url: u.banner_url,
      },
    });
  }),
);

app.get(
  "/api/me",
  auth(),
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, username, display_name, bio, avatar_hue, avatar_url, banner_url FROM users WHERE id = $1`,
      [req.userId],
    );
    if (!rows[0]) return fail(res, 401, "Account no longer exists.");
    res.json(rows[0]);
  }),
);

// ---------- users & profiles ----------
app.get(
  "/api/users/suggestions",
  auth(),
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT ${USER_COLS},
            (SELECT COUNT(*)::int FROM followers f WHERE f.following_id = u.id) AS follower_count
     FROM users u
     WHERE u.id <> $1
       AND NOT EXISTS (SELECT 1 FROM followers f WHERE f.follower_id = $1 AND f.following_id = u.id)
     ORDER BY follower_count DESC, u.created_at DESC LIMIT 5`,
      [req.userId],
    );
    res.json(rows);
  }),
);

app.get(
  "/api/users/search",
  auth(),
  wrap(async (req, res) => {
    const q = clean(req.query.q).replace(/[%_]/g, "");
    if (!q) return res.json([]);
    const { rows } = await pool.query(
      `SELECT ${USER_COLS},
            EXISTS (SELECT 1 FROM followers f WHERE f.follower_id = $1 AND f.following_id = u.id) AS following
     FROM users u WHERE u.username ILIKE $2 OR u.display_name ILIKE $2
     ORDER BY u.username LIMIT 20`,
      [req.userId, `%${q}%`],
    );
    res.json(rows);
  }),
);

app.get(
  "/api/users/:username",
  auth(),
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT ${USER_COLS},
            (SELECT COUNT(*)::int FROM followers f WHERE f.following_id = u.id) AS follower_count,
            (SELECT COUNT(*)::int FROM followers f WHERE f.follower_id  = u.id) AS following_count,
            (SELECT COUNT(*)::int FROM posts p WHERE p.user_id = u.id)          AS post_count,
            EXISTS (SELECT 1 FROM followers f WHERE f.follower_id = $1 AND f.following_id = u.id) AS following
     FROM users u WHERE u.username = $2`,
      [req.userId, req.params.username.toLowerCase()],
    );
    if (!rows[0]) return fail(res, 404, "No user with that username.");
    res.json(rows[0]);
  }),
);

app.get(
  "/api/users/:username/posts",
  auth(),
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `${POST_SELECT} WHERE u.username = $2 ORDER BY p.created_at DESC LIMIT 50`,
      [req.userId, req.params.username.toLowerCase()],
    );
    res.json(rows);
  }),
);

// followers / following lists
for (const kind of ["followers", "following"]) {
  app.get(
    `/api/users/:username/${kind}`,
    auth(),
    wrap(async (req, res) => {
      const [self, other] =
        kind === "followers"
          ? ["following_id", "follower_id"]
          : ["follower_id", "following_id"];
      const { rows } = await pool.query(
        `SELECT ${USER_COLS},
              EXISTS (SELECT 1 FROM followers x WHERE x.follower_id = $1 AND x.following_id = u.id) AS following
       FROM followers f
       JOIN users target ON target.id = f.${self}
       JOIN users u ON u.id = f.${other}
       WHERE target.username = $2 ORDER BY f.created_at DESC LIMIT 100`,
        [req.userId, req.params.username.toLowerCase()],
      );
      res.json(rows);
    }),
  );
}

app.put(
  "/api/me",
  auth(),
  wrap(async (req, res) => {
    const displayName = clean(req.body.display_name);
    const bio = clean(req.body.bio);
    if (!displayName || displayName.length > 50)
      return fail(res, 400, "Display name is required (max 50 characters).");
    if (bio.length > 160)
      return fail(res, 400, "Bio is limited to 160 characters.");
    const cur = (
      await pool.query("SELECT avatar_url, banner_url FROM users WHERE id = $1", [req.userId])
    ).rows[0];
    // For each image: a new data URL replaces it, remove_* clears it, otherwise keep it.
    const next = {};
    for (const [field, col] of [["avatar", "avatar_url"], ["banner", "banner_url"]]) {
      next[col] = cur[col];
      const raw = typeof req.body[field] === "string" ? req.body[field] : "";
      if (raw) {
        const saved = saveImage(raw);
        if (!saved) return fail(res, 400, "That image could not be used. Choose a JPG, PNG or WebP under 5 MB.");
        next[col] = saved;
      } else if (req.body["remove_" + field]) {
        next[col] = null;
      }
    }
    const { rows } = await pool.query(
      `UPDATE users SET display_name = $1, bio = $2, avatar_url = $3, banner_url = $4 WHERE id = $5
     RETURNING id, username, display_name, bio, avatar_hue, avatar_url, banner_url`,
      [displayName, bio, next.avatar_url, next.banner_url, req.userId],
    );
    for (const col of ["avatar_url", "banner_url"]) if (cur[col] && cur[col] !== next[col]) removeImage(cur[col]);
    res.json(rows[0]);
  }),
);

// ---------- follow ----------
app.post(
  "/api/users/:username/follow",
  auth(),
  wrap(async (req, res) => {
    const t = await pool.query("SELECT id FROM users WHERE username = $1", [
      req.params.username.toLowerCase(),
    ]);
    if (!t.rows[0]) return fail(res, 404, "No user with that username.");
    if (t.rows[0].id === req.userId)
      return fail(res, 400, "You cannot follow yourself.");
    const del = await pool.query(
      "DELETE FROM followers WHERE follower_id=$1 AND following_id=$2",
      [req.userId, t.rows[0].id],
    );
    let following = false;
    if (!del.rowCount) {
      await pool.query(
        "INSERT INTO followers (follower_id, following_id) VALUES ($1,$2)",
        [req.userId, t.rows[0].id],
      );
      following = true;
    }
    const c = await pool.query(
      "SELECT COUNT(*)::int AS n FROM followers WHERE following_id=$1",
      [t.rows[0].id],
    );
    res.json({ following, follower_count: c.rows[0].n });
  }),
);

// ---------- posts ----------
app.get(
  "/api/posts",
  auth(),
  wrap(async (req, res) => {
    const followingOnly = req.query.feed === "following";
    const where = followingOnly
      ? `WHERE p.user_id = $1 OR p.user_id IN (SELECT following_id FROM followers WHERE follower_id = $1)`
      : "";
    const { rows } = await pool.query(
      `${POST_SELECT} ${where} ORDER BY p.created_at DESC LIMIT 50`,
      [req.userId],
    );
    res.json(rows);
  }),
);

app.post(
  "/api/posts",
  auth(),
  wrap(async (req, res) => {
    const content = clean(req.body.content);
    const rawImage = typeof req.body.image === "string" ? req.body.image : "";
    if (!content && !rawImage)
      return fail(res, 400, "Write something or add a photo before posting.");
    if (content.length > 280)
      return fail(res, 400, "Posts are limited to 280 characters.");
    let imageUrl = null;
    if (rawImage) {
      imageUrl = saveImage(rawImage);
      if (!imageUrl)
        return fail(
          res,
          400,
          "That photo could not be used. Choose a JPG, PNG or WebP under 5 MB.",
        );
    }
    const ins = await pool.query(
      "INSERT INTO posts (user_id, content, image_url) VALUES ($1,$2,$3) RETURNING id",
      [req.userId, content, imageUrl],
    );
    const { rows } = await pool.query(`${POST_SELECT} WHERE p.id = $2`, [
      req.userId,
      ins.rows[0].id,
    ]);
    res.status(201).json(rows[0]);
  }),
);

app.get(
  "/api/posts/:id",
  auth(),
  wrap(async (req, res) => {
    const { rows } = await pool.query(`${POST_SELECT} WHERE p.id = $2`, [
      req.userId,
      +req.params.id || 0,
    ]);
    if (!rows[0])
      return fail(res, 404, "That post was deleted or never existed.");
    res.json(rows[0]);
  }),
);

app.delete(
  "/api/posts/:id",
  auth(),
  wrap(async (req, res) => {
    const old = await pool.query(
      "SELECT image_url FROM posts WHERE id=$1 AND user_id=$2",
      [+req.params.id || 0, req.userId],
    );
    const r = await pool.query("DELETE FROM posts WHERE id=$1 AND user_id=$2", [
      +req.params.id || 0,
      req.userId,
    ]);
    if (r.rowCount) removeImage(old.rows[0] && old.rows[0].image_url);
    if (!r.rowCount)
      return fail(res, 404, "Post not found, or it is not yours to delete.");
    res.json({ ok: true });
  }),
);

// ---------- likes ----------
app.post(
  "/api/posts/:id/like",
  auth(),
  wrap(async (req, res) => {
    const id = +req.params.id || 0;
    const exists = await pool.query("SELECT 1 FROM posts WHERE id=$1", [id]);
    if (!exists.rowCount) return fail(res, 404, "Post not found.");
    const del = await pool.query(
      "DELETE FROM likes WHERE user_id=$1 AND post_id=$2",
      [req.userId, id],
    );
    let liked = false;
    if (!del.rowCount) {
      await pool.query("INSERT INTO likes (user_id, post_id) VALUES ($1,$2)", [
        req.userId,
        id,
      ]);
      liked = true;
    }
    const c = await pool.query(
      "SELECT COUNT(*)::int AS n FROM likes WHERE post_id=$1",
      [id],
    );
    res.json({ liked, like_count: c.rows[0].n });
  }),
);

// ---------- comments ----------
app.get(
  "/api/posts/:id/comments",
  auth(),
  wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT c.id, c.content, c.created_at, c.user_id, u.username, u.display_name, u.avatar_hue, u.avatar_url
     FROM comments c JOIN users u ON u.id = c.user_id
     WHERE c.post_id = $1 ORDER BY c.created_at ASC`,
      [+req.params.id || 0],
    );
    res.json(rows);
  }),
);

app.post(
  "/api/posts/:id/comments",
  auth(),
  wrap(async (req, res) => {
    const content = clean(req.body.content);
    if (!content) return fail(res, 400, "Write a comment first.");
    if (content.length > 280)
      return fail(res, 400, "Comments are limited to 280 characters.");
    const exists = await pool.query("SELECT 1 FROM posts WHERE id=$1", [
      +req.params.id || 0,
    ]);
    if (!exists.rowCount) return fail(res, 404, "Post not found.");
    const ins = await pool.query(
      "INSERT INTO comments (post_id, user_id, content) VALUES ($1,$2,$3) RETURNING id",
      [+req.params.id, req.userId, content],
    );
    const { rows } = await pool.query(
      `SELECT c.id, c.content, c.created_at, c.user_id, u.username, u.display_name, u.avatar_hue, u.avatar_url
     FROM comments c JOIN users u ON u.id = c.user_id WHERE c.id = $1`,
      [ins.rows[0].id],
    );
    res.status(201).json(rows[0]);
  }),
);

app.delete(
  "/api/comments/:id",
  auth(),
  wrap(async (req, res) => {
    const r = await pool.query(
      "DELETE FROM comments WHERE id=$1 AND user_id=$2",
      [+req.params.id || 0, req.userId],
    );
    if (!r.rowCount)
      return fail(res, 404, "Comment not found, or it is not yours to delete.");
    res.json({ ok: true });
  }),
);

// ---------- errors ----------
app.use("/api", (req, res) => fail(res, 404, "Unknown endpoint."));
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return fail(res, 413, 'That upload is too large. Try a smaller photo.');
  console.error(err);
  fail(res, 500, "Something went wrong on our side. Try again.");
});

app.listen(PORT, () => console.log(`Loop running at http://localhost:${PORT}`));
