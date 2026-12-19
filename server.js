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
const ADMIN_TOKEN_SECRET = (process.env.ADMIN_TOKEN_SECRET || 'change-this-secret').trim();
if (ADMIN_TOKEN_SECRET === 'change-this-secret') {
  console.warn('WARNING: Using default ADMIN_TOKEN_SECRET. Set ADMIN_TOKEN_SECRET in env vars.');
}

const DB_PATH = (process.env.DB_PATH || path.join(__dirname, 'data', 'kamwe.db')).trim();
const UPLOAD_DIR = (process.env.UPLOAD_DIR || path.join(path.dirname(DB_PATH), 'uploads')).trim();

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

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

const corsOptions = {
  origin(origin, cb) {
    if (!origin || ALLOWED_ORIGINS.has(origin)) return cb(null, true);
    try {
      const parsed = new URL(origin);
      if (
        parsed.protocol === 'https:' &&
        parsed.hostname.endsWith('.onrender.com') &&
        parsed.hostname.startsWith('kamwe-kamwe')
      ) {
        return cb(null, true);
      }
    } catch {
      // Ignore malformed origin
    }
    return cb(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  maxAge: 86400
};

app.use(cors(corsOptions));

app.use((req, res, next) => {
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
});

app.use(express.json({ limit: '256kb' }));

function setNoStore(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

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
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function broadcastMenuUpdate(reason, itemId = null) {
  broadcastEvent('menu', {
    reason,
    itemId,
    revision: getMenuRevision(),
    ts: Date.now(),
    items: getPublicMenuItems()
  });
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
    res.setHeader('Cache-Control', 'public, max-age=60, must-revalidate');
    next();
  },
  express.static(UPLOAD_DIR, { maxAge: '1m' })
);

function detectImageExt(buf) {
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

function savePhoto(file) {
  if (!file || !file.buffer) return '';
  const ext = detectImageExt(file.buffer);
  if (!ext) throw new Error('Invalid or corrupted image file.');
  const filename = `dish-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const root = path.resolve(UPLOAD_DIR);
  const fullPath = path.resolve(root, filename);
  if (!fullPath.startsWith(root + path.sep)) throw new Error('Invalid upload path.');
  fs.writeFileSync(fullPath, file.buffer);
  return `/uploads/${filename}`;
}

function removePhoto(photoUrl) {
  if (!photoUrl || typeof photoUrl !== 'string' || !photoUrl.startsWith('/uploads/')) return;
  const root = path.resolve(UPLOAD_DIR);
  const fullPath = path.resolve(root, path.basename(photoUrl));
  if (!fullPath.startsWith(root + path.sep)) return;
  try {
    fs.unlinkSync(fullPath);
  } catch (err) {
    if (err && err.code !== 'ENOENT') console.warn('Could not delete photo:', err.message);
  }
}

function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', ADMIN_TOKEN_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', ADMIN_TOKEN_SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return !data || typeof data.exp !== 'number' || Date.now() > data.exp ? null : data;
  } catch {
    return null;
  }
}

function requireAdmin(req, res, next) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  return verifyToken(t) ? next() : res.status(401).json({ error: 'Unauthorized' });
}

function parseAvailable(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return value === 0 ? 0 : 1;
  const norm = String(value).trim().toLowerCase();
  return norm === '0' || norm === 'false' || norm === 'no' || norm === 'off' ? 0 : 1;
}

app.get('/health', (req, res) => {
  setNoStore(res);
  res.json({ ok: true, service: 'kamwe-kamwe-api', revision: getMenuRevision() });
});

app.get('/api/menu', (req, res) => {
  setNoStore(res);
  res.json({ revision: getMenuRevision(), items: getPublicMenuItems() });
});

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

app.post('/api/admin/login', (req, res) => {
  setNoStore(res);
  const passcode = String((req.body && req.body.passcode) || '').trim();
  const a = Buffer.from(passcode, 'utf8');
  const b = Buffer.from(ADMIN_PASSCODE, 'utf8');
  if (!passcode || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'Invalid passcode.' });
  }
  const exp = Date.now() + TOKEN_TTL_MS;
  res.json({ token: signToken({ role: 'admin', exp }), expires_at: exp });
});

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
  res.json({ revision: getMenuRevision(), items });
});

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
    const available = parseAvailable(body.available, 1);
    const photoUrl = req.file ? savePhoto(req.file) : '';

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

function updateMenuItem(req, res) {
  setNoStore(res);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid menu item ID.' });

  const existing = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Menu item not found.' });

  try {
    const body = req.body || {};
    const name = body.name !== undefined ? String(body.name || '').trim() : existing.name;
    if (!name) return res.status(400).json({ error: 'Item name cannot be empty.' });

    const category =
      const publicDir = path.join(__dirname, 'public');
if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir, { extensions: ['html'] }));
}
      body.category !== undefined ? String(body.category || '').trim() || existing.category : existing.category;
    const section =
      body.section !== undefined ? String(body.section || '').trim() || existing.section : existing.section;
    const description =
      body.description !== undefined ? String(body.description || '').trim() : existing.description;
    const priceUgx =
      body.price_ugx !== undefined ? Math.max(0, Math.round(Number(body.price_ugx) || 0)) : existing.price_ugx;
    const available = parseAvailable(body.available, existing.available);

    let photoUrl = existing.photo_url;
    if (req.file) {
      const nextPhoto = savePhoto(req.file);
      removePhoto(existing.photo_url);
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

app.patch('/api/admin/menu/:id', requireAdmin, upload.single('photo'), updateMenuItem);
app.put('/api/admin/menu/:id', requireAdmin, upload.single('photo'), updateMenuItem);

app.delete('/api/admin/menu/:id', requireAdmin, (req, res) => {
  setNoStore(res);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid menu item ID.' });

  const existing = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Menu item not found.' });

  db.prepare('DELETE FROM menu_items WHERE id = ?').run(id);
  removePhoto(existing.photo_url);
  broadcastMenuUpdate('deleted', id);
  return res.json({ ok: true, id, revision: getMenuRevision() });
});

app.post('/api/orders', (req, res) => {
  setNoStore(res);
  const { guest_name, phone, room_or_table, service_type, items, notes } = req.body || {};
  const guestName = String(guest_name || '').trim();
  const guestPhone = String(phone || '').trim();
  const roomOrTable = String(room_or_table || '').trim();
  const serviceType = String(service_type || 'dine-in').trim() || 'dine-in';
  const orderNotes = String(notes || '').trim().slice(0, 500);

  if (!guestName || !guestPhone || !roomOrTable || !Array.isArray(items) || !items.length) {
    return res.status(400).json({ error: 'Missing required guest or order fields.' });
  }

  const normalizedItems = items
    .map((i) => {
      const rawId = i && i.id != null ? Number(i.id) : null;
      const dbItem =
        Number.isInteger(rawId) && rawId > 0
          ? db.prepare('SELECT id, name, price_ugx, available FROM menu_items WHERE id = ?').get(rawId)
          : null;
      if (dbItem && dbItem.available === 0) return null;

      const name = dbItem ? dbItem.name : String((i && i.name) || '').trim();
      if (!name) return null;

      return {
        id: dbItem ? dbItem.id : rawId,
        name,
        qty: Math.max(1, Math.min(99, Math.round(Number(i && i.qty) || 1))),
        price_ugx: dbItem
          ? Math.max(0, Math.round(Number(dbItem.price_ugx) || 0))
          : Math.max(0, Math.round(Number((i && i.price_ugx) || 0)))
      };
    })
    .filter(Boolean);

  if (!normalizedItems.length) {
    return res.status(400).json({ error: 'No valid or available items in order.' });
  }

  const totalUgx = normalizedItems.reduce((sum, item) => sum + item.qty * item.price_ugx, 0);

  const info = db
    .prepare(
      `
      INSERT INTO orders (guest_name, phone, room_or_table, service_type, items_json, total_ugx, status, notes)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
    `
    )
    .run(guestName, guestPhone, roomOrTable, serviceType, JSON.stringify(normalizedItems), totalUgx, orderNotes);

  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(info.lastInsertRowid);
  broadcastEvent('order', { reason: 'created', order });
  return res.status(201).json({ order });
});

app.get('/api/admin/orders', requireAdmin, (req, res) => {
  setNoStore(res);
  res.json({ orders: db.prepare('SELECT * FROM orders ORDER BY id DESC').all() });
});

app.patch('/api/admin/orders/:id', requireAdmin, (req, res) => {
  setNoStore(res);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid order ID.' });

  const nextStatus = String((req.body && req.body.status) || '').trim().toLowerCase();
  if (!['pending', 'preparing', 'completed', 'cancelled'].includes(nextStatus)) {
    return res.status(400).json({ error: 'Invalid order status.' });
  }

  const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Order not found.' });

  db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(nextStatus, id);
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  broadcastEvent('order', { reason: 'updated', order });
  return res.json({ order });
});

app.use((req, res) => {
  setNoStore(res);
  res.status(404).json({ error: 'Endpoint not found.' });
});

app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.message || 'Upload error.' });
  }
  if (err && err.message) {
    return res.status(400).json({ error: err.message });
  }
  return res.status(500).json({ error: 'Internal server error.' });
});

app.listen(PORT, () => {
  console.log(`kamwe-kamwe-api listening on port ${PORT}`);
});
