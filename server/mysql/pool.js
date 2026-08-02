/**
 * MySQL connection (FreeSQLDatabase / production).
 * Falls back to null when MYSQL_HOST is unset so SQLite modules keep working.
 */
import mysql from 'mysql2/promise';

let pool = null;

export function mysqlConfigured() {
  return Boolean(process.env.MYSQL_HOST && process.env.MYSQL_USER && process.env.MYSQL_PASSWORD && process.env.MYSQL_DATABASE);
}

export function getMysqlPool() {
  if (!mysqlConfigured()) return null;
  if (!pool) {
    pool = mysql.createPool({
      host: process.env.MYSQL_HOST,
      port: Number(process.env.MYSQL_PORT || 3306),
      user: process.env.MYSQL_USER,
      password: process.env.MYSQL_PASSWORD,
      database: process.env.MYSQL_DATABASE,
      waitForConnections: true,
      connectionLimit: 5,
      enableKeepAlive: true,
      ssl: process.env.MYSQL_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
    });
  }
  return pool;
}

export async function mysqlPing() {
  const p = getMysqlPool();
  if (!p) return { ok: false, reason: 'not_configured' };
  const conn = await p.getConnection();
  try {
    await conn.ping();
    const [rows] = await conn.query('SELECT DATABASE() AS db, NOW() AS now');
    return { ok: true, database: rows[0]?.db, server_time: rows[0]?.now };
  } finally {
    conn.release();
  }
}

/** Run a query; returns { rows, fields } or throws. */
export async function mysqlQuery(sql, params = []) {
  const p = getMysqlPool();
  if (!p) throw new Error('MySQL is not configured.');
  const [rows, fields] = await p.execute(sql, params);
  return { rows, fields };
}
