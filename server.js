// Reef Rally server: sends the game to browsers and passes live positions between players.
// Nothing is stored. Lobbies vanish when everyone leaves.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const FILES = { '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/engine.js': ['engine.js', 'text/javascript'], '/app.js': ['app.js', 'text/javascript'], '/online.js': ['online.js', 'text/javascript'] };
const MAX_PLAYERS = 200, MAX_IN_LOBBY = 12;

const server = http.createServer((req, res) => {
  const f = FILES[req.url.split('?')[0]];
  if (!f) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': f[1] + '; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(path.join(__dirname, 'public', f[0])).pipe(res);
});

const rooms = new Map(); // room name -> Map(player id -> { ws, p: what that player shows others })
const say = (ws, m) => { if (ws.readyState === 1 && ws.bufferedAmount < 1e6) ws.send(JSON.stringify(m)); };
function exit(ws, name) {
  const r = rooms.get(name); if (!r || !r.delete(ws.id)) return; ws.rooms.delete(name);
  for (const o of r.values()) say(o.ws, { n: name, id: ws.id, bye: 1 });
  if (!r.size) rooms.delete(name);
}

const wss = new WebSocketServer({ server, path: '/live', maxPayload: 8192 });
wss.on('connection', ws => {
  if (wss.clients.size > MAX_PLAYERS) return ws.close(1013, 'Server full');
  ws.id = crypto.randomBytes(8).toString('hex'); ws.rooms = new Set(); ws.alive = true; ws.budget = 120; ws.at = Date.now();
  say(ws, { hello: ws.id });
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('message', raw => {
    const now = Date.now(); ws.budget = Math.min(120, ws.budget + (now - ws.at) * .06); ws.at = now; if (--ws.budget < 0) return; // about 60 messages a second
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m && typeof m.ping === 'number') return say(ws, { pong: m.ping, now: Date.now() }); // lets browsers agree on one clock
    if (!m || typeof m.n !== 'string' || !/^(all|race-[a-z0-9]{4})$/.test(m.n)) return;
    if (m.bye) return exit(ws, m.n);
    if (!m.p || typeof m.p !== 'object' || Array.isArray(m.p)) return;
    let r = rooms.get(m.n);
    if (!r?.has(ws.id)) {
      if (m.n !== 'all' && (ws.rooms.size > 3 || (r && r.size >= MAX_IN_LOBBY))) return say(ws, { n: m.n, full: 1 });
      if (!r) rooms.set(m.n, r = new Map());
      ws.rooms.add(m.n); say(ws, { n: m.n, all: [...r].map(([id, o]) => [id, o.p]) });
    }
    r.set(ws.id, { ws, p: m.p });
    for (const [id, o] of r) if (id !== ws.id) say(o.ws, { n: m.n, id: ws.id, p: m.p });
  });
  ws.on('close', () => { for (const n of [...ws.rooms]) exit(ws, n); });
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); } }, 25000);
server.listen(PORT, () => console.log('Reef Rally is running on port ' + PORT));
