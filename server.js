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
app.disable('etag');

const PORT = Number(process.env.PORT) || 3000;
const MAX_SSE_CLIENTS = 200;
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

const ADMIN_PASSCODE = (process.env.ADMIN_PASSCODE || 'change-this-passcode').trim();
console.log(
  'Passcode length:',
  ADMIN_PASSCODE.length,
  process.env.ADMIN_PASSCODE ? '(from environment)' : '(using built-in default)'
);

const ADMIN_TOKEN_SECRET = (process.env.ADMIN_TOKEN_SECRET || 'change-this-secret').trim();
if (ADMIN_TOKEN_SECRET === 'change-this-secret') {
  console.warn('WARNING: Using default ADMIN_TOKEN_SECRET. Set a strong secret in env vars.');
}

const DB_PATH = (process.env.DB_PATH || path.join(__dirname, 'data', 'kamwe.db')).trim();
const UPLOAD_DIR = (process.env.UPLOAD_DIR || path.join(path.dirname(DB_PATH), 'uploads')).trim();

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
  fs.accessSync(dirPath, fs.constants.R_OK | fs.constants.W_OK);
}

ensureDir(path.dirname(DB_PATH));
ensureDir(UPLOAD_DIR);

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
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Safe migration if upgrading an older menu_items table without updated_at
try {
  db.exec(`ALTER TABLE menu_items ADD COLUMN updated_at TEXT NOT NULL DEFAULT (datetime('now'))`);
} catch {
  // Column already exists
}

const ALLOWED_ORIGINS = new Set([
  'https://kamwe-kamwe-api.onrender.com',
  'https://kamwe-kamwe-hotel-ocip.onrender.com',
  'https://kamwe-kamwe-hotel-64pu.onrender.com',
  'http://localhost:3000',
  'http://127.0.0.1:5500'
]);

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.endsWith('.onrender.com') &&
      parsed.hostname.startsWith('kamwe-kamwe')
    );
  } catch {
    return false;
  }
}

const corsOptions = {
  origin(origin, cb) {
    if (isAllowedOrigin(origin)) return cb(null, true);
    return cb(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  maxAge: 86400
};

app.use(cors(corsOptions));
app.options('/{*splat}', cors(corsOptions));

app.use((req, res, next) => {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
});

app.use(express.json({ limit: '256kb' }));

// SSE subscribers for instant customer menu & order updates
const sseClients = new Set();

function getPublicMenuItems() {
  return db
    .prepare(
      `
      SELECT id, category, section, name, price_ugx, description, photo_url, available, updated_at
      FROM menu_items
      WHERE available = 1
      ORDER BY section ASC, id DESC
    `
    )
    .all();
}

function getMenuRevision() {
  const row = db
    .prepare(`SELECT COUNT(*) AS count, COALESCE(MAX(updated_at), '') AS last_updated FROM menu_items`)
    .get();
  return `${row.count}:${row.last_updated}`;
}

function broadcastEvent(eventName, data) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function broadcastMenuUpdate(reason = 'update', itemId = null) {
  const items = getPublicMenuItems();
  const revision = getMenuRevision();
  broadcastEvent('menu', { reason, itemId, revision, ts: Date.now(), items });
}

const ALLOWED_MIME_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter(req, file, cb) {
    const mime = String(file.mimetype || '').toLowerCase();
    if (Object.prototype.hasOwnProperty.call(ALLOWED_MIME_EXT, mime)) return cb(null, true);
    return cb(new Error('Only JPEG, PNG, or WebP images are allowed.'));
  }
});

app.use(
  '/uploads',
  (req, res, next) => {
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
    next();
  },
  express.static(UPLOAD_DIR, { maxAge: '5m' })
);

function detectImageType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return '.png';
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return '.webp';
  }
  return null;
}

function saveUploadedPhoto(file) {
  if (!file || !file.buffer) return '';
  const detectedExt = detectImageType(file.buffer);
  if (!detectedExt) {
    throw new Error('Invalid or corrupted image file.');
  }
  const filename = `dish-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${detectedExt}`;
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
  try {
    fs.unlinkSync(fullPath);
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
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

function safePasscodeMatch(input, expected) {
  const a = Buffer.from(String(input || ''), 'utf8');
  const b = Buffer.from(String(expected || ''), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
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

function setNoStore(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

// Health check
app.get('/health', (req, res) => {
  setNoStore(res);
  res.json({ ok: true, service: 'kamwe-kamwe-api', revision: getMenuRevision() });
});

// Public menu for guest PWA
app.get('/api/menu', (req, res) => {
  setNoStore(res);
  return res.json({
    revision: getMenuRevision(),
    items: getPublicMenuItems()
  });
});

// Live menu & order stream (SSE)
app.get('/api/menu/stream', (req, res) => {
  if (sseClients.size >= MAX_SSE_CLIENTS) {
    return res.status(503).json({ error: 'Too many active stream connections.' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.flushHeaders?.();

  sseClients.add(res);
  res.write(
    `event: menu\ndata: ${JSON.stringify({
      reason: 'init',
      revision: getMenuRevision(),
      ts: Date.now(),
      items: getPublicMenuItems()
    })}\n\n`
  );

  const cleanup = () => {
    clearInterval(keepAlive);
    sseClients.delete(res);
  };

  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      cleanup();
    }
  }, 25000);

  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
});

// Admin auth
app.post('/api/admin/login', (req, res) => {
  setNoStore(res);
  const passcode = String((req.body && req.body.passcode) || '').trim();
  if (!passcode || !safePasscodeMatch(passcode, ADMIN_PASSCODE)) {
    return res.status(401).json({ error: 'Invalid passcode.' });
  }
  const exp = Date.now() + TOKEN_TTL_MS;
  const token = signToken({ role: 'admin', exp });
  return res.json({ token, expires_at: exp });
});

// Admin menu (includes hidden dishes)
app.get('/api/admin/menu', requireAdmin, (req, res) => {
  setNoStore(res);
  const items = db
    .prepare(
      `
      SELECT id, category, section, name, price_ugx, description, photo_url, available, created_at, updated_at
      FROM menu_items
      ORDER BY section ASC, id DESC
    `
    )
    .all();
  return res.json({ revision: getMenuRevision(), items });
});

// Create menu item
app.post('/api/admin/menu', requireAdmin, upload.single('photo'), (req, res) => {
  setNoStore(res);
  try {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Item name is required.' });

    const category = String(body.category || 'Food menu').trim() || 'Food menu';
    const section = String(body.section || 'Main meals').trim() || 'Main meals';
    const description = String(body.description || '').trim();
    const priceUgx = Math.max(0, Math.round(Number(body.price_ugx) || 0));
    const available = parseAvailableFlag(body.available, 1);
    const photoUrl = req.file ? saveUploadedPhoto(req.file) : '';

    const info = db
      .prepare(
        `
        INSERT INTO menu_items (category, section, name, price_ugx, description, photo_url, available, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
      `
      )
      .run(category, section, name, priceUgx, description, photoUrl, available);

    const item = db
      .prepare(
        `
        SELECT id, category, section, name, price_ugx, description, photo_url, available, created_at, updated_at
        FROM menu_items WHERE id = ?
      `
      )
      .get(info.lastInsertRowid);

    broadcastMenuUpdate('created', item.id);
    return res.status(201).json({ item, revision: getMenuRevision() });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Failed to create menu item.' });
  }
});

// Shared update handler for PATCH and PUT
function handleUpdateMenuItem(req, res) {
  setNoStore(res);
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid menu item ID.' });

  const existing = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Menu item not found.' });

  try {
    const body = req.body || {};
    const name = body.name !== undefined ? String(body.name || '').trim() : existing.name;
    if (!name) return res.status(400).json({ error: 'Item name cannot be empty.' });

    const category =
      body.category !== undefined ? String(body.category || '').trim() || existing.category : existing.category;
    const section =
      body.section !== undefined ? String(body.section || '').trim() || existing.section : existing.section;
    const description =
      body.description !== undefined ? String(body.description || '').trim() : existing.description;
    const priceUgx =
      body.price_ugx !== undefined
        ? Math.max(0, Math.round(Number(body.price_ugx) || 0))
        : existing.price_ugx;
    const available = parseAvailableFlag(body.available, existing.available);

    let photoUrl = existing.photo_url;
    if (req.file) {
      const nextPhoto = saveUploadedPhoto(req.file);
      removeUploadedPhoto(existing.photo_url);
      photoUrl = nextPhoto;
    }

    db.prepare(
      `
      UPDATE menu_items
      SET category = ?, section = ?, name = ?, price_ugx = ?, description = ?, photo_url = ?, available = ?, updated_at = datetime('now')
      WHERE id = ?
    `
    ).run(category, section, name, priceUgx, description, photoUrl, available, id);

    const item = db
      .prepare(
        `
        SELECT id, category, section, name, price_ugx, description, photo_url, available, created_at, updated_at
        FROM menu_items WHERE id = ?
      `
      )
      .get(id);

    broadcastMenuUpdate('updated', item.id);
    return res.json({ item, revision: getMenuRevision() });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Failed to update menu item.' });
  }
}

app.patch('/api/admin/menu/:id', requireAdmin, upload.single('photo'), handleUpdateMenuItem);
app.put('/api/admin/menu/:id', requireAdmin, upload.single('photo'), handleUpdateMenuItem);

// Delete menu item
app.delete('/api/admin/menu/:id', requireAdmin, (req, res) => {
  setNoStore(res);
  const id = parsePositiveId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid menu item ID.' });

  const existing = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Menu item not found.' });

  db.prepare('DELETE FROM menu_items WHERE id = ?').run(id);
  removeUploadedPhoto(existing.photo_url);
  broadcastMenuUpdate('deleted', id);
  return res.json({ ok: true, id, revision: getMenuRevision() });
});

// Guest order creation
app.post('/api/orders', (req, res) => {
  setNoStore(res);
  const { guest_name, phone, room_or_table, service_type, items, notes } = req.body || {};
  const guestName = String(guest_name || '').trim();
  const guestPhone = String(phone || '').trim();
  const location = String(room_or_table || '').trim();
  const serviceType = String(service_type || 'dine-in').trim() || 'dine-in';
  const orderNotes = String(notes || '').trim().slice(0, 500);

  if (!guestName || !guestPhone || !location || !Array.isArray(items) || !items.length) {
    return res.status(400).json({ error: 'Missing required guest or order fields.' });
  }

  const normalizedItems = items
    .map((i) => {
      const qty = Math.max(1, Math.min(99, Math.round(Number(i && i.qty) || 1)));
      const itemId = i && i.id != null ? Number(i.id) : null;
      const dbItem =
        Number.isInteger(itemId) && itemId > 0
          ? db.prepare('SELECT id, name, price_ugx, available FROM menu_items WHERE id = ?').get(itemId)
          : null;

      if (dbItem && dbItem.available === 0) {
        return null;
      }

      const name = dbItem ? dbItem.name
