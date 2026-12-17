const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 4173;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_ORIGIN = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
const root = __dirname;
const rooms = new Map();
const subscribers = new Map();
let inviteToken = process.env.INVITE_TOKEN || crypto.randomBytes(32).toString('hex');

const starterMessages = [
  { id: 'starter-1', sender: 'partner', text: 'Hey you ♡ I made us a little corner of the internet.', time: '9:41 PM' },
  { id: 'starter-2', sender: 'you', text: 'It feels like our own tiny universe already.', time: '9:42 PM', reaction: '♡' },
  { id: 'starter-3', sender: 'partner', text: 'That’s exactly what I wanted. No noise, just us.', time: '9:43 PM' }
];

function roomMessages(room) {
  if (!rooms.has(room)) rooms.set(room, starterMessages.map(message => ({ ...message })));
  return rooms.get(room);
}

function writeInviteLink() {
  fs.writeFileSync(path.join(root, 'invite-link.txt'), `${PUBLIC_ORIGIN}/#invite=${inviteToken}\n`, 'utf8');
}

function isAuthorized(req, url) {
  const supplied = req.headers['x-invite-token'] || url.searchParams.get('invite');
  return typeof supplied === 'string' && supplied.length === inviteToken.length && crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(inviteToken));
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  res.end(data);
}

function broadcast(room, message) {
  const listeners = subscribers.get(room) || [];
  const packet = `data: ${JSON.stringify(message)}\n\n`;
  listeners.forEach(res => res.write(packet));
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

  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' }); return res.end(); }
  if (req.method === 'HEAD') {
    if (url.pathname === '/api/health' || url.pathname === '/api/room' || url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': url.pathname === '/api/events' ? 'text/event-stream; charset=utf-8' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end();
    }
  }
  if (req.method === 'GET' && url.pathname === '/api/health') return sendJson(res, 200, { ok: true, room });
  if (req.method === 'GET' && url.pathname === '/api/room') {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: 'A valid private invite is required.' });
    return sendJson(res, 200, { room, messages: roomMessages(room) });
  }
  if (req.method === 'GET' && url.pathname === '/api/events') {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: 'A valid private invite is required.' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
    res.write(': connected\n\n');
    if (!subscribers.has(room)) subscribers.set(room, []);
    subscribers.get(room).push(res);
    const cleanup = () => { const list = subscribers.get(room) || []; subscribers.set(room, list.filter(listener => listener !== res)); };
    req.on('close', cleanup);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/messages') {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: 'A valid private invite is required.' });
    try {
      const input = await bodyJson(req);
      const text = String(input.text || '').trim().slice(0, 2000);
      if (!text) return sendJson(res, 400, { error: 'Message cannot be empty.' });
      const sender = input.sender === 'partner' ? 'partner' : 'you';
      const message = { id: crypto.randomUUID(), sender, text, time: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) };
      roomMessages(room).push(message);
      broadcast(room, message);
      return sendJson(res, 201, { message });
    } catch { return sendJson(res, 400, { error: 'Invalid message.' }); }
  }
  if (req.method === 'POST' && url.pathname === '/api/invite/regenerate') {
    if (!isAuthorized(req, url)) return sendJson(res, 401, { error: 'A valid private invite is required.' });
    inviteToken = crypto.randomBytes(32).toString('hex');
    subscribers.forEach(list => list.forEach(listener => listener.end()));
    subscribers.clear();
    writeInviteLink();
    return sendJson(res, 200, { link: `${PUBLIC_ORIGIN}/#invite=${inviteToken}`, token: inviteToken });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed.' });
  const requested = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = path.resolve(root, `.${requested}`);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return sendJson(res, 404, { error: 'Not found.' });
  res.writeHead(200, { 'Content-Type': contentType(file), 'Cache-Control': 'no-cache' });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
});

writeInviteLink();
server.listen(PORT, HOST, () => {
  writeInviteLink();
  console.log(`Hushline is running at ${PUBLIC_ORIGIN}`);
  console.log(`Private invite link: ${PUBLIC_ORIGIN}/#invite=${inviteToken}`);
});

