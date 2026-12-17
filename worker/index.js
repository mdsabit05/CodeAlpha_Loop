// Loop on Cloudflare Workers: Hono API + D1 (SQLite) database.
// Mirrors the routes of the local Express server (server.js).
import { Hono } from "hono";
import { SCHEMA } from "./schema.js";

const app = new Hono();

// ---------- crypto (Web Crypto, no Node dependencies) ----------
const te = new TextEncoder();
const b64u = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

const PBKDF2_ITER = 100000; // the maximum Workers allow
async function pbkdf2(password, salt, iter) {
  const key = await crypto.subtle.importKey("raw", te.encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" }, key, 256));
}
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${PBKDF2_ITER}$${b64u(salt)}$${b64u(await pbkdf2(password, salt, PBKDF2_ITER))}`;
}
async function checkPassword(password, stored) {
  const [kind, iter, salt, hash] = stored.split("$");
  if (kind !== "pbkdf2") return false;
  const got = await pbkdf2(password, unb64u(salt), +iter);
  const want = unb64u(hash);
  let diff = got.length ^ want.length;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];
  return diff === 0;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", te.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function signJwt(secret, payload) {
  const head = b64u(te.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64u(te.encode(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 7 * 86400 })));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), te.encode(`${head}.${body}`));
  return `${head}.${body}.${b64u(sig)}`;
}
async function verifyJwt(secret, token) {
  try {
    const [h, b, s] = token.split(".");
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), unb64u(s), te.encode(`${h}.${b}`));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(unb64u(b)));
    return payload.exp > Date.now() / 1000 ? payload : null;
  } catch {
    return null;
  }
}

// ---------- database ----------
const BOOL_COLS = ["liked", "following"];
function makeQuery(DB) {
  return async (sql, params = []) => {
    const text = sql.replace(/\$(\d+)/g, "?$1").replace(/::int/g, "").replace(/\bILIKE\b/g, "LIKE");
    const stmt = DB.prepare(text).bind(...params);
    if (/^\s*(SELECT|WITH)\b/i.test(text) || /\bRETURNING\b/i.test(text)) {
      const { results } = await stmt.all();
      const rows = results.map((r) => {
        const o = { ...r };
        for (const c of BOOL_COLS) if (c in o) o[c] = !!o[c];
        return o;
      });
      return { rows, rowCount: rows.length };
    }
    const r = await stmt.run();
    return { rows: [], rowCount: r.meta.changes };
  };
}

let ready = null; // per-isolate: schema applied + JWT secret loaded
let secretCache = null;
function init(env) {
  ready ??= (async () => {
    await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
    if (env.JWT_SECRET) {
      secretCache = env.JWT_SECRET;
    } else {
      // No secret configured: generate one once and keep it in the database.
      const generated = b64u(crypto.getRandomValues(new Uint8Array(32)));
      await env.DB.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('jwt_secret', ?1)").bind(generated).run();
      secretCache = (await env.DB.prepare("SELECT value FROM meta WHERE key='jwt_secret'").first()).value;
    }
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

app.use("*", async (c, next) => {
  await init(c.env);
  c.set("q", makeQuery(c.env.DB));
  await next();
});

// ---------- helpers ----------
const fail = (c, code, message) => c.json({ error: message }, code);
const clean = (s) => (typeof s === "string" ? s.trim() : "");
const hueFor = (s) => [...s].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 360, 7);
const readBody = async (c) => {
  if (+(c.req.header("content-length") || 0) > 3 * 1024 * 1024) return null;
  const b = await c.req.json().catch(() => ({}));
  return b && typeof b === "object" ? b : {};
};

const auth = (required = true) => async (c, next) => {
  const token = (c.req.header("Authorization") || "").replace(/^Bearer /, "");
  const payload = token ? await verifyJwt(secretCache, token) : null;
  if (!payload) {
    if (required) return fail(c, 401, "Please log in to continue.");
    c.set("userId", null);
  } else {
    c.set("userId", payload.id);
  }
  await next();
};

// Photos are stored in D1 (base64) and served from /uploads/<name>.
// The browser already shrinks them, so a 1.4 MB base64 cap is plenty.
const MAX_IMAGE_CHARS = 1_400_000;
async function saveImage(q, dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,/.exec(dataUrl.slice(0, 40));
  if (!m) return null;
  const data = dataUrl.slice(m[0].length);
  if (!data || data.length > MAX_IMAGE_CHARS || !/^[A-Za-z0-9+/=]+$/.test(data)) return null;
  const ext = m[1] === "jpeg" ? "jpg" : m[1];
  const name = b64u(crypto.getRandomValues(new Uint8Array(12)));
  await q("INSERT INTO images (name, mime, data) VALUES ($1,$2,$3)", [name, `image/${m[1]}`, data]);
  return `/uploads/${name}.${ext}`;
}
async function removeImage(q, url) {
  if (url && url.startsWith("/uploads/")) {
    await q("DELETE FROM images WHERE name = $1", [url.slice(9).replace(/\.\w+$/, "")]);
  }
}

app.get("/uploads/:file", async (c) => {
  const name = c.req.param("file").replace(/\.\w+$/, "");
  const { rows } = await c.get("q")("SELECT mime, data FROM images WHERE name = $1", [name]);
  if (!rows[0]) return c.text("Not found", 404);
  const bytes = Uint8Array.from(atob(rows[0].data), (ch) => ch.charCodeAt(0));
  return new Response(bytes, {
    headers: { "Content-Type": rows[0].mime, "Cache-Control": "public, max-age=31536000, immutable" },
  });
});

const USER_COLS = `u.id, u.username, u.display_name, u.bio, u.avatar_hue, u.avatar_url, u.banner_url, u.created_at`;
const POST_SELECT = `
  SELECT p.id, p.content, p.image_url, p.created_at,
         u.id AS user_id, u.username, u.display_name, u.avatar_hue, u.avatar_url,
         (SELECT COUNT(*)::int FROM likes l WHERE l.post_id = p.id)    AS like_count,
         (SELECT COUNT(*)::int FROM comments c WHERE c.post_id = p.id) AS comment_count,
         EXISTS (SELECT 1 FROM likes l WHERE l.post_id = p.id AND l.user_id = $1) AS liked
  FROM posts p JOIN users u ON u.id = p.user_id`;
const ME_COLS = "id, username, display_name, bio, avatar_hue, avatar_url, banner_url";

// ---------- auth ----------
app.post("/api/auth/register", async (c) => {
  const q = c.get("q");
  const b = await readBody(c);
  const username = clean(b.username).toLowerCase();
  const email = clean(b.email).toLowerCase();
  const password = typeof b.password === "string" ? b.password : "";
  const displayName = clean(b.display_name) || username;

  if (!/^[a-z0-9_]{3,20}$/.test(username)) return fail(c, 400, "Username must be 3-20 characters: letters, numbers or underscores.");
  if (!/^\S+@\S+\.\S+$/.test(email)) return fail(c, 400, "Enter a valid email address.");
  if (password.length < 6) return fail(c, 400, "Password must be at least 6 characters.");
  if (displayName.length > 50) return fail(c, 400, "Display name is limited to 50 characters.");

  try {
    const { rows } = await q(
      `INSERT INTO users (username, email, password_hash, display_name, avatar_hue)
       VALUES ($1,$2,$3,$4,$5) RETURNING ${ME_COLS}`,
      [username, email, await hashPassword(password), displayName, hueFor(username)],
    );
    return c.json({ token: await signJwt(secretCache, { id: rows[0].id }), user: rows[0] }, 201);
  } catch (e) {
    if (/UNIQUE/i.test(e.message)) return fail(c, 409, "That username or email is already taken.");
    throw e;
  }
});

app.post("/api/auth/login", async (c) => {
  const b = await readBody(c);
  const id = clean(b.username).toLowerCase();
  const { rows } = await c.get("q")("SELECT * FROM users WHERE username = $1 OR email = $1", [id]);
  const u = rows[0];
  if (!u || !(await checkPassword(typeof b.password === "string" ? b.password : "", u.password_hash))) {
    return fail(c, 401, "Wrong username or password.");
  }
  const { password_hash, email, ...user } = u;
  return c.json({ token: await signJwt(secretCache, { id: u.id }), user: { id: u.id, username: u.username, display_name: u.display_name, bio: u.bio, avatar_hue: u.avatar_hue, avatar_url: u.avatar_url, banner_url: u.banner_url } });
});

app.get("/api/me", auth(), async (c) => {
  const { rows } = await c.get("q")(`SELECT ${ME_COLS} FROM users WHERE id = $1`, [c.get("userId")]);
  if (!rows[0]) return fail(c, 401, "Account no longer exists.");
  return c.json(rows[0]);
});

app.put("/api/me", auth(), async (c) => {
  const q = c.get("q");
  const uid = c.get("userId");
  const b = await readBody(c);
  if (!b) return fail(c, 413, "That upload is too large. Try a smaller photo.");
  const displayName = clean(b.display_name);
  const bio = clean(b.bio);
  if (!displayName || displayName.length > 50) return fail(c, 400, "Display name is required (max 50 characters).");
  if (bio.length > 160) return fail(c, 400, "Bio is limited to 160 characters.");

  const cur = (await q("SELECT avatar_url, banner_url FROM users WHERE id = $1", [uid])).rows[0];
  const next = {};
  for (const [field, col] of [["avatar", "avatar_url"], ["banner", "banner_url"]]) {
    next[col] = cur[col];
    const raw = typeof b[field] === "string" ? b[field] : "";
    if (raw) {
      const saved = await saveImage(q, raw);
      if (!saved) return fail(c, 400, "That image could not be used. Choose a JPG, PNG or WebP under 1 MB.");
      next[col] = saved;
    } else if (b["remove_" + field]) {
      next[col] = null;
    }
  }
  const { rows } = await q(
    `UPDATE users SET display_name = $1, bio = $2, avatar_url = $3, banner_url = $4 WHERE id = $5 RETURNING ${ME_COLS}`,
    [displayName, bio, next.avatar_url, next.banner_url, uid],
  );
  for (const col of ["avatar_url", "banner_url"]) if (cur[col] && cur[col] !== next[col]) await removeImage(q, cur[col]);
  return c.json(rows[0]);
});

// ---------- users & profiles ----------
app.get("/api/users/suggestions", auth(), async (c) => {
  const { rows } = await c.get("q")(
    `SELECT ${USER_COLS},
            (SELECT COUNT(*)::int FROM followers f WHERE f.following_id = u.id) AS follower_count
     FROM users u
     WHERE u.id <> $1
       AND NOT EXISTS (SELECT 1 FROM followers f WHERE f.follower_id = $1 AND f.following_id = u.id)
     ORDER BY follower_count DESC, u.created_at DESC LIMIT 5`,
    [c.get("userId")],
  );
  return c.json(rows);
});

app.get("/api/users/search", auth(), async (c) => {
  const term = clean(c.req.query("q")).replace(/[%_]/g, "");
  if (!term) return c.json([]);
  const { rows } = await c.get("q")(
    `SELECT ${USER_COLS},
            EXISTS (SELECT 1 FROM followers f WHERE f.follower_id = $1 AND f.following_id = u.id) AS following
     FROM users u WHERE u.username LIKE $2 OR u.display_name LIKE $2
     ORDER BY u.username LIMIT 20`,
    [c.get("userId"), `%${term}%`],
  );
  return c.json(rows);
});

app.get("/api/users/:username", auth(), async (c) => {
  const { rows } = await c.get("q")(
    `SELECT ${USER_COLS},
            (SELECT COUNT(*)::int FROM followers f WHERE f.following_id = u.id) AS follower_count,
            (SELECT COUNT(*)::int FROM followers f WHERE f.follower_id  = u.id) AS following_count,
            (SELECT COUNT(*)::int FROM posts p WHERE p.user_id = u.id)          AS post_count,
            EXISTS (SELECT 1 FROM followers f WHERE f.follower_id = $1 AND f.following_id = u.id) AS following
     FROM users u WHERE u.username = $2`,
    [c.get("userId"), c.req.param("username").toLowerCase()],
  );
  if (!rows[0]) return fail(c, 404, "No user with that username.");
  return c.json(rows[0]);
});

app.get("/api/users/:username/posts", auth(), async (c) => {
  const { rows } = await c.get("q")(
    `${POST_SELECT} WHERE u.username = $2 ORDER BY p.created_at DESC LIMIT 50`,
    [c.get("userId"), c.req.param("username").toLowerCase()],
  );
  return c.json(rows);
});

for (const kind of ["followers", "following"]) {
  app.get(`/api/users/:username/${kind}`, auth(), async (c) => {
    const [self, other] = kind === "followers" ? ["following_id", "follower_id"] : ["follower_id", "following_id"];
    const { rows } = await c.get("q")(
      `SELECT ${USER_COLS},
              EXISTS (SELECT 1 FROM followers x WHERE x.follower_id = $1 AND x.following_id = u.id) AS following
       FROM followers f
       JOIN users target ON target.id = f.${self}
       JOIN users u ON u.id = f.${other}
       WHERE target.username = $2 ORDER BY f.created_at DESC LIMIT 100`,
      [c.get("userId"), c.req.param("username").toLowerCase()],
    );
    return c.json(rows);
  });
}

// ---------- follow ----------
app.post("/api/users/:username/follow", auth(), async (c) => {
  const q = c.get("q");
  const uid = c.get("userId");
  const t = await q("SELECT id FROM users WHERE username = $1", [c.req.param("username").toLowerCase()]);
  if (!t.rows[0]) return fail(c, 404, "No user with that username.");
  if (t.rows[0].id === uid) return fail(c, 400, "You cannot follow yourself.");
  const del = await q("DELETE FROM followers WHERE follower_id=$1 AND following_id=$2", [uid, t.rows[0].id]);
  let following = false;
  if (!del.rowCount) {
    await q("INSERT INTO followers (follower_id, following_id) VALUES ($1,$2)", [uid, t.rows[0].id]);
    following = true;
  }
  const n = await q("SELECT COUNT(*)::int AS n FROM followers WHERE following_id=$1", [t.rows[0].id]);
  return c.json({ following, follower_count: n.rows[0].n });
});

// ---------- posts ----------
app.get("/api/posts", auth(), async (c) => {
  const where = c.req.query("feed") === "following"
    ? `WHERE p.user_id = $1 OR p.user_id IN (SELECT following_id FROM followers WHERE follower_id = $1)`
    : "";
  const { rows } = await c.get("q")(`${POST_SELECT} ${where} ORDER BY p.created_at DESC LIMIT 50`, [c.get("userId")]);
  return c.json(rows);
});

app.post("/api/posts", auth(), async (c) => {
  const q = c.get("q");
  const uid = c.get("userId");
  const b = await readBody(c);
  if (!b) return fail(c, 413, "That upload is too large. Try a smaller photo.");
  const content = clean(b.content);
  const rawImage = typeof b.image === "string" ? b.image : "";
  if (!content && !rawImage) return fail(c, 400, "Write something or add a photo before posting.");
  if (content.length > 280) return fail(c, 400, "Posts are limited to 280 characters.");
  let imageUrl = null;
  if (rawImage) {
    imageUrl = await saveImage(q, rawImage);
    if (!imageUrl) return fail(c, 400, "That photo could not be used. Choose a JPG, PNG or WebP under 1 MB.");
  }
  const ins = await q("INSERT INTO posts (user_id, content, image_url) VALUES ($1,$2,$3) RETURNING id", [uid, content, imageUrl]);
  const { rows } = await q(`${POST_SELECT} WHERE p.id = $2`, [uid, ins.rows[0].id]);
  return c.json(rows[0], 201);
});

app.get("/api/posts/:id", auth(), async (c) => {
  const { rows } = await c.get("q")(`${POST_SELECT} WHERE p.id = $2`, [c.get("userId"), +c.req.param("id") || 0]);
  if (!rows[0]) return fail(c, 404, "That post was deleted or never existed.");
  return c.json(rows[0]);
});

app.delete("/api/posts/:id", auth(), async (c) => {
  const q = c.get("q");
  const id = +c.req.param("id") || 0;
  const old = await q("SELECT image_url FROM posts WHERE id=$1 AND user_id=$2", [id, c.get("userId")]);
  const r = await q("DELETE FROM posts WHERE id=$1 AND user_id=$2", [id, c.get("userId")]);
  if (!r.rowCount) return fail(c, 404, "Post not found, or it is not yours to delete.");
  await removeImage(q, old.rows[0] && old.rows[0].image_url);
  return c.json({ ok: true });
});

// ---------- likes ----------
app.post("/api/posts/:id/like", auth(), async (c) => {
  const q = c.get("q");
  const id = +c.req.param("id") || 0;
  if (!(await q("SELECT 1 FROM posts WHERE id=$1", [id])).rowCount) return fail(c, 404, "Post not found.");
  const del = await q("DELETE FROM likes WHERE user_id=$1 AND post_id=$2", [c.get("userId"), id]);
  let liked = false;
  if (!del.rowCount) {
    await q("INSERT INTO likes (user_id, post_id) VALUES ($1,$2)", [c.get("userId"), id]);
    liked = true;
  }
  const n = await q("SELECT COUNT(*)::int AS n FROM likes WHERE post_id=$1", [id]);
  return c.json({ liked, like_count: n.rows[0].n });
});

// ---------- comments ----------
const COMMENT_SELECT = `SELECT c.id, c.content, c.created_at, c.user_id, u.username, u.display_name, u.avatar_hue, u.avatar_url
  FROM comments c JOIN users u ON u.id = c.user_id`;

app.get("/api/posts/:id/comments", auth(), async (c) => {
  const { rows } = await c.get("q")(`${COMMENT_SELECT} WHERE c.post_id = $1 ORDER BY c.created_at ASC`, [+c.req.param("id") || 0]);
  return c.json(rows);
});

app.post("/api/posts/:id/comments", auth(), async (c) => {
  const q = c.get("q");
  const b = await readBody(c);
  const content = clean(b && b.content);
  if (!content) return fail(c, 400, "Write a comment first.");
  if (content.length > 280) return fail(c, 400, "Comments are limited to 280 characters.");
  const id = +c.req.param("id") || 0;
  if (!(await q("SELECT 1 FROM posts WHERE id=$1", [id])).rowCount) return fail(c, 404, "Post not found.");
  const ins = await q("INSERT INTO comments (post_id, user_id, content) VALUES ($1,$2,$3) RETURNING id", [id, c.get("userId"), content]);
  const { rows } = await q(`${COMMENT_SELECT} WHERE c.id = $1`, [ins.rows[0].id]);
  return c.json(rows[0], 201);
});

app.delete("/api/comments/:id", auth(), async (c) => {
  const r = await c.get("q")("DELETE FROM comments WHERE id=$1 AND user_id=$2", [+c.req.param("id") || 0, c.get("userId")]);
  if (!r.rowCount) return fail(c, 404, "Comment not found, or it is not yours to delete.");
  return c.json({ ok: true });
});

// ---------- fallbacks ----------
app.all("/api/*", (c) => fail(c, 404, "Unknown endpoint."));
app.onError((err, c) => {
  console.error(err);
  return fail(c, 500, "Something went wrong on our side. Try again.");
});

export default app;
