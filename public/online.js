/* Connects the game to server.js. It offers the same "room" calls the game already uses. */
{
  let ws, me = null, up = false, wait = 500; const rooms = new Map(), conn = new Set();
  /* the server's clock, so a race starts at one moment for everyone. The quickest of the recent replies is the most accurate. */
  let off = null, clock = [];
  const ping = () => { if (up && ws.readyState === 1) ws.send(JSON.stringify({ ping: performance.now() })); };
  const pong = m => { const t = performance.now(), trip = t - m.ping; clock = [...clock, { trip, off: m.now + trip / 2 - t }].slice(-8); off = clock.reduce((a, b) => b.trip < a.trip ? b : a).off; };
  setInterval(ping, 15000);
  const send = m => { if (up && ws.readyState === 1) ws.send(JSON.stringify(m)); };
  const peer = (id, presence) => ({ peer: id, kind: 'viewer', isMe: id === me, sameTab: id === me, presence });
  function make(name) {
    if (rooms.has(name)) return rooms.get(name);
    let mine = {}, snap = [], timer = 0, drawn = 0, open = true; const others = new Map(), subs = new Set(), fails = new Set();
    const fire = () => { snap = [...(me ? [peer(me, mine)] : []), ...others.values()]; if (!drawn) drawn = setTimeout(() => { drawn = 0; if (open) subs.forEach(f => f({ peers: snap })); }, 8); };
    const push = () => { if (!timer) timer = setTimeout(() => { timer = 0; if (open) send({ n: name, p: mine }); }, 33); };
    const room = {
      name, now: () => off === null ? null : performance.now() + off, peers: () => snap, connected: () => up,
      presence(patch) { const next = { ...mine }; for (const k in patch) if (patch[k] === null) delete next[k]; else next[k] = patch[k]; mine = JSON.parse(JSON.stringify(next)); fire(); push(); return Promise.resolve(); },
      onPeers(f, bad) { subs.add(f); if (bad) fails.add(bad); fire(); return () => subs.delete(f); },
      onConnection(f) { conn.add(f); setTimeout(() => f(up)); return () => conn.delete(f); },
      leave() { open = false; rooms.delete(name); send({ n: name, bye: 1 }); return Promise.resolve(); },
      join: async n => { if (!up) throw { code: 'upstream_error' }; return make(n); },
      _get(m) { if (m.full) { rooms.delete(name); open = false; fails.forEach(f => f({ code: 'limit_reached' })); return; } if (m.all) { others.clear(); m.all.forEach(([id, p]) => others.set(id, peer(id, p))); } else if (m.bye) others.delete(m.id); else others.set(m.id, peer(m.id, m.p)); fire(); },
      _back() { others.clear(); fire(); push(); }
    };
    rooms.set(name, room); fire(); push(); return room;
  }
  function connect() {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/live');
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.pong !== undefined) pong({ ping: m.pong, now: m.now }); else if (m.hello) { me = m.hello; up = true; wait = 500; rooms.forEach(r => r._back()); conn.forEach(f => f(true)); clock = []; for (let i = 0; i < 5; i++) setTimeout(ping, i * 200); } else rooms.get(m.n)?._get(m); };
    ws.onclose = () => { if (up) { up = false; conn.forEach(f => f(false)); } setTimeout(connect, wait); wait = Math.min(8000, wait * 2); };
  }
  connect(); const lobby = make('all'); window.claude = { use: async n => n === 'room' ? lobby : null };
}
