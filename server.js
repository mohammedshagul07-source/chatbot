const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 4173;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_ORIGIN = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
const root = __dirname;
const backupFile = path.join(root, 'chat-backup.json');
const rooms = loadBackups();
const subscribers = new Map();
const presence = new Map();
const sessions = new Map();
const accessAttempts = new Map();
const messageAttempts = new Map();
let sharedPasswordHash = process.env.ROOM_PASSWORD_HASH || null;
const personalPasswordHashes = new Map();
const ACTIVE_WINDOW_MS = 75 * 1000;
let inviteToken = process.env.INVITE_TOKEN || crypto.randomBytes(32).toString('hex');

const starterMessages = [
  { id: 'starter-1', sender: 'partner', text: 'Hey you ♡ I made us a little corner of the internet.', time: '9:41 PM' },
  { id: 'starter-2', sender: 'you', text: 'It feels like our own tiny universe already.', time: '9:42 PM', reaction: '♡' },
  { id: 'starter-3', sender: 'partner', text: 'That’s exactly what I wanted. No noise, just us.', time: '9:43 PM' }
];

function loadBackups() {
  try {
    const saved = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
    return new Map(Object.entries(saved).filter(([, messages]) => Array.isArray(messages)));
  } catch { return new Map(); }
}

function persistBackups() {
  try {
    const tempFile = `${backupFile}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(Object.fromEntries(rooms), null, 2), 'utf8');
    fs.renameSync(tempFile, backupFile);
  } catch (error) { console.warn('Could not persist chat backup:', error.message); }
}

function roomMessages(room) {
  if (!rooms.has(room)) { rooms.set(room, starterMessages.map(message => ({ ...message }))); persistBackups(); }
  return rooms.get(room);
}

function writeInviteLink() {
  fs.writeFileSync(path.join(root, 'invite-link.txt'), `${PUBLIC_ORIGIN}/#invite=${inviteToken}\n`, 'utf8');
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const digest = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${digest}`;
}

function verifyPassword(password, encoded) {
  try {
    const [salt, expectedHex] = String(encoded).split(':');
    const actual = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
  } catch { return false; }
}

function hasValidInvite(req, url) {
  const supplied = req.headers['x-invite-token'] || url.searchParams.get('invite');
  return typeof supplied === 'string' && supplied.length === inviteToken.length && crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(inviteToken));
}

function sessionToken(req, url) {
  const authorization = req.headers.authorization || '';
  return authorization.startsWith('Bearer ') ? authorization.slice(7) : (req.headers['x-session-token'] || url.searchParams.get('session') || '');
}

function getSession(req, url) {
  const token = sessionToken(req, url);
  const session = sessions.get(token);
  if (!session || session.expiresAt < Date.now()) { sessions.delete(token); return null; }
  return session;
}

function clientKey(req) { return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim(); }
function withinRateLimit(store, key, max, windowMs) {
  const now = Date.now();
  const recent = (store.get(key) || []).filter(time => now - time < windowMs);
  if (recent.length >= max) { store.set(key, recent); return false; }
  recent.push(now); store.set(key, recent); return true;
}

const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self';",
  'X-Robots-Tag': 'noindex, nofollow'
};

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  res.end(data);
}

function broadcast(room, message) {
  const listeners = subscribers.get(room) || [];
  const packet = `data: ${JSON.stringify(message)}\n\n`;
  listeners.forEach(listener => listener.res.write(packet));
}

function roomPresence(room) { if (!presence.has(room)) presence.set(room, new Map()); return presence.get(room); }
function presenceSnapshot(room) {
  const now = Date.now();
  const roomState = roomPresence(room);
  return ['you', 'partner'].reduce((result, role) => {
    const state = roomState.get(role);
    result[role] = !state || state.connections < 1 ? { status: 'offline' } : { status: now - state.activeAt <= ACTIVE_WINDOW_MS ? 'active' : 'online' };
    return result;
  }, {});
}
function broadcastPresence(room) {
  const packet = `event: presence\ndata: ${JSON.stringify(presenceSnapshot(room))}\n\n`;
  (subscribers.get(room) || []).forEach(listener => listener.res.write(packet));
}
function markPresence(room, role) {
  const roomState = roomPresence(room);
  const state = roomState.get(role) || { connections: 0, activeAt: 0 };
  state.activeAt = Date.now();
  roomState.set(role, state);
  broadcastPresence(room);
}
function addPresenceConnection(room, role) {
  const roomState = roomPresence(room);
  const state = roomState.get(role) || { connections: 0, activeAt: 0 };
  state.connections += 1;
  state.activeAt = Date.now();
  roomState.set(role, state);
  broadcastPresence(room);
}
function removePresenceConnection(room, role) {
  const roomState = roomPresence(room);
  const state = roomState.get(role);
  if (state) { state.connections = Math.max(0, state.connections - 1); roomState.set(role, state); }
  broadcastPresence(room);
}

function bodyJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 10000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch (error) { reject(error); } });
    req.on('error', reject);
  });
}

function contentType(file) {
  return { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' }[path.extname(file)] || 'application/octet-stream';
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const room = (url.searchParams.get('room') || 'our-little-corner').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'our-little-corner';

  if (req.method === 'OPTIONS') { res.writeHead(204, { ...securityHeaders, 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Invite-Token, X-Session-Token' }); return res.end(); }
  if (req.method === 'HEAD') {
    if (url.pathname === '/api/health' || url.pathname === '/api/room' || url.pathname === '/api/events') {
      res.writeHead(200, { ...securityHeaders, 'Content-Type': url.pathname === '/api/events' ? 'text/event-stream; charset=utf-8' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end();
    }
  }
  if (req.method === 'GET' && url.pathname === '/api/health') return sendJson(res, 200, { ok: true, room });
  if (req.method === 'POST' && url.pathname === '/api/auth/access') {
    if (!hasValidInvite(req, url)) return sendJson(res, 401, { error: 'A valid private invite is required.' });
    if (!withinRateLimit(accessAttempts, clientKey(req), 10, 10 * 60 * 1000)) return sendJson(res, 429, { error: 'Too many password attempts. Try again later.' });
    try {
      const input = await bodyJson(req);
      const role = input.role === 'partner' ? 'partner' : 'you';
      const roomPassword = String(input.roomPassword || '');
      const personalPassword = String(input.personalPassword || '');
      if (roomPassword.length < 8 || personalPassword.length < 8) return sendJson(res, 400, { error: 'Both passwords must be at least 8 characters.' });
      if (!sharedPasswordHash) sharedPasswordHash = hashPassword(roomPassword);
      else if (!verifyPassword(roomPassword, sharedPasswordHash)) return sendJson(res, 401, { error: 'The shared room password is incorrect.' });
      if (personalPasswordHashes.has(role)) {
        if (!verifyPassword(personalPassword, personalPasswordHashes.get(role))) return sendJson(res, 401, { error: 'The personal password is incorrect for this side.' });
      } else personalPasswordHashes.set(role, hashPassword(personalPassword));
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, { role, expiresAt: Date.now() + 12 * 60 * 60 * 1000 });
      return sendJson(res, 200, { sessionToken: token, role });
    } catch { return sendJson(res, 400, { error: 'Invalid password request.' }); }
  }
  if (req.method === 'GET' && url.pathname === '/api/room') {
    if (!getSession(req, url)) return sendJson(res, 401, { error: 'A valid signed-in session is required.' });
    return sendJson(res, 200, { room, messages: roomMessages(room), presence: presenceSnapshot(room) });
  }
  if (req.method === 'GET' && url.pathname === '/api/backup') {
    if (!getSession(req, url)) return sendJson(res, 401, { error: 'A valid signed-in session is required.' });
    const data = JSON.stringify({ room, exportedAt: new Date().toISOString(), messages: roomMessages(room) }, null, 2);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="hushline-${room}-backup.json"`, 'Cache-Control': 'no-store' });
    return res.end(data);
  }
  if (req.method === 'GET' && url.pathname === '/api/events') {
    const session = getSession(req, url);
    if (!session) return sendJson(res, 401, { error: 'A valid signed-in session is required.' });
    res.writeHead(200, { ...securityHeaders, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
    res.write(': connected\n\n');
    if (!subscribers.has(room)) subscribers.set(room, []);
    const listener = { res, role: session.role };
    subscribers.get(room).push(listener);
    addPresenceConnection(room, session.role);
    res.write(`event: presence\ndata: ${JSON.stringify(presenceSnapshot(room))}\n\n`);
    const cleanup = () => { const list = subscribers.get(room) || []; subscribers.set(room, list.filter(item => item !== listener)); removePresenceConnection(room, session.role); };
    req.on('close', cleanup);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/presence') {
    const session = getSession(req, url);
    if (!session) return sendJson(res, 401, { error: 'A valid signed-in session is required.' });
    markPresence(room, session.role);
    res.writeHead(204, { ...securityHeaders, 'Cache-Control': 'no-store' });
    return res.end();
  }
  if (req.method === 'POST' && url.pathname === '/api/messages') {
    const session = getSession(req, url);
    if (!session) return sendJson(res, 401, { error: 'A valid signed-in session is required.' });
    if (!withinRateLimit(messageAttempts, sessionToken(req, url), 60, 60 * 1000)) return sendJson(res, 429, { error: 'Message limit reached. Try again in a minute.' });
    try {
      const input = await bodyJson(req);
      const text = String(input.text || '').trim().slice(0, 2000);
      if (!text) return sendJson(res, 400, { error: 'Message cannot be empty.' });
      const message = { id: crypto.randomUUID(), sender: session.role, text, time: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) };
      roomMessages(room).push(message);
      persistBackups();
      broadcast(room, message);
      return sendJson(res, 201, { message });
    } catch { return sendJson(res, 400, { error: 'Invalid message.' }); }
  }
  if (req.method === 'POST' && url.pathname === '/api/invite/regenerate') {
    if (!getSession(req, url)) return sendJson(res, 401, { error: 'A valid signed-in session is required.' });
    inviteToken = crypto.randomBytes(32).toString('hex');
    sessions.clear();
    subscribers.forEach(list => list.forEach(listener => listener.res.end()));
    subscribers.clear();
    writeInviteLink();
    return sendJson(res, 200, { link: `${PUBLIC_ORIGIN}/#invite=${inviteToken}`, token: inviteToken });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed.' });
  const requested = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = path.resolve(root, `.${requested}`);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return sendJson(res, 404, { error: 'Not found.' });
  res.writeHead(200, { ...securityHeaders, 'Content-Type': contentType(file), 'Cache-Control': 'no-cache' });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
});

writeInviteLink();
server.listen(PORT, HOST, () => {
  writeInviteLink();
  console.log(`Hushline is running at ${PUBLIC_ORIGIN}`);
  console.log(`Private invite link: ${PUBLIC_ORIGIN}/#invite=${inviteToken}`);
});

