// Creates the database (if missing) and applies db/schema.sql.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const dbName = process.env.PGDATABASE || 'loop_social';

async function main() {
  const admin = new Client({ database: 'postgres' });
  await admin.connect();
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (!exists.rowCount) {
    await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, '')}"`);
    console.log(`Created database "${dbName}"`);
  } else {
    console.log(`Database "${dbName}" already exists`);
  }
  await admin.end();

  const client = new Client({ database: dbName });
  await client.connect();
  await client.query(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  console.log('Schema applied: users, posts, comments, likes, followers');
  await client.end();
}

main().catch((err) => {
  console.error('Setup failed:', err.message);
  process.exit(1);
});
