import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateTenYearHistory } from './seedHistory.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, '..', 'data', 'xangdubao.db');

export const db = new DatabaseSync(DB_PATH);

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password, salt, expectedHash) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(expectedHash, 'hex'));
}

export function initDatabase() {
  db.exec(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      plan TEXT NOT NULL DEFAULT 'free',
      plan_expires_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS fuel_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cycle_date TEXT UNIQUE NOT NULL,
      ron95_r1 INTEGER NOT NULL,
      ron95_r2 INTEGER NOT NULL,
      e5ron92_r1 INTEGER NOT NULL,
      e5ron92_r2 INTEGER NOT NULL,
      diesel_r1 INTEGER NOT NULL,
      diesel_r2 INTEGER NOT NULL,
      brent_usd REAL NOT NULL,
      usd_vnd INTEGER NOT NULL,
      bog_fund INTEGER NOT NULL DEFAULT 0,
      predicted_ron95_delta INTEGER NOT NULL DEFAULT 0,
      actual_ron95_delta INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS market_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fetched_at TEXT NOT NULL,
      source TEXT NOT NULL,
      brent_usd REAL NOT NULL,
      brent_change_pct REAL NOT NULL,
      wti_usd REAL NOT NULL,
      rbob_usd REAL NOT NULL,
      mops_ron95_usd REAL NOT NULL,
      usd_vnd INTEGER NOT NULL,
      usd_vnd_change_pct REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS station_cache (
      cache_key TEXT PRIMARY KEY,
      fetched_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS alert_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      channel TEXT NOT NULL,
      contact TEXT NOT NULL,
      threshold TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payment_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      plan_cycle TEXT NOT NULL,
      amount_vnd INTEGER NOT NULL,
      transfer_code TEXT UNIQUE NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      paid_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // Seed 10-year historical fuel prices if empty
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM fuel_history').get();
  if (countRow.cnt === 0) {
    const rows = generateTenYearHistory();
    const insert = db.prepare(`
      INSERT OR IGNORE INTO fuel_history
      (cycle_date, ron95_r1, ron95_r2, e5ron92_r1, e5ron92_r2, diesel_r1, diesel_r2,
       brent_usd, usd_vnd, bog_fund, predicted_ron95_delta, actual_ron95_delta)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    db.exec('BEGIN');
    try {
      for (const r of rows) {
        insert.run(
          r.cycle_date, r.ron95_r1, r.ron95_r2, r.e5ron92_r1, r.e5ron92_r2,
          r.diesel_r1, r.diesel_r2, r.brent_usd, r.usd_vnd, r.bog_fund,
          r.predicted_ron95_delta, r.actual_ron95_delta
        );
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    console.log(`[DB] Seeded ${rows.length} historical Vietnam fuel adjustment cycles (10 years).`);
  }

  // Seed demo accounts (1 Free + 1 Pro) for immediate testing
  const now = new Date().toISOString();
  const seedUser = (email, name, password, plan) => {
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (!existing) {
      const { salt, hash } = hashPassword(password);
      const expires = plan === 'pro'
        ? new Date(Date.now() + 365 * 86400000).toISOString()
        : null;
      db.prepare(`
        INSERT INTO users (email, name, password_hash, salt, plan, plan_expires_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(email, name, hash, salt, plan, expires, now);
    }
  };
  seedUser('free@xangdubao.vn', 'Người dùng Miễn phí', '123456', 'free');
  seedUser('pro@xangdubao.vn', 'Thành viên Pro', '123456', 'pro');
}
