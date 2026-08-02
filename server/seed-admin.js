import dotenv from 'dotenv';
dotenv.config();
import db from './db.js';

const email = 'mohdkaifa909@gmail.com';
let row = db.prepare('SELECT * FROM candidates WHERE email = ?').get(email);
if (!row) {
  const info = db.prepare(`
    INSERT INTO candidates (email, name, email_verified, onboarding_done)
    VALUES (?, ?, 1, 1)
  `).run(email, 'Admin');
  row = db.prepare('SELECT * FROM candidates WHERE id = ?').get(info.lastInsertRowid);
  console.log('Created admin candidate id=', row.id, email);
} else {
  console.log('Admin candidate already exists id=', row.id, email);
}
