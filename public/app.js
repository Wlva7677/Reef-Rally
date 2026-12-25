/* Reef Rally app: menus, controls, race display, sound, and lobbies.
   Online play uses only the page's live "room": every player publishes their own state,
   a lobby is a named room, and whoever hosts it publishes the settings. Nothing is stored. */
{
const PAGE = location.origin + '/';          // this page's own address, for invite links
const $ = id => document.getElementById(id);
const h = (tag, p = {}, ...kids) => { const e = document.createElement(tag); for (const k in p) k === 'on' ? e.addEventListener('click', p[k]) : k in e ? e[k] = p[k] : e.setAttribute(k, p[k]); e.append(...kids.filter(x => x != null)); return e; };
const chip = c => { const e = h('span', { className: 'chip' }); e.style.background = COLORS[c]; return e; };
const fmt = ms => { const s = ms / 1000; return Math.floor(s / 60) + ':' + (s % 60).toFixed(2).padStart(5, '0'); };
const nth = n => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('reef.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('reef.' + k, JSON.stringify(v)); } catch {} } };
const int = (v, lo, hi, d) => Number.isInteger(v) ? clamp(v, lo, hi) : d;
const str = (v, n, d) => typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : d;
const touch = matchMedia('(pointer:coarse)').matches;

const me = { nick: str(store.get('nick'), 14, 'Driver ' + (10 + Math.floor(Math.random() * 89))), color: int(store.get('color'), 0, 7, 0), body: int(store.get('body'), 0, 2, 0) };
const base = () => ({ name: '', track: 0, laps: 3, bots: 3, skill: 1, open: true, phase: 'lobby', rid: null, grid: [], res: [] });
let local = { ...base(), ...store.get('local', {}), res: [], phase: 'lobby', grid: [] };
let screen = 'home', playing = null;        // screen: home | solo | duo | online ; playing: null | solo | duo | online

/* ---------- sound ---------- */
const Snd = { ctx: null, on: store.get('snd', true),
  boot() { if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; } try { const C = window.AudioContext || window.webkitAudioContext, x = this.ctx = new C(); this.out = x.createGain(); this.out.gain.value = this.on ? .5 : 0; this.out.connect(x.destination);
    this.o1 = x.createOscillator(); this.o2 = x.createOscillator(); this.o1.type = 'sawtooth'; this.o2.type = 'square'; this.f = x.createBiquadFilter(); this.f.type = 'lowpass'; this.eg = x.createGain(); this.eg.gain.value = 0; this.o1.connect(this.f); this.o2.connect(this.f); this.f.connect(this.eg); this.eg.connect(this.out); this.o1.start(); this.o2.start();
    const b = x.createBuffer(1, x.sampleRate, x.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; const n = x.createBufferSource(); n.buffer = b; n.loop = true; this.nf = x.createBiquadFilter(); this.nf.type = 'bandpass'; this.ng = x.createGain(); this.ng.gain.value = 0; n.connect(this.nf); this.nf.connect(this.ng); this.ng.connect(this.out); n.start(); } catch { this.ctx = null; } },
  engine(c) { if (!this.ctx) return; const t = this.ctx.currentTime, v = c && !E.paused ? Math.abs(c.v) : -1, set = (p, x) => p.setTargetAtTime(x, t, .05); if (v < 0) { set(this.eg.gain, 0); set(this.ng.gain, 0); return; }
    const f = 48 + (v % 22) * 3.4 + v * .9; set(this.o1.frequency, f); set(this.o2.frequency, f * .5); set(this.f.frequency, 300 + v * 14); set(this.eg.gain, .16); set(this.nf.frequency, c.boosting ? 900 : 2400); set(this.ng.gain, c.boosting ? .3 : c.drifting ? .14 : 0); },
  beep(f, d = .15, g = .3, ty = 'triangle') { if (!this.ctx) return; const t = this.ctx.currentTime, o = this.ctx.createOscillator(), a = this.ctx.createGain(); o.type = ty; o.frequency.value = f; a.gain.setValueAtTime(g, t); a.gain.exponentialRampToValueAtTime(.001, t + d); o.connect(a); a.connect(this.out); o.start(t); o.stop(t + d); },
  toggle() { this.on = !this.on; store.set('snd', this.on); if (this.ctx) this.out.gain.value = this.on ? .5 : 0; $('mute').textContent = this.on ? 'Sound on' : 'Sound off'; } };

/* ---------- controls ---------- */
const down = new Set(), pads = {};
const K = (...k) => k.some(x => down.has(x)) ? 1 : 0;
E.input = kind => {
  if (playing === 'duo') return kind === 'p2'
    ? { s: K('ArrowLeft') - K('ArrowRight'), g: K('ArrowUp'), b: K('ArrowDown'), d: K('Slash', 'Period'), n: K('Enter', 'NumpadEnter') }
    : { s: K('KeyA') - K('KeyD'), g: K('KeyW'), b: K('KeyS'), d: K('Space'), n: K('KeyE') };
  const b = K('ArrowDown', 'KeyS') || (pads.b ? 1 : 0);
  return { s: clamp(K('ArrowLeft', 'KeyA') - K('ArrowRight', 'KeyD') + (pads.l ? 1 : 0) - (pads.r ? 1 : 0), -1, 1), g: K('ArrowUp', 'KeyW') || (touch && !b ? 1 : 0), b, d: K('Space') || pads.d, n: K('KeyE', 'Enter', 'ShiftLeft', 'ShiftRight') || pads.n };
};
addEventListener('keydown', e => {
  if (!playing || !$('ask').hidden) { if (e.code === 'Escape' && playing) closeAsk(); return; }
  if (e.code === 'Escape' || e.code === 'KeyP') { menuAsk(); return; } if (e.code === 'KeyM' && !e.repeat) Snd.toggle();
  if (/^(Arrow|Space|Enter|Slash|Key[WASDE]$)/.test(e.code) && !e.ctrlKey && !e.metaKey) e.preventDefault(); down.add(e.code);
});
addEventListener('keyup', e => down.delete(e.code)); addEventListener('blur', () => down.clear()); addEventListener('pointerdown', () => Snd.boot(), true);
for (const b of $('pad').querySelectorAll('button')) { const k = b.dataset.k, off = () => { pads[k] = 0; b.classList.remove('on'); }; b.addEventListener('pointerdown', e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch {} pads[k] = 1; b.classList.add('on'); }); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, off); b.addEventListener('contextmenu', e => e.preventDefault()); }

/* ---------- race display ---------- */
let huds = [];
function makeHuds() {
  $('hud').replaceChildren(); $('hud').classList.toggle('touch', touch);
  huds = E.views.map(v => { const q = { el: h('div', { className: 'v' }), pos: h('div', { className: 'pos' }), n: h('span'), of: h('small'), lap: h('span', { className: 'lap' }), tm: h('div', { className: 'tm' }), map: h('canvas', { className: 'map', width: 260, height: 260 }), sp: h('b'), bar: h('u'), msg: h('div', { className: 'msg' }), mt: h('span'), ms: h('small'), rk: h('ul', { className: 'rk' }), v, flash: 0 };
    q.pos.append(q.n, q.of, q.lap); q.msg.append(q.mt, q.ms); q.el.append(q.pos, q.tm, q.map, h('div', { className: 'sp' }, q.sp, ' km/h', h('i', {}, q.bar)), q.msg); if (playing !== 'duo') q.el.append(q.rk); $('hud').append(q.el); return q; });
}
const put = (e, t) => { if (e.textContent !== t) e.textContent = t; };
let hudT = 0;
function drawHuds(now) {
  const slow = now - hudT > 100; if (slow) hudT = now; const rk = slow ? ranking() : null, total = rk?.length;
  for (const q of huds) { const c = q.v.car, [x, y, w, hh] = q.v.rect; q.el.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${hh}px`;
    put(q.sp, String(Math.round(Math.abs(c.v) * 3.8))); q.bar.style.transform = `scaleX(${c.fuel.toFixed(3)})`;
    let t = '', s = '';
    if (E.mode === 'count') { t = E.t > -3 ? String(Math.ceil(-E.t)) : ''; s = E.world.path && TRACKS[E.track].name; }
    else if (c.ft) { t = nth(c.place || 1); s = fmt(c.ft) + (playing === 'online' ? ' · waiting for the others' : ''); }
    else if (E.t < .9) t = 'Go!';
    else if (Math.cos(c.m - E.world.path.P[c.i].t) < -.3 && c.v > 6) t = 'Wrong way';
    else if (now < q.flash) { t = q.ft; s = q.fs; }
    put(q.mt, t); put(q.ms, s);
    if (!slow) continue;
    const i = rk.indexOf(c) + 1; c.place = c.ft ? c.place || i : i; const o = nth(i); put(q.n, o); put(q.of, ' / ' + total); put(q.lap, 'Lap ' + clamp(c.lap + 1, 1, E.laps) + ' of ' + E.laps);
    put(q.tm, E.mode === 'count' ? '0:00.00' : fmt(c.ft || E.t * 1000));
    if (playing !== 'duo') q.rk.replaceChildren(...rk.map((r, j) => h('li', { className: r === c ? 'me' : '' }, String(j + 1), chip(r.color), r.name)));
    drawMap(q.map, c);
  }
  if (E.mode === 'count' && E.t > -3 && Math.ceil(-E.t) < E.beep) { E.beep = Math.ceil(-E.t); if (E.beep > 0) Snd.beep(440, .18); }
}
function drawMap(cv, c) {
  const x = cv.getContext('2d'), { P } = E.world.path, s = 260 / 600, X = p => 130 - p.x * s, Y = p => 130 - p.z * s; x.clearRect(0, 0, 260, 260); x.lineJoin = 'round';
  const path = () => { x.beginPath(); for (let i = 0; i < P.length; i += 3) x.lineTo(X(P[i]), Y(P[i])); x.closePath(); }; x.strokeStyle = 'rgba(8,42,56,.85)'; x.lineWidth = 17; path(); x.stroke(); x.strokeStyle = '#fff'; x.lineWidth = 9; path(); x.stroke();
  for (const o of [...E.cars].sort((a, b) => (a === c) - (b === c))) if (!o.gone) { x.beginPath(); x.arc(X(o), Y(o), o === c ? 12 : 8, 0, 7); x.fillStyle = COLORS[o.color]; x.fill(); x.lineWidth = 3; x.strokeStyle = '#0b3140'; x.stroke(); }
}
E.on = {
  go: () => Snd.beep(880, .5), pad: () => Snd.beep(660, .25, .2, 'square'), bump: f => { if (performance.now() - (E.bt || 0) > 160) { E.bt = performance.now(); Snd.beep(80, .12, .3 * Math.min(1, f + .3), 'square'); } },
  lap(c, t) { const q = huds.find(u => u.v.car === c), key = 'best' + E.track, old = store.get(key, 0), ms = Math.round(t * 1000); if (c.kind === 'me' && (!old || ms < old)) store.set(key, ms); if (q && c.lap < E.laps) { q.ft = c.lap === E.laps - 1 ? 'Final lap' : 'Lap ' + (c.lap + 1); q.fs = fmt(ms) + (c.kind === 'me' && old && ms < old ? ' · your best lap yet' : ''); q.flash = performance.now() + 1700; Snd.beep(740, .2); } },
  finish(c) { c.place = ranking().indexOf(c) + 1; if (c.kind === 'bot') return; [523, 659, 784].forEach((f, i) => setTimeout(() => Snd.beep(f, .3), i * 130)); if (playing !== 'online' && !E.cars.some(q => (q.kind === 'me' || q.kind === 'p2') && !q.ft)) { const run = E.cars; setTimeout(() => { if (E.cars === run && playing) finishLocal(); }, 2600); } },
};

/* ---------- starting and ending races ---------- */
const cam = () => new THREE.PerspectiveCamera(60, 1, .6, 2400);
const view = c => ({ car: c, cam: cam(), rect: [0, 0, 1, 1] });
function bots(n, used) { const free = [0, 1, 2, 3, 4, 5, 6, 7].filter(c => !used.includes(c)); return BOTS.slice(0, n).map((name, i) => ({ id: 'b' + i, name, color: free[i % (free.length || 1)] ?? i, body: (i + 1) % 3, kind: 'bot' })); }
function showPlay(on) { $('menu').hidden = on; $('hud').hidden = $('bar').hidden = !on; $('pad').hidden = !(on && touch); down.clear(); closeAsk(); if (on) document.activeElement?.blur(); $('quit').textContent = playing === 'online' ? 'Leave race' : 'Pause'; }
function attract() {
  playing = null; const k = cfgNow()?.track ?? local.track; E.simBots = true;
  startRace({ track: k, laps: 999, attract: true, grid: [...bots(3, [me.color]), { id: 'you', name: me.nick, color: me.color, body: me.body, kind: 'me' }] }); E.views = [view(E.cars[3])]; showPlay(false);
}
function startLocal() {
  playing = screen; const two = screen === 'duo', a = [{ id: 'me', name: me.nick, color: me.color, body: me.body, kind: 'me' }]; if (two) a.push({ id: 'p2', name: 'Player 2', color: (me.color + 2) % 8, body: (me.body + 1) % 3, kind: 'p2' });
  E.simBots = true; startRace({ track: local.track, laps: local.laps, skill: local.skill, grid: [...bots(local.bots, a.map(q => q.color)), ...a] });
  E.views = E.cars.filter(c => c.kind !== 'bot').map(view); makeHuds(); showPlay(true);
}
const results = () => ranking().map(c => ({ n: c.name, t: c.ft, c: c.color }));
function finishLocal() { local.res = results(); attract(); paint(); $('side').scrollTop = 0; }

/* ---------- dialogs ---------- */
function ask(title, ...bs) { $('askt').textContent = title; bs.forEach(([t, f], i) => { const b = $('ask' + (i + 1)); b.hidden = !t; b.textContent = t || ''; b.onclick = () => { closeAsk(); f?.(); }; }); for (let i = bs.length; i < 3; i++) $('ask' + (i + 1)).hidden = true; $('ask').hidden = false; $('ask1').focus(); }
function closeAsk() { $('ask').hidden = true; E.paused = false; }
function menuAsk() { if (playing === 'online') ask('Leave this race?', ['Keep racing'], ['Leave the lobby', () => { leave(); }]); else { ask('Paused', ['Keep racing'], ['Start again', startLocal], ['Quit race', () => { local.res = []; attract(); paint(); }]); E.paused = true; } }
let toastT; function toast(text, ...acts) { const t = $('toast'); t.replaceChildren(h('span', {}, text), ...acts.map(([n, f]) => h('button', { on() { t.hidden = true; f(); } }, n))); t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, acts.length ? 20000 : 5000); }

/* ---------- online: who is here, and lobbies ---------- */
const N = { room: null, state: 'wait', r: null, code: '', cfg: null, ep: 0, host: false, t0: 0, seen: 0, link: false, rdy: false, inv: [], said: new Set(), busy: false, rid: null };
const CODE = /^[a-z0-9]{4}$/;
const people = r => (r ? r.peers() : []).filter(p => p.kind === 'viewer');
const myPeer = () => people(N.room).find(p => p.sameTab)?.peer;
const cfgNow = () => screen === 'online' ? N.cfg : local;
const person = p => ({ peer: p.peer, me: p.sameTab, nick: str(p.presence.nick, 14, 'Driver'), color: int(p.presence.col, 0, 7, 0), body: int(p.presence.body, 0, 2, 0), t: Number(p.presence.t) || 9e15, rdy: !!p.presence.rdy, host: !!p.presence.h });
const crew = () => people(N.r).filter(p => p.presence.t).map(person).sort((a, b) => b.host - a.host || a.t - b.t || (a.peer < b.peer ? -1 : 1));
function clean(c) { // settings come from another player's page, so check every field
  if (!c || typeof c !== 'object') return null; const b = base();
  return { name: str(c.name, 24, 'Race lobby'), track: int(c.track, 0, TRACKS.length - 1, 0), laps: int(c.laps, 1, 7, 3), bots: int(c.bots, 0, 7, b.bots), skill: int(c.skill, 0, 2, 1), open: c.open !== false, phase: c.phase === 'race' ? 'race' : 'lobby', rid: str(c.rid, 12, null), at: Number.isFinite(c.at) ? c.at : 0,
    grid: Array.isArray(c.grid) ? c.grid.filter(g => typeof g === 'string').slice(0, 8) : [], res: Array.isArray(c.res) ? c.res.slice(0, 8).map(r => ({ n: str(r?.n, 14, 'Driver'), t: Number(r?.t) || 0, c: int(r?.c, 0, 7, 0) })) : [] };
}
const quiet = p => p?.catch?.(() => {});
let said = '';
function announce() { // what everyone on the page can see about me
  if (!N.room) return; const c = N.cfg, m = { nick: me.nick, in: !!N.r, lob: N.r && N.host && c?.open ? { c: N.code, n: c.name, tr: c.track, l: c.laps, k: crew().length || 1, ph: c.phase } : null, inv: N.r && N.inv.length ? { c: N.code, n: c?.name || '', to: N.inv.slice(-12) } : null };
  const j = JSON.stringify(m); if (j !== said) { said = j; quiet(N.room.presence(m)); }
}
function myCard(x = {}) { if (N.r) quiet(N.r.presence({ nick: me.nick, col: me.color, body: me.body, ...x })); }
function setCfg(p) { if (!N.host) return; N.cfg = { ...N.cfg, ...p }; onCfg(); quiet(N.r.presence({ h: 1, ep: N.ep, cfg: N.cfg })); announce(); paint(); }
async function join(code, { create = false, link = false } = {}) {
  code = code.toLowerCase(); if (!N.room) return toast('Online play isn’t connected.'); if (!CODE.test(code)) return toast('Lobby codes have 4 letters or numbers.'); if (N.busy || (N.r && N.code === code)) return;
  if (N.r) leave(); N.busy = true; paint(); let r; try { r = await N.room.join('race-' + code); } catch (e) { N.busy = false; paint(); return toast(e?.code === 'not_permitted' ? 'You can’t join that lobby.' : 'Couldn’t reach that lobby. Try again.'); }
  Object.assign(N, { busy: false, r, code, host: create, ep: create ? 1 : 0, cfg: create ? { ...base(), name: me.nick + '’s lobby' } : null, t0: Date.now(), seen: Date.now(), link, rdy: false, inv: [], rid: null });
  screen = 'online'; quiet(r.presence({ t: N.t0, rdy: false, nick: me.nick, col: me.color, body: me.body, ...(create ? { h: 1, ep: 1, cfg: N.cfg } : {}) }));
  r.onPeers(() => { if (N.r === r) onRoom(); }, () => { if (N.r === r) { leave(); toast('The connection to that lobby ended.'); } });
  try { if (location.hash !== '#race-' + code) history.replaceState(null, '', '#race-' + code); } catch {}
  announce(); attract(); paint();
}
function leave() { const r = N.r; N.r = null; N.cfg = null; N.host = false; N.inv = []; if (r) quiet(r.leave()); try { history.replaceState(null, '', '#'); } catch {} screen = 'home'; announce(); attract(); paint(); }
function onRoom() { tick(); if (playing === 'online') syncCars(); paint(); }
/* who hosts: the highest epoch wins; if the host is gone the longest-present player takes over */
function tick() {
  if (!N.r) return; const ps = people(N.r), mine = myPeer(), now = Date.now();
  const hs = ps.filter(p => p.presence.h && p.presence.cfg).sort((a, b) => (Number(b.presence.ep) || 0) - (Number(a.presence.ep) || 0) || (a.peer < b.peer ? -1 : 1))[0];
  if (hs) { N.seen = now; N.ep = Number(hs.presence.ep) || 0; if (hs.sameTab) N.host = true; else { if (N.host) { N.host = false; quiet(N.r.presence({ h: null, ep: null, cfg: null })); } if (hs.presence.cfg !== N.raw) { N.raw = hs.presence.cfg; N.cfg = clean(hs.presence.cfg); onCfg(); } }
    const c = crew(); if (c.length > 8 && c.findIndex(q => q.me) >= 8) { leave(); toast('That lobby is full.'); return; } }
  else if (now - N.seen > (N.cfg ? 2500 : 4500) && N.room.connected()) {
    if (!N.cfg && !N.link) { leave(); toast('No lobby has that code right now.'); return; }
    const g = N.cfg?.phase === 'race' ? N.cfg.grid : [], first = crew().sort((a, b) => g.includes(b.peer) - g.includes(a.peer) || a.t - b.t || (a.peer < b.peer ? -1 : 1))[0];
    if (first?.me) { const had = N.cfg; N.host = true; N.ep++; N.cfg = had || { ...base(), name: me.nick + '’s lobby' }; if (had?.phase === 'race' && playing !== 'online') N.cfg.phase = 'lobby'; if (playing === 'online') { E.simBots = true; E.cars.filter(c => c.kind === 'bot').forEach(takeOver); } setCfg({}); toast(had ? 'The host left, so you’re hosting now.' : 'You’re first here, so you’re the host.'); }
  }
  if (N.host && N.cfg.phase === 'race') {
    if (playing !== 'online') return setCfg({ phase: 'lobby', grid: [] });
    const hu = E.cars.filter(c => !c.gone && c.kind !== 'bot'), done = hu.filter(c => c.ft); if (done.length && !N.end) N.end = now;
    if (!hu.length || (N.end && (now - N.end > 40000 || (done.length === hu.length && now - Math.max(N.last || 0, N.end) > 4000)))) setCfg({ phase: 'lobby', grid: [], res: results() }); if (done.length !== N.dn) { N.dn = done.length; N.last = now; }
  }
}
function onCfg() {
  const c = N.cfg, mine = myPeer(); if (!c) return;
  if (c.phase === 'race' && c.rid !== N.rid && c.grid.includes(mine)) { N.rid = c.rid; N.end = N.last = N.dn = 0; N.rdy = false; beginOnline(c, mine); }
  else if (c.phase === 'lobby' && playing === 'online') { attract(); $('side').scrollTop = 0; paint(); }
  else if (!playing && E.track !== c.track) attract();
}
/* seconds since this race's shared start, or null to fall back to this page's own countdown */
const raceClock = () => { const now = playing === 'online' && N.at ? N.room.now() : null; return now === null ? null : (now - N.at) / 1000; };
function beginOnline(c, mine) {
  const now = N.room.now(); N.at = now !== null && c.at && c.at - now < 10000 ? c.at : 0; // ignore a start time that is missing or far off
  const cr = Object.fromEntries(crew().map(p => [p.peer, p])), used = Object.values(cr).map(p => p.color), bt = bots(7, used);
  const grid = c.grid.map(id => /^b\d$/.test(id) ? bt[+id[1]] : id === mine ? { id, name: me.nick, color: me.color, body: me.body, kind: 'me' } : { id, name: cr[id]?.nick || 'Driver', color: cr[id]?.color || 0, body: cr[id]?.body || 0, kind: 'remote' }).filter(Boolean);
  playing = 'online'; E.simBots = N.host; myCard({ rdy: false, g: null, b: null }); startRace({ track: c.track, laps: c.laps, skill: c.skill, grid }); E.views = [view(E.cars.find(q => q.id === mine))]; makeHuds(); showPlay(true); syncCars();
}
const okS = s => Array.isArray(s) && s.length === 7 && s.every(Number.isFinite);
function syncCars() {
  const by = new Map(people(N.r).map(p => [p.peer, p])); E.simBots = N.host;
  for (const c of E.cars) { if (c.kind !== 'remote') continue; const p = by.get(c.id); c.gone = !p; const g = p?.presence.g; if (g && g !== c.raw && g.r === N.rid && okS(g.s)) { c.raw = g; netCar(c, g.s, Number(g.ft) || 0); } }
  if (!N.host) for (const p of by.values()) { const b = p.presence.b; if (!p.presence.h || !b || b === N.rb || b.r !== N.rid || !Array.isArray(b.a)) continue; N.rb = b; for (const q of b.a) { const c = E.cars.find(z => z.kind === 'bot' && z.id === q?.[0]); if (c && okS(q[1])) netCar(c, q[1], Number(q[2]) || 0); } }
}
let sent = 0;
function publish(now) {
  if (playing !== 'online' || !N.r || now - sent < 66 || E.mode === 'count') return; sent = now; const c = E.views[0].car, m = { g: { r: N.rid, s: packCar(c), ft: c.ft } };
  if (N.host) { const b = E.cars.filter(q => q.kind === 'bot'); if (b.length) m.b = { r: N.rid, a: b.map(q => [q.id, packCar(q), q.ft]) }; } quiet(N.r.presence(m));
}
function startOnline() { const hu = crew().slice(0, 8).map(p => p.peer), g = [...hu, ...BOTS.slice(0, Math.min(N.cfg.bots, 8 - hu.length)).map((_, i) => 'b' + i)]; for (let i = g.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [g[i], g[j]] = [g[j], g[i]]; } const now = N.room.now(); setCfg({ phase: 'race', at: now === null ? 0 : Math.round(now + 4000), rid: Math.random().toString(36).slice(2, 10), grid: g, res: [] }); }
function onGlobal() {
  const mine = myPeer(); for (const p of people(N.room)) { const v = p.presence.inv; if (p.sameTab || !v || !Array.isArray(v.to) || !v.to.includes(mine) || !CODE.test(v.c) || N.code === v.c && N.r) continue; const key = p.peer + v.c; if (N.said.has(key) || playing) continue; N.said.add(key); toast(str(p.presence.nick, 14, 'Someone') + ' invited you to ' + str(v.n, 24, 'a race'), ['Join', () => join(v.c)], ['Not now', () => {}]); Snd.beep(660, .3); }
  paint();
}
async function connect() {
  let room = null; try { room = await window.claude?.use?.('room'); } catch {} if (!room) { N.state = 'off'; return paint(); }
  N.room = room; const dead = () => { N.state = 'off'; if (N.r) leave(); N.room = null; paint(); }; let lost;
  room.onPeers(onGlobal, dead); room.onConnection(c => { clearTimeout(lost); if (c) { const first = N.state !== 'on'; N.state = 'on'; if (first) { announce(); fromHash(); } paint(); } else lost = setTimeout(() => { N.state = 'wait'; paint(); }, 2000); });
}
function fromHash() { const m = /^#race-([a-z0-9]{4})$/i.exec(location.hash); if (m && N.state === 'on') join(m[1], { link: true }); }
addEventListener('hashchange', fromHash);

/* ---------- menus ---------- */
const sig = {}; const redo = (id, data, kids) => { const j = JSON.stringify(data); if (sig[id] === j) return; sig[id] = j; const f = document.activeElement?.dataset?.f; $(id).replaceChildren(...kids()); if (f) $(id).querySelector(`[data-f="${f}"]`)?.focus(); };
const seg = (key, label, opts, cur, on, dis) => h('div', { className: 'list', style: 'gap:4px' }, h('span', { className: 'note' }, label), h('div', { className: 'seg', role: 'group', 'aria-label': label }, ...opts.map(([v, t]) => { const b = h('button', { type: 'button', disabled: dis && v !== cur, on: () => { if (!dis) on(v); } }, t); b.setAttribute('aria-pressed', v === cur); b.dataset.f = key + v; return b; })));
function paint() {
  const online = screen === 'online', c = cfgNow(), home = screen === 'home'; $('home').hidden = !home; $('lobby').hidden = home;
  if (home) {
    const others = people(N.room).filter(p => !p.sameTab), n = others.length;
    put($('stat'), N.busy ? 'Joining…' : N.state === 'on' ? (n ? n + (n === 1 ? ' other player is' : ' other players are') + ' here now.' : 'You’re online. Nobody else is here yet, so create a lobby and send the link.') : N.state === 'off' ? 'Can’t reach the game server. You can still race on this device.' : 'Connecting to other players…');
    $('create').disabled = $('jb').disabled = N.state !== 'on' || N.busy;
    const seen = new Set(), ls = others.map(p => p.presence.lob).filter(l => l && CODE.test(l.c) && !seen.has(l.c) && seen.add(l.c)).map(l => ({ c: l.c, n: str(l.n, 24, 'Race lobby'), tr: int(l.tr, 0, 2, 0), l: int(l.l, 1, 7, 3), k: int(l.k, 1, 8, 1), ph: l.ph === 'race' }));
    redo('lobs', ls, () => ls.length ? ls.map(l => { const b = h('button', { className: 'go', disabled: l.k >= 8, on: () => join(l.c) }, l.k >= 8 ? 'Full' : 'Join'); b.dataset.f = l.c; return h('li', {}, h('span', { className: 't' }, l.n, h('small', {}, `${TRACKS[l.tr].name} · ${l.l} ${l.l === 1 ? 'lap' : 'laps'} · ${l.k} of 8 ${l.ph ? '· racing now' : ''}`)), b); }) : [h('li', {}, h('span', { className: 't note' }, 'No open lobbies yet. Yours will show here for other players.'))]);
    return;
  }
  put($('lt'), online ? (N.cfg ? N.cfg.name : 'Joining…') : screen === 'duo' ? 'Two players' : 'Race the computer'); put($('leave'), online ? 'Leave' : 'Back');
  const boss = !online || N.host; $('lname').hidden = !(online && N.host); if (online && N.host && document.activeElement !== $('lname')) $('lname').value = N.cfg.name;
  $('invb').hidden = $('drb').hidden = !online; put($('lcode'), N.code.toUpperCase());
  const res = c?.res || []; $('resb').hidden = !res.length; redo('res', res, () => res.map((r, i) => h('li', {}, h('b', {}, String(i + 1)), chip(r.c), h('span', { className: 't' }, r.n), h('span', {}, r.t ? fmt(r.t) : 'Not finished'))));
  if (online) {
    const cr = crew(); put($('drh'), `Drivers, ${cr.length} of 8`); redo('drv', cr.map(p => [p.nick, p.color, p.me, p.host, p.rdy]), () => cr.map(p => h('li', {}, chip(p.color), h('span', { className: 't' }, p.nick + (p.me ? ' (you)' : '')), h('span', { className: 'note' }, p.host ? 'Host' : p.rdy ? 'Ready' : 'Not ready'))));
    const free = people(N.room).filter(p => !p.sameTab && !p.presence.in && p.presence.nick).slice(0, 12); $('herb').hidden = !free.length; redo('here', free.map(p => [p.peer, p.presence.nick, N.inv.includes(p.peer)]), () => free.map(p => { const did = N.inv.includes(p.peer), b = h('button', { disabled: did, on() { N.inv.push(p.peer); announce(); paint(); } }, did ? 'Invited' : 'Invite'); return h('li', {}, h('span', { className: 't' }, str(p.presence.nick, 14, 'Driver')), b); }));
  } else $('herb').hidden = true;
  const up = p => { if (online) setCfg(p); else { local = { ...local, ...p }; const { res, grid, phase, ...keep } = local; store.set('local', keep); if (p.track != null) attract(); paint(); } };
  const best = c ? store.get('best' + c.track, 0) : 0;
  redo('opts', c && [screen, boss, c.track, c.laps, c.bots, c.skill, c.open, best], () => c ? [
    h('div', {}, seg('t', 'Track', TRACKS.map((t, i) => [i, t.name]), c.track, v => up({ track: v }), !boss), h('p', { className: 'note' }, TRACKS[c.track].note + (best ? '. Your best lap: ' + fmt(best) : '') + '.')),
    seg('l', 'Laps', [[1, '1'], [2, '2'], [3, '3'], [5, '5'], [7, '7']], c.laps, v => up({ laps: v }), !boss),
    seg('b', 'Computer drivers', [0, 1, 3, 5, ...(screen === 'solo' ? [7] : screen === 'duo' ? [6] : [7])].map(v => [v, v ? String(v) : 'None']), c.bots, v => up({ bots: v }), !boss),
    c.bots ? seg('s', 'Computer speed', [[0, 'Easy'], [1, 'Medium'], [2, 'Hard']], c.skill, v => up({ skill: v }), !boss) : null,
    online ? seg('o', 'Who can find it', [[true, 'Everyone here'], [false, 'Only with the code']], c.open, v => up({ open: v }), !boss) : null].filter(Boolean) : []);
  put($('keys'), touch ? 'You accelerate by yourself. Hold Drift in a bend to fill the boost bar.' : screen === 'duo' ? 'Player 1: WASD, Space to drift, E to boost. Player 2: arrow keys, / to drift, Enter to boost.' : 'Drive with WASD or the arrow keys. Hold Space in a bend to drift and fill the boost bar, then press E or Shift.');
  const racing = online && c?.phase === 'race'; put($('start'), online ? (!c ? 'Joining…' : racing ? 'Race in progress, you’re in the next one' : N.host ? 'Start race' : N.rdy ? 'Ready. Waiting for the host' : 'I’m ready') : 'Start race'); $('start').disabled = online && (!c || racing);
}
$('start').onclick = () => { Snd.boot(); if (screen !== 'online') startLocal(); else if (N.host) startOnline(); else { N.rdy = !N.rdy; myCard({ rdy: N.rdy }); paint(); } };
$('create').onclick = () => { const a = 'abcdefghjkmnpqrstuvwxyz23456789'; join(Array.from({ length: 4 }, () => a[Math.floor(Math.random() * a.length)]).join(''), { create: true }); };
$('jf').onsubmit = e => { e.preventDefault(); join($('code').value.trim()); }; $('solo').onclick = () => { screen = 'solo'; local.res = []; paint(); }; $('duo').onclick = () => { screen = 'duo'; local.res = []; if (local.bots > 6) local.bots = 6; paint(); };
$('leave').onclick = () => { if (screen === 'online') leave(); else { screen = 'home'; paint(); } };
$('lname').oninput = () => { const v = str($('lname').value, 24, me.nick + '’s lobby'); clearTimeout(N.nt); N.nt = setTimeout(() => setCfg({ name: v }), 400); };
$('copy').onclick = () => { const url = PAGE + '#race-' + N.code, show = () => { $('link').hidden = false; $('link').value = url; $('link').select(); }; let p; try { p = navigator.clipboard.writeText(url); } catch {} p ? p.then(() => toast('Invite link copied.'), show) : show(); };
$('mute').onclick = e => { Snd.toggle(); e.currentTarget.blur(); }; $('mute').textContent = Snd.on ? 'Sound on' : 'Sound off'; $('quit').onclick = menuAsk;
function car() { store.set('color', me.color); store.set('body', me.body); repaint('you', me.color, me.body); myCard(); garage(); }
function garage() { redo('sw', me.color, () => COLORS.map((c, i) => { const b = h('button', { type: 'button', on() { me.color = i; car(); } }); b.style.background = c; b.setAttribute('aria-label', ['Red', 'Yellow', 'Teal', 'Pink', 'White', 'Orange', 'Blue', 'Black'][i]); b.setAttribute('aria-pressed', i === me.color); b.dataset.f = 'c' + i; return b; }));
  redo('bodies', me.body, () => BODIES.map((n, i) => { const b = h('button', { type: 'button', on() { me.body = i; car(); } }, n); b.setAttribute('aria-pressed', i === me.body); b.dataset.f = 'y' + i; return b; })); }
$('nick').value = me.nick; $('nick').oninput = () => { me.nick = str($('nick').value, 14, 'Driver'); store.set('nick', me.nick); clearTimeout(N.kt); N.kt = setTimeout(() => { myCard(); announce(); }, 400); };

/* ---------- main loop ---------- */
let last = performance.now(), W = 0, H = 0;
function layout() { const w = innerWidth, hh = innerHeight; if (w !== W || hh !== H) { W = w; H = hh; ren.setSize(W, H, false); } if (E.views.length === 2) { if (W / H > 1.5) { E.views[0].rect = [0, 0, W / 2 - 2, H]; E.views[1].rect = [W / 2 + 2, 0, W / 2 - 2, H]; } else { E.views[0].rect = [0, 0, W, H / 2 - 2]; E.views[1].rect = [0, H / 2 + 2, W, H / 2 - 2]; } } else if (E.views[0]) E.views[0].rect = [0, 0, W, H]; }
function frame(now) {
  if (!window.__still) requestAnimationFrame(frame); const dt = Math.min(.1, (now - last) / 1000); last = now; if (dt <= 0) return;
  layout(); advance(dt, .12, raceClock()); render(dt, now, W, H, W > 820 ? [.18, .02] : [0, H > W ? .2 : 0]); if (playing) { drawHuds(now); publish(now); Snd.engine(E.views[0].car); } else Snd.engine(null);
}
setInterval(() => { tick(); if (N.r) announce(); if (document.hidden && playing === 'online') { const now = performance.now(); advance((now - last) / 1000, 1.5, raceClock()); last = now; publish(now); } }, 500);
try { initEngine($('gl')); garage(); attract(); paint(); requestAnimationFrame(t => { last = t - 16; frame(t); }); connect(); }
catch (e) { console.error(e); $('stat').textContent = 'This browser can’t show 3D graphics (WebGL), which the game needs.'; }
window.__g = { E, N, me };
}
