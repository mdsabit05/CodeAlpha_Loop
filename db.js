// Local SQLite database (Node's built-in node:sqlite). Data lives in data/loop.db.
// Exposes query(sql, params) -> { rows, rowCount } with $1-style placeholders.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const dir = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(dir, { recursive: true });

const db = new DatabaseSync(path.join(dir, 'loop.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
db.exec(fs.readFileSync(path.join(__dirname, 'db', 'schema.sqlite.sql'), 'utf8'));

// migrate databases created before photo posts existed
if (!db.prepare('PRAGMA table_info(posts)').all().some((c) => c.name === 'image_url')) {
  db.exec('ALTER TABLE posts ADD COLUMN image_url TEXT');
}

const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
for (const col of ['avatar_url', 'banner_url']) {
  if (!userCols.includes(col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} TEXT`);
}

const BOOL_COLS = ['liked', 'following'];

async function query(sql, params = []) {
  const text = sql.replace(/\$(\d+)/g, '?$1').replace(/::int/g, '').replace(/\bILIKE\b/g, 'LIKE');
  const stmt = db.prepare(text);
  if (/^\s*(SELECT|WITH)\b/i.test(text) || /\bRETURNING\b/i.test(text)) {
    const rows = stmt.all(...params).map((r) => {
      const o = { ...r };
      for (const c of BOOL_COLS) if (c in o) o[c] = !!o[c];
      return o;
    });
    return { rows, rowCount: rows.length };
  }
  const info = stmt.run(...params);
  return { rows: [], rowCount: Number(info.changes) };
}

module.exports = { query };
