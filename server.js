require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const { DatabaseSync } = require('node:sqlite');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSCODE = process.env.ADMIN_PASSCODE || 'change-this-passcode';
const ADMIN_TOKEN_SECRET = process.env.ADMIN_TOKEN_SECRET || 'change-this-secret';
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'kamwe.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guest_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    room_or_table TEXT NOT NULL,
    service_type TEXT NOT NULL,
    items_json TEXT NOT NULL,
    total_ugx INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

const ALLOWED_ORIGINS = [
  'https://kamwe-kamwe-api.onrender.com',
  'https://kamwe-kamwe-hotel-ocip.onrender.com',
  'https://kamwe-kamwe-hotel-64pu.onrender.com',
  'http://localhost:3000',
  'http://127.0.0.1:5500'
];

app.use(cors({
  origin(origin, cb) {
    // Blocked origins simply get no CORS headers instead of crashing with a 500.
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    return cb(null, false);
  }
}));
app.use(express.json({ limit: '256kb' }));

function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', ADMIN_TOKEN_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', ADMIN_TOKEN_SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  return Date.now() > data.exp ? null : data;
}

function requireAdmin(req, res, next) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  return verifyToken(t) ? next() : res.status(401).json({ error: 'Unauthorized' });
}

// Health check (usable as Render's health check path)
app.get('/health', (req, res) => res.json({ ok: true, service: 'kamwe-kamwe-api' }));

// Create a new order (guests)
app.post('/api/orders', (req, res) => {
  const { guest_name, phone, room_or_table, service_type, items, total_ugx, notes } = req.body || {};
  if (!guest_name || !phone || !room_or_table || !Array.isArray(items) || !items.length) {
    return res.status(400).json({ error: 'Missing required guest or order fields.' });
  }
  const info = db.prepare(`
    INSERT INTO orders (guest_name, phone, room_or_table, service_type, items_json, total_ugx, notes)
    VALUES
