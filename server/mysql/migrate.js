/**
 * Apply MySQL schema to FreeSQLDatabase (no CREATE DATABASE — DB already exists).
 * Usage: node server/mysql/migrate.js
 */
import dotenv from 'dotenv';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import mysql from 'mysql2/promise';

dotenv.config();

const __dirname = dirname(fileURLToPath(import.meta.url));

async function main() {
  const host = process.env.MYSQL_HOST;
  const user = process.env.MYSQL_USER;
  const password = process.env.MYSQL_PASSWORD;
  const database = process.env.MYSQL_DATABASE;
  const port = Number(process.env.MYSQL_PORT || 3306);

  if (!host || !user || !password || !database) {
    console.error('Missing MYSQL_* env vars');
    process.exit(1);
  }

  console.log(`Connecting to ${host}:${port}/${database} as ${user}…`);
  const conn = await mysql.createConnection({ host, port, user, password, database, multipleStatements: true });

  const [ping] = await conn.query('SELECT DATABASE() AS db, VERSION() AS version');
  console.log('Connected:', ping[0]);

  let sql = readFileSync(join(__dirname, 'schema-mysql55.sql'), 'utf8');
  // FreeSQLDatabase: database already exists — strip CREATE DATABASE / USE if present
  sql = sql
    .replace(/CREATE DATABASE[\s\S]*?;/gi, '')
    .replace(/USE\s+\w+\s*;/gi, '');

  // Split on semicolons carefully enough for our schema
  const statements = sql
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('--'));

  let ok = 0;
  let skipped = 0;
  for (const stmt of statements) {
    try {
      await conn.query(stmt);
      ok += 1;
      const head = stmt.slice(0, 60).replace(/\s+/g, ' ');
      console.log('  OK:', head + (stmt.length > 60 ? '…' : ''));
    } catch (err) {
      // Ignore duplicate / already exists
      if (err.errno === 1050 || err.code === 'ER_TABLE_EXISTS_ERROR') {
        skipped += 1;
        console.log('  skip (exists):', stmt.slice(0, 40).replace(/\s+/g, ' '));
      } else if (err.errno === 1062) {
        skipped += 1;
        console.log('  skip (dup):', stmt.slice(0, 40).replace(/\s+/g, ' '));
      } else {
        console.error('  FAIL:', err.message);
        console.error('  SQL:', stmt.slice(0, 120));
      }
    }
  }

  const [tables] = await conn.query('SHOW TABLES');
  console.log(`\nDone. Applied ${ok}, skipped ${skipped}. Tables: ${tables.length}`);
  tables.forEach((t) => console.log(' -', Object.values(t)[0]));
  await conn.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
