require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const { DatabaseSync } = require('node:sqlite');

process.on('uncaughtException', (err) => {
  console.error('UNCAUGHT_EXCEPTION:', err && err.stack ? err.stack : err);
  process.exit(1);
});

process.on('unhandledRejection', (err) => {
  console.error('UNHANDLED_REJECTION:', err && err.stack ? err.stack : err);
  process.exit(1);
});

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const ADMIN_PASSCODE = (process.env.ADMIN_PASSCODE || 'change-this-passcode').trim();
console.log(
  'Passcode length:',
  ADMIN_PASSCODE.length,
  process.env.ADMIN_PASSCODE ? '(from Render setting)' : '(using built-in default)'
);

const ADMIN_TOKEN_SECRET = (process.env.ADMIN_TOKEN_SECRET || 'change-this-secret').trim();
if (ADMIN_TOKEN_SECRET === 'change-this-secret') {
  console.warn('WARNING: Using default ADMIN_TOKEN_SECRET. Set a strong secret in Render env vars.');
}

const DB_PATH = (process.env.DB_PATH || path.join(__dirname, 'data', 'kamwe.db')).trim();
const UPLOAD_DIR = (process.env.UPLOAD_DIR || path.join(path.dirname(DB_PATH), 'uploads')).trim();

function ensureDir(dirPath, label) {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    fs.accessSync(dirPath, fs.constants.R_OK | fs.constants.W_OK);
  } catch (err) {
    console.error(`FATAL: Cannot access/create ${label} at "${dirPath}":`, err.message);
    throw err;
  }
}

ensureDir(path.dirname(DB_PATH), 'DB_PATH parent directory');
ensureDir(UPLOAD_DIR, 'UPLOAD_DIR');

const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;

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

app.use(
  cors({
    origin(origin, cb) {
      if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
      return cb(null, false);
    }
  })
);

app.use(express.json({ limit: '256kb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter(req, file, cb) {
    if (/^image\/(jpeg|jpg|png|webp)$/i.test(file.mimetype)) return cb(null, true);
    return cb(new Error('Only JPEG, PNG, or WebP images are allowed.'));
  }
});

app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));

function saveUploadedPhoto(file) {
  if (!file || !file.buffer) return '';
  const ext =
    file.mimetype === 'image/png'
      ? '.png'
      : file.mimetype === 'image/webp'
        ? '.webp'
        : '.jpg';
  const filename = `dish-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const resolvedUploadRoot = path.resolve(UPLOAD_DIR);
  const fullPath = path.resolve(resolvedUploadRoot, filename);
  if (!fullPath.startsWith(resolvedUploadRoot + path.sep)) {
    throw new Error('Invalid upload path.');
  }
  fs.writeFileSync(fullPath, file.buffer);
  return `/uploads/${filename}`;
}

function removeUploadedPhoto(photoUrl) {
  if (!photoUrl || typeof photoUrl !== 'string' || !photoUrl.startsWith('/uploads/')) return;
  const safeName = path.basename(photoUrl);
  const resolvedUploadRoot = path.resolve(UPLOAD_DIR);
  const fullPath = path.resolve(resolvedUploadRoot, safeName);
  if (!fullPath.startsWith(resolvedUploadRoot + path.sep)) return;
  if (fs.existsSync(fullPath)) {
    try {
      fs.unlinkSync(fullPath);
    } catch (err) {
      console.warn('Could not delete old photo:', fullPath, err.message);
    }
  }
}

function parsePositiveId(raw) {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function parseAvailableFlag(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return value === 0 ? 0 : 1;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'off') {
    return 0;
  }
  return 1;
}

function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', ADMIN_TOKEN_SECRET)
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expected = crypto
    .createHmac('sha256', ADMIN_TOKEN_SECRET)
    .update(body)
    .digest('base64url');

  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!data || typeof data.exp !== 'number' || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

function requireAdmin(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  return verifyToken(token) ? next() : res.status(401).json({ error: 'Unauthorized' });
}

// Health check
app.get('/health', (req, res) => {
  res.json({ ok: true, service: 'kamwe-kamwe-api' });
});

// Public menu for guest PWA
app.get('/api/menu', (req, res) => {
  const items = db
    .prepare(
      `
      SELECT id, category, section, name, price_ugx, description, photo_url, available
      FROM menu_items
      WHERE available = 1
      ORDER BY section ASC, id DESC
    `
    )
    .all();
  return res.json({ items });
});

// Admin menu (includes hidden dishes for Hide/Show toggles)
app.get('/api/admin/menu', requireAdmin, (req, res) => {
  const items = db
    .prepare(
      `
      SELECT id, category, section, name, price_ugx, description, photo_url, available, created_at
      FROM menu_items
      ORDER BY section ASC, id DESC
    `
    )
    .all();
  return res.json({ items });
});

// Guest order creation
app.post('/api/orders', (req, res) => {
  const { guest_name, phone, room_or_table, service_type, items, total_ugx, notes } = req.body || {};
  if (
    !String(guest_name || '').trim() ||
    !String(phone || '').trim() ||
    !String(room_or_table || '').trim() ||
    !Array.isArray(items) ||
    !items.length
  ) {
    return res.status(400).json({ error: 'Missing required guest or order fields.' });
  }

  const parsedTotal = Number(total_ugx);
  const safeTotal = Number.isFinite(parsedTotal) && parsedTotal >= 0 ? Math.round(parsedTotal) : 0;

  const info = db
    .prepare(
      `
      INSERT INTO orders (guest_name, phone, room_or_table, service_type, items_json, total_ugx, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    )
    .run(
      String(guest_name).trim(),
      String(phone).trim(),
      String(room_or_table).trim(),
      String(service_type || 'Order').trim(),
      JSON.stringify(items),
      safeTotal,
      String(notes || '').trim()
    );

  return res.status(201).json({ id: Number(info.lastInsertRowid), status: 'pending' });
});

// Admin login
app.post('/api/admin/login', (req, res) => {
  const { passcode } = req.body || {};
  if (typeof passcode !== 'string' || passcode.trim() !== ADMIN_PASSCODE) {
    return res.status(401).json({ error: 'Invalid passcode' });
  }
  return res.json({ token: signToken({ role: 'admin', exp: Date.now() + 43200000 }) });
});

// Admin: list orders
app.get('/api/admin/orders', requireAdmin, (req, res) => {
  const rows = db
    .prepare('SELECT * FROM orders ORDER BY id DESC')
    .all()
    .map((r) => {
      let items = [];
      try {
        items = JSON.parse(r.items_json);
      } catch {
        items = [];
      }
      return { ...r, items };
    });
  return res.json({ orders: rows });
});

// Admin: update order status
app.patch('/api/admin/orders/:id', requireAdmin, (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid order ID' });

  const status = String(req.body?.status || '').trim();
  if (!['pending', 'preparing', 'completed', 'cancelled'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }

  const info = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id);
  return info.changes ? res.json({ ok: true, status }) : res.status(404).json({ error: 'Order not found' });
});

// Admin: add dish with local file upload
app.post('/api/admin/menu', requireAdmin, upload.single('photo'), (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Dish name is required.' });

  const rawPrice = Number(req.body?.price_ugx);
  const priceUgx = Number.isFinite(rawPrice) && rawPrice >= 0 ? Math.round(rawPrice) : 0;
  const photoUrl = saveUploadedPhoto(req.file);

  const info = db
    .prepare(
      `
      INSERT INTO menu_items (category, section, name, price_ugx, description, photo_url, available)
      VALUES ('Food menu', ?, ?, ?, ?, ?, 1)
    `
    )
    .run(
      String(req.body?.section || 'Main meals').trim() || 'Main meals',
      name,
      priceUgx,
      String(req.body?.description || '').trim(),
      photoUrl
    );

  return res.status(201).json({ id: Number(info.lastInsertRowid), photo_url: photoUrl });
});

// Admin: update dish details or replace photo
app.patch('/api/admin/menu/:id', requireAdmin, upload.single('photo'), (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid dish ID' });

  const existing = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Dish not found.' });

  const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
  if (!name) return res.status(400).json({ error: 'Dish name cannot be empty.' });

  const section =
    req.body?.section !== undefined ? String(req.body.section).trim() || 'Main meals' : existing.section;

  const rawPrice = req.body?.price_ugx !== undefined ? Number(req.body.price_ugx) : existing.price_ugx;
  const priceUgx = Number.isFinite(rawPrice) && rawPrice >= 0 ? Math.round(rawPrice) : existing.price_ugx;

  const description =
    req.body?.description !== undefined ? String(req.body.description).trim() : existing.description;

  const available = parseAvailableFlag(req.body?.available, existing.available);

  let photoUrl = existing.photo_url;
  if (req.file) {
    const nextPhotoUrl = saveUploadedPhoto(req.file);
    removeUploadedPhoto(existing.photo_url);
    photoUrl = nextPhotoUrl;
  }

  db.prepare(
    `
    UPDATE menu_items
    SET name = ?, section = ?, price_ugx = ?, description = ?, photo_url = ?, available = ?
    WHERE id = ?
  `
  ).run(name, section, priceUgx, description, photoUrl, available, id);

  return res.json({ ok: true, photo_url: photoUrl, available });
});

// Admin: delete dish and its local photo file
app.delete('/api/admin/menu/:id', requireAdmin, (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid dish ID' });

  const existing = db.prepare('SELECT photo_url FROM menu_items WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Dish not found.' });

  removeUploadedPhoto(existing.photo_url);
  db.prepare('DELETE FROM menu_items WHERE id = ?').run(id);
  return res.json({ ok: true });
});

// Static files + admin page
const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir));
app.get('/admin.html', (req, res) => res.sendFile(path.join(publicDir, 'admin.html')));

// Root route
app.get('/', (req, res) => {
  res.json({ status: 'ok', message: 'Kamwe Kamwe API is running' });
});

// Upload & JSON error handler
app.use((err, req, res, next) => {
  if (err && err.name === 'MulterError') {
    return res.status(400).json({ error: err.message || 'Upload failed.' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON payload.' });
  }
  if (err && /Only JPEG|PNG|WebP/i.test(err.message || '')) {
    return res.status(400).json({ error: err.message });
  }
  console.error('SERVER_ERROR:', err && err.stack ? err.stack : err);
  return res.status(500).json({ error: 'Internal server error.' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Kamwe Kamwe API listening on port ${PORT}`);
});
