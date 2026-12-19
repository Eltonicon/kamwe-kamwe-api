require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const { DatabaseSync } = require('node:sqlite');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSCODE = (process.env.ADMIN_PASSCODE || 'change-this-passcode').trim();
console.log('Passcode length:', ADMIN_PASSCODE.length, process.env.ADMIN_PASSCODE ? '(from Render setting)' : '(using built-in default)');
const ADMIN_TOKEN_SECRET = process.env.ADMIN_TOKEN_SECRET || 'change-this-secret';
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'kamwe.db');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(path.dirname(DB_PATH), 'uploads');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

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
  CREATE TABLE IF NOT EXISTS menu_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL DEFAULT 'Food menu',
    section TEXT NOT NULL DEFAULT 'Main meals',
    name TEXT NOT NULL,
    price_ugx INTEGER NOT NULL DEFAULT 0,
    description TEXT DEFAULT '',
    photo_url TEXT DEFAULT '',
    available INTEGER NOT NULL DEFAULT 1,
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
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    return cb(null, false);
  }
}));
app.use(express.json({ limit: '256kb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter(req, file, cb) {
    if (/^image\/(jpeg|jpg|png|webp)$/i.test(file.mimetype)) return cb(null, true);
    cb(new Error('Only JPEG, PNG, or WebP images are allowed.'));
  }
});

app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));

function saveUploadedPhoto(file) {
  if (!file) return '';
  const ext = file.mimetype === 'image/png' ? '.png' : file.mimetype === 'image/webp' ? '.webp' : '.jpg';
  const filename = `dish-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), file.buffer);
  return `/uploads/${filename}`;
}

function removeUploadedPhoto(photoUrl) {
  if (!photoUrl || !photoUrl.startsWith('/uploads/')) return;
  const fullPath = path.join(UPLOAD_DIR, path.basename(photoUrl));
  if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
}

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

// Public menu for guest PWA
app.get('/api/menu', (req, res) => {
  const items = db.prepare(`
    SELECT id, category, section, name, price_ugx, description, photo_url, available
    FROM menu_items
    WHERE available = 1
    ORDER BY section ASC, id DESC
  `).all();
  return res.json({ items });
});

// Create a new order (guests)
app.post('/api/orders', (req, res) => {
  const { guest_name, phone, room_or_table, service_type, items, total_ugx, notes } = req.body || {};
  if (!guest_name || !phone || !room_or_table || !Array.isArray(items) || !items.length) {
    return res.status(400).json({ error: 'Missing required guest or order fields.' });
  }
  const info = db.prepare(`
    INSERT INTO orders (guest_name, phone, room_or_table, service_type, items_json, total_ugx, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    String(guest_name).trim(),
    String(phone).trim(),
    String(room_or_table).trim(),
    String(service_type || 'Order').trim(),
    JSON.stringify(items),
    Number(total_ugx) || 0,
    String(notes || '').trim()
  );
  return res.status(201).json({ id: info.lastInsertRowid, status: 'pending' });
});

// Admin login
app.post('/api/admin/login', (req, res) => {
  const { passcode } = req.body || {};
  if (typeof passcode !== 'string' || passcode.trim() !== ADMIN_PASSCODE) {
    return res.status(401).json({ error: 'Invalid passcode' });
  }
  return res.json({ token: signToken({ role: 'admin', exp: Date.now() + 43200000 }) });
});

// List all orders (admin)
app.get('/api/admin/orders', requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT * FROM orders ORDER BY id DESC').all().map((r) => ({
    ...r,
    items: JSON.parse(r.items_json)
  }));
  return res.json({ orders: rows });
});

// Update order status (admin)
app.patch('/api/admin/orders/:id', requireAdmin, (req, res) => {
  const status = String(req.body?.status || '');
  if (!['pending', 'preparing', 'completed', 'cancelled'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  const info = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, Number(req.params.id));
  return info.changes ? res.json({ ok: true, status }) : res.status(404).json({ error: 'Order not found' });
});

// Admin: add dish with local file upload
app.post('/api/admin/menu', requireAdmin, upload.single('photo'), (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Dish name is required.' });
  const photoUrl = saveUploadedPhoto(req.file);
  const info = db.prepare(`
    INSERT INTO menu_items (category, section, name, price_ugx, description, photo_url, available)
    VALUES ('Food menu', ?, ?, ?, ?, ?, 1)
  `).run(
    String(req.body?.section || 'Main meals').trim(),
    name,
    Math.max(0, Number(req.body?.price_ugx) || 0),
    String(req.body?.description || '').trim(),
    photoUrl
  );
  return res.status(201).json({ id: info.lastInsertRowid, photo_url: photoUrl });
});

// Admin: update dish or replace photo
app.patch('/api/admin/menu/:id', requireAdmin, upload.single('photo'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Dish not found.' });

  const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
  const section = req.body?.section !== undefined ? String(req.body.section).trim() : existing.section;
  const priceUgx = req.body?.price_ugx !== undefined ? Math.max(0, Number(req.body.price_ugx) || 0) : existing.price_ugx;
  const description = req.body?.description !== undefined ? String(req.body.description).trim() : existing.description;
  const available = req.body?.available !== undefined ? (req.body.available === 'false' || req.body.available === false ? 0 : 1) : existing.available;

  let photoUrl = existing.photo_url;
  if (req.file) {
    removeUploadedPhoto(existing.photo_url);
    photoUrl = saveUploadedPhoto(req.file);
  }

  db.prepare(`
    UPDATE menu_items
    SET name = ?, section = ?, price_ugx = ?, description = ?, photo_url = ?, available = ?
    WHERE id = ?
  `).run(name, section, priceUgx, description, photoUrl, available, id);

  return res.json({ ok: true, photo_url: photoUrl });
});

// Admin: delete dish and local file
app.delete('/api/admin/menu/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT photo_url FROM menu_items WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Dish not found.' });
  removeUploadedPhoto(existing.photo_url);
  db.prepare('DELETE FROM menu_items WHERE id = ?').run(id);
  return res.json({ ok: true });
});

// Multer / upload error handler
app.use((err, req, res, next) => {
  if (err && err.name === 'MulterError') {
    return res.status(400).json({ error: err.message || 'Upload failed.' });
  }
  if (err && /Only JPEG|PNG|WebP/i.test(err.message || '')) {
    return res.status(400).json({ error: err.message });
  }
  return next(err);
});

// Static files + admin page
const publicDir = path.join(__dirname, 'public');
app
