'use strict';
// Backend for the Kamwe Kamwe Hotel & Spa app. No packages needed: only Node.js 18 or newer.
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const TOKEN_SECRET = process.env.TOKEN_SECRET || crypto.randomBytes(32).toString('hex');
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const DATA_FILE = process.env.DATA_FILE || './data.json';
const MAX_BODY = 300 * 1024;          // largest single document
const TOKEN_HOURS = 12;

if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 8) {
  console.error('Set ADMIN_PASSWORD (at least 8 characters) before starting.');
  process.exit(1);
}
if (!process.env.TOKEN_SECRET) console.warn('TOKEN_SECRET is not set: administrators must sign in again after every restart.');
if (ALLOWED_ORIGIN === '*') console.warn('ALLOWED_ORIGIN is not set: any website can call this backend.');

// ---------- storage: one JSON file ----------
let docs = {};
try { docs = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { docs = {}; }
let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DATA_FILE + '.tmp';
    fs.writeFile(tmp, JSON.stringify(docs), err => {
      if (err) return console.error('Could not save data:', err.message);
      fs.rename(tmp, DATA_FILE, e => e && console.error('Could not save data:', e.message));
    });
  }, 300);
}

// ---------- helpers ----------
const SEG = '[A-Za-z0-9_\\-.~:@+]+';
const PATH_RE = new RegExp('^' + SEG + '(/' + SEG + '){0,14}$');
const GUEST_RE = /^[A-Za-z0-9]{8,64}$/;

function sign(text) { return crypto.createHmac('sha256', TOKEN_SECRET).update(text).digest('hex'); }
function makeToken() { const exp = Date.now() + TOKEN_HOURS * 3600 * 1000; return exp + '.' + sign('admin|' + exp); }
function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function whoIs(req) {
  const out = { admin: false, guest: null };
  const g = req.headers['x-guest-id'];
  if (typeof g === 'string' && GUEST_RE.test(g)) out.guest = g;
  const m = /^Bearer (\d+)\.([a-f0-9]{64})$/.exec(req.headers.authorization || '');
  if (m && Number(m[1]) > Date.now() && safeEqual(m[2], sign('admin|' + m[1]))) out.admin = true;
  return out;
}

// ---------- who may read and write what ----------
function allowed(op, segs, who) {
  const root = segs[0];
  if (root === 'settings') return op === 'read' ? true : who.admin;
  if (root === 'requests' || root === 'locations') {
    if (who.admin) return true;
    return segs.length === 2 && !!who.guest && segs[1] === who.guest;
  }
  if (root === 'data' && segs[1] === 'users') return !!who.guest && segs[2] === who.guest;
  return false;
}

// ---------- login attempts ----------
const attempts = new Map();
function tooMany(ip) {
  const now = Date.now(), list = (attempts.get(ip) || []).filter(t => now - t < 60000);
  attempts.set(ip, list);
  return list.length >= 5;
}

// ---------- server ----------
function send(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Guest-Id',
    'Access-Control-Allow-Methods': 'GET, PUT, DELETE, POST, OPTIONS',
    'Vary': 'Origin'
  });
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0, tooBig = false; const chunks = [];
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { if (!tooBig) { tooBig = true; chunks.length = 0; reject(new Error('too big')); } } else if (!tooBig) chunks.push(c); });
    req.on('end', () => { if (tooBig) return; try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null')); } catch (e) { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') return send(res, 204, {});
    const url = new URL(req.url, 'http://x');
    const who = whoIs(req);

    if (url.pathname === '/') return send(res, 200, { ok: true, name: 'Kamwe Kamwe Hotel & Spa backend' });

    if (url.pathname === '/api/login' && req.method === 'POST') {
      const ip = req.socket.remoteAddress || 'x';
      if (tooMany(ip)) return send(res, 429, { error: 'Too many attempts. Wait a minute.' });
      const body = await readBody(req);
      if (!body || typeof body.password !== 'string' || !safeEqual(body.password, ADMIN_PASSWORD)) {
        attempts.get(ip).push(Date.now());
        return send(res, 401, { error: 'Wrong password' });
      }
      return send(res, 200, { token: makeToken() });
    }

    if (url.pathname === '/api/me' && req.method === 'GET') return send(res, 200, { isOwner: who.admin });

    if (url.pathname === '/api/doc' || url.pathname === '/api/col') {
      const p = url.searchParams.get('path') || '';
      if (!PATH_RE.test(p)) return send(res, 400, { error: 'Bad path' });
      const segs = p.split('/');
      const isDoc = url.pathname === '/api/doc';
      if (isDoc !== (segs.length % 2 === 0)) return send(res, 400, { error: 'Path does not match' });

      if (req.method === 'GET') {
        if (!allowed('read', segs, who)) return send(res, 403, { error: 'Not allowed' });
        if (isDoc) return p in docs ? send(res, 200, docs[p]) : send(res, 404, { error: 'Not found' });
        const prefix = p + '/', rows = [];
        for (const k of Object.keys(docs)) {
          if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) rows.push({ id: k.slice(prefix.length), data: docs[k] });
        }
        return send(res, 200, rows);
      }
      if (isDoc && req.method === 'PUT') {
        if (!allowed('write', segs, who)) return send(res, 403, { error: 'Not allowed' });
        const body = await readBody(req);
        if (body === null || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { error: 'Send a JSON object' });
        docs[p] = body; persist();
        return send(res, 200, body);
      }
      if (isDoc && req.method === 'DELETE') {
        if (!allowed('write', segs, who)) return send(res, 403, { error: 'Not allowed' });
        delete docs[p]; persist();
        return send(res, 200, { deleted: true });
      }
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    send(res, e.message === 'too big' ? 413 : 400, { error: e.message });
  }
});

server.listen(PORT, () => console.log('Backend running on port ' + PORT));
