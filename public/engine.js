/* Reef Rally engine: tracks, scenery, cars, driving, rendering. No network code here. */
const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const wrap = a => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
const rng = s => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
const STEP = 1 / 60, HALF = 8, WALL = HALF + 6.5, SEG = 3;
const CALM = matchMedia('(prefers-reduced-motion:reduce)').matches;

const COLORS = ['#ff4d4d', '#ffc21a', '#12b5cb', '#ff7ab8', '#ffffff', '#ff8a1f', '#2f62e0', '#243044'];
const BODIES = ['Coupe', 'Buggy', 'Racer'];
const BOTS = ['Coco', 'Marlin', 'Pepper', 'Dash', 'Mango', 'Turtle', 'Kiki'];

const TRACKS = [
  { name: 'Lagoon Loop', note: 'Wide bends, midday sun', seed: 7,
    p: [[0,-150],[120,-150],[195,-95],[175,0],[212,90],[140,162],[40,128],[-45,170],[-150,150],[-200,50],[-150,-30],[-182,-105],[-105,-150]],
    th: { top: '#0f8fd0', mid: '#7fd6ee', low: '#e2f8f2', sea: '#12aebd', shal: '#7be6d6', sand: '#ffe0a3', grass: '#5dbb4f', dark: '#46a043', road: '#56606e', sun: '#fff6d0', amb: .78, dir: .62, sunY: .75 } },
  { name: 'Palm Point', note: 'Tight hairpins at sunset', seed: 21,
    p: [[0,-180],[130,-185],[225,-135],[205,-45],[105,-35],[70,35],[150,85],[205,165],[105,215],[-15,150],[-95,205],[-205,175],[-225,65],[-135,12],[-120,-65],[-210,-115],[-125,-178]],
    th: { top: '#236c93', mid: '#ff9d72', low: '#ffe09a', sea: '#23849a', shal: '#62c3bd', sand: '#ffd08a', grass: '#8aa33f', dark: '#6f8a35', road: '#5b5560', sun: '#ffe7a8', amb: .7, dir: .6, sunY: .16 } },
  { name: 'Volcano Run', note: 'Fast and glowing, after dark', seed: 42,
    p: [[0,-195],[150,-200],[252,-125],[240,10],[145,65],[150,155],[60,225],[-55,190],[-85,95],[-165,75],[-255,130],[-285,10],[-190,-60],[-205,-145],[-115,-195]],
    th: { top: '#06182a', mid: '#173d55', low: '#e0573a', sea: '#0d3f52', shal: '#1f7180', sand: '#8f7f78', grass: '#2f6658', dark: '#24544a', road: '#3d4654', sun: '#ffd9c2', amb: .72, dir: .4, sunY: .5, night: true } },
];

/* ---------- geometry helper: many coloured solids into one mesh ---------- */
class Mesher {
  constructor() { this.p = []; this.n = []; this.c = []; }
  add(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z));
    g.computeVertexNormals();
    const P = g.attributes.position.array, N = g.attributes.normal.array, k = new THREE.Color(color);
    for (let i = 0; i < P.length; i++) { this.p.push(P[i]); this.n.push(N[i]); }
    for (let i = 0; i < P.length / 3; i++) this.c.push(k.r, k.g, k.b);
    return this;
  }
  box(w, h, d, x, y, z, color, rx, ry, rz) { return this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz); }
  /* a box whose top face is narrower: sx, sz scale it, dz slides it */
  taper(w, h, d, x, y, z, sx, sz, dz, color) {
    const g = new THREE.BoxGeometry(w, h, d), a = g.attributes.position;
    for (let i = 0; i < a.count; i++) if (a.getY(i) > 0) { a.setX(i, a.getX(i) * sx); a.setZ(i, a.getZ(i) * sz + dz); }
    return this.add(g, color, x, y, z);
  }
  quad(a, b, c, d, color) {
    const k = new THREE.Color(color), u = new THREE.Vector3(...b).sub(new THREE.Vector3(...a)),
      n = new THREE.Vector3(...c).sub(new THREE.Vector3(...a)); u.cross(n).normalize();
    for (const v of [a, b, c, a, c, d]) { this.p.push(...v); this.n.push(u.x, u.y, u.z); this.c.push(k.r, k.g, k.b); }
  }
  done() {
    const g = new THREE.BufferGeometry(), f = (a) => new THREE.Float32BufferAttribute(a, 3);
    g.setAttribute('position', f(this.p)); g.setAttribute('normal', f(this.n)); g.setAttribute('color', f(this.c));
    return g;
  }
}
let MAT, GLOW;

/* ---------- cars ---------- */
const wheelGeo = {};
function wheel(r, w) {
  const key = r + '_' + w;
  if (!wheelGeo[key]) {
    const m = new Mesher();
    m.add(new THREE.CylinderGeometry(r, r, w, 14), '#20242c', 0, 0, 0, 0, 0, Math.PI / 2);
    m.add(new THREE.CylinderGeometry(r * .56, r * .56, w + .05, 8), '#dfe5ea', 0, 0, 0, 0, 0, Math.PI / 2);
    m.box(w + .08, r * .9, r * .2, 0, 0, 0, '#8b95a1');
    wheelGeo[key] = m.done();
  }
  return new THREE.Mesh(wheelGeo[key], MAT);
}
function buildCar(body, color) {
  const g = new THREE.Group(), m = new Mesher(), dark = '#' + new THREE.Color(color).multiplyScalar(.72).getHexString();
  const glass = '#1f3a4d', trim = '#262c36', pale = color === '#ffffff' ? '#ff4d4d' : '#ffffff';
  let ws;
  if (body === 1) {            // Buggy: tall wheels, roll cage, driver
    m.taper(1.7, .6, 3.3, 0, .85, 0, .86, .9, 0, color);
    m.taper(1.5, .4, 1.2, 0, 1.2, 1.05, .7, .6, -.15, color);
    m.box(1.9, .2, 2.2, 0, .62, 0, trim);
    for (const x of [-.72, .72]) { m.box(.1, 1.1, .1, x, 1.65, -.75, trim, -.1); m.box(.1, 1.1, .1, x, 1.65, .45, trim, -.35); m.box(.1, .1, 1.1, x, 2.18, -.25, trim); }
    m.box(1.5, .1, 1, 0, 2.2, -.25, pale);
    m.add(new THREE.IcosahedronGeometry(.34, 1), pale, 0, 1.62, -.2); m.box(.5, .16, .3, 0, 1.64, .02, glass);
    m.box(.7, .6, .25, 0, 1.25, -.6, trim);
    m.add(new THREE.CylinderGeometry(.5, .5, .28, 10), '#20242c', 0, 1.25, -1.6, Math.PI / 2 - .3);
    m.box(.28, .28, .1, .5, 1.05, 1.68, '#fff3b8'); m.box(.28, .28, .1, -.5, 1.05, 1.68, '#fff3b8');
    ws = [.62, .5, 1.02, 1.22];
  } else if (body === 2) {     // Racer: open wheels, wings
    m.taper(1.05, .5, 4, 0, .55, 0, .8, .9, -.1, color);
    m.taper(.8, .34, 1.9, 0, .5, 2.2, .55, .7, -.2, color);
    m.box(1.9, .36, 1.6, 0, .5, -.35, dark);
    m.box(2.3, .1, .6, 0, .36, 2.75, pale); m.box(.1, .34, .7, 1.12, .5, 2.75, color); m.box(.1, .34, .7, -1.12, .5, 2.75, color);
    m.box(2, .1, .7, 0, 1.45, -2.05, pale); m.box(.1, .75, .8, .98, 1.2, -2.05, color); m.box(.1, .75, .8, -.98, 1.2, -2.05, color);
    m.taper(.7, .7, 1.7, 0, 1, -1, .5, .4, .3, color);
    m.add(new THREE.IcosahedronGeometry(.33, 1), pale, 0, 1.05, .15); m.box(.5, .15, .3, 0, 1.08, .38, glass);
    m.box(.24, .03, 3, 0, .82, .2, pale);
    ws = [.52, .55, 1.12, 1.5];
  } else {                     // Coupe
    m.taper(2, .5, 4.3, 0, .62, 0, .92, .96, 0, color);
    m.taper(1.86, .2, 1.5, 0, .95, 1.25, .84, .8, -.2, color);
    m.taper(1.72, .56, 2.3, 0, 1.12, -.45, .74, .58, -.12, glass);
    m.taper(1.3, .1, 1.35, 0, 1.44, -.57, .92, .92, 0, color);
    m.box(.34, .03, 1.45, 0, 1.51, -.57, pale); m.box(.34, .03, 1.1, 0, 1.06, 1.2, pale); m.box(2.02, .14, 4.1, 0, .42, 0, trim);
    m.box(1.9, .08, .5, 0, 1.36, -2.02, dark); m.box(.1, .4, .3, .72, 1.16, -1.98, trim); m.box(.1, .4, .3, -.72, 1.16, -1.98, trim);
    m.box(.46, .16, .08, .66, .72, 2.12, '#fff3b8'); m.box(.46, .16, .08, -.66, .72, 2.12, '#fff3b8');
    m.box(.5, .14, .08, .66, .74, -2.14, '#ff2b2b'); m.box(.5, .14, .08, -.66, .74, -2.14, '#ff2b2b');
    m.box(.8, .16, .06, 0, .6, 2.15, trim);
    ws = [.46, .38, .92, 1.34];
  }
  const shell = new THREE.Mesh(m.done(), MAT); g.add(shell);
  const [r, w, wx, wz] = ws, wheels = [];
  for (const [x, z] of [[wx, wz], [-wx, wz], [wx, -wz], [-wx, -wz]]) {
    const hold = new THREE.Group(), q = wheel(r, w); hold.position.set(x, r, z); hold.add(q); g.add(hold); wheels.push({ hold, q, r });
  }
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(3, 5.2), new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: .3, depthWrite: false }));
  sh.rotation.x = -Math.PI / 2; sh.position.set(-.25, .13, -.2); g.add(sh);
  const fl = new THREE.Group();
  for (const x of [-.45, .45]) {
    const a = new THREE.Mesh(new THREE.ConeGeometry(.26, 1.9, 7), new THREE.MeshBasicMaterial({ color: '#29d8f5' })), b = new THREE.Mesh(new THREE.ConeGeometry(.14, 1.2, 7), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    a.rotation.x = b.rotation.x = -Math.PI / 2; a.position.set(x, .62, -3); b.position.set(x, .62, -2.7); fl.add(a, b);
  }
  fl.visible = false; g.add(fl);
  g.userData = { shell, wheels, fl };
  return g;
}
function nameTag(text) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 56;
  const x = c.getContext('2d'); x.font = '600 32px Kanit, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  const w = Math.min(250, x.measureText(text).width + 28);
  x.fillStyle = 'rgba(8,42,56,.82)'; x.fillRect(128 - w / 2, 4, w, 48); x.fillStyle = '#fff'; x.fillText(text, 128, 30, 230);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: true, fog: false }));
  s.scale.set(4.6, 1, 1); s.position.y = 3.4; return s;
}
function dispose(o) {
  o.traverse(n => {
    if (n.geometry && !Object.values(wheelGeo).includes(n.geometry)) n.geometry.dispose();
    const m = n.material; if (m && m !== MAT && m !== GLOW) { if (m.map) m.map.dispose(); m.dispose(); }
  });
}

/* ---------- the island and its road ---------- */
function makePath(k) {
  const cv = new THREE.CatmullRomCurve3(TRACKS[k].p.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
  cv.arcLengthDivisions = 1200;
  let pts = cv.getSpacedPoints(Math.round(cv.getLength() / SEG)).slice(0, -1);
  for (let r = 0; r < 60; r++) pts = pts.map((p, i) => p.clone().multiplyScalar(2).add(pts[(i + 1) % pts.length]).add(pts[(i + pts.length - 1) % pts.length]).multiplyScalar(.25)); // ease the sharpest corners
  const n = pts.length; let seg = 0; pts.forEach((p, i) => seg += p.distanceTo(pts[(i + 1) % n]) / n);
  const P = pts.map((p, i) => {
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n], t = Math.atan2(b.x - a.x, b.z - a.z);
    return { x: p.x, z: p.z, t, lx: Math.cos(t), lz: -Math.sin(t), fx: Math.sin(t), fz: Math.cos(t) };
  });
  P.forEach((p, i) => { p.k = Math.abs(wrap(P[(i + 3) % n].t - P[(i + n - 3) % n].t)) / (6 * seg); });
  const pads = [.16, .37, .58, .8].map((f, j) => { // on the straightest bit nearby
    let b = 0, bk = 9; for (let i = Math.floor(f * n) - 14; i < f * n + 14; i++) { const q = P[(i + n) % n].k; if (q < bk) { bk = q; b = (i + n) % n; } }
    return { i: b, d: [3.6, -3.6, 0, 3.6][j] };
  });
  return { n, seg, P, pads };
}
function buildWorld(k) {
  const T = TRACKS[k], th = T.th, path = makePath(k), { P, n } = path, R = rng(T.seed), g = new THREE.Group();
  const at = (i, d, y = 0) => { const p = P[((i % n) + n) % n]; return [p.x + p.lx * d, y, p.z + p.lz * d]; };
  const far = (x, z) => { let m = 1e9; for (let i = 0; i < n; i += 2) { const q = (P[i].x - x) ** 2 + (P[i].z - z) ** 2; if (q < m) m = q; } return Math.sqrt(m); };
  // coast follows the road's outline
  const B = 72, out = Array(B).fill(0), inn = Array(B).fill(1e9);
  for (const p of P) { const b = Math.floor((Math.atan2(p.z, p.x) + Math.PI) / TAU * B) % B, r = Math.hypot(p.x, p.z); out[b] = Math.max(out[b], r); inn[b] = Math.min(inn[b], r); }
  const sm = (a, f) => a.map((_, i) => { let s = 0, w = 0; for (let j = -4; j <= 4; j++) { const q = 5 - Math.abs(j); s += f(a, (i + j + B) % B) * q; w += q; } return s / w; });
  const mx = (a, i) => Math.max(a[(i + B - 2) % B], a[(i + B - 1) % B], a[i], a[(i + 1) % B], a[(i + 2) % B]), mn = (a, i) => Math.min(a[(i + B - 2) % B], a[(i + B - 1) % B], a[i], a[(i + 1) % B], a[(i + 2) % B]);
  const coast = sm(out, mx), pond = sm(inn, mn);
  const disc = (rad, y, color, basic) => {
    const s = new Mesher(); for (let i = 0; i < B; i++) { const a = i / B * TAU - Math.PI, b = (i + 1) / B * TAU - Math.PI, r = rad[i], q = rad[(i + 1) % B]; s.quad([0, y, 0], [Math.cos(b) * q, y, Math.sin(b) * q], [Math.cos(a) * r, y, Math.sin(a) * r], [0, y, 0], color); }
    const o = new THREE.Mesh(s.done(), basic ? GLOW : MAT); g.add(o); return o;
  };
  const wob = Array.from({ length: B }, (_, i) => Math.sin(i * .52 + T.seed) * 7 + Math.sin(i * 1.3) * 4);
  const sea = new THREE.Mesh(new THREE.CircleGeometry(1900, 40), new THREE.MeshBasicMaterial({ color: th.sea })); sea.rotation.x = -Math.PI / 2; sea.position.y = -1.6; g.add(sea);
  disc(coast.map((r, i) => r + 92 + wob[i]), -1.2, th.shal, true);
  disc(coast.map((r, i) => r + 66 + wob[i]), -.8, th.night ? '#56808a' : '#e9fff8', true);
  disc(coast.map((r, i) => r + 62 + wob[i]), -.4, th.sand);
  disc(coast.map((r, i) => r + 34 - wob[i] * .5), 0, th.grass);
  const pr = pond.map(r => Math.max(0, r - 34));
  if (Math.min(...pr) > 14) { disc(pr.map(r => r + 9), .02, th.sand); disc(pr, .05, th.night ? '#ff6a35' : th.shal, true); disc(pr.map(r => r * .8), .08, th.night ? '#ff9a45' : th.sea, true); }
  const inPond = (x, z) => Math.hypot(x, z) < pr[Math.floor((Math.atan2(z, x) + Math.PI) / TAU * B) % B] + 11;
  const coastAt = (x, z) => coast[Math.floor((Math.atan2(z, x) + Math.PI) / TAU * B) % B];
  // road
  const rd = new Mesher(), strip = (a, b, y, col, skip) => { for (let i = 0; i < n; i++) if (!skip || !skip(i)) rd.quad(at(i, a, y), at(i, b, y), at(i + 1, b, y), at(i + 1, a, y), typeof col === 'function' ? col(i) : col); };
  strip(WALL, -WALL, .03, i => i % 8 < 4 ? th.sand : '#' + new THREE.Color(th.sand).multiplyScalar(.95).getHexString());
  strip(HALF + 1.1, HALF - .1, .1, i => i % 4 < 2 ? '#ff4d4d' : '#ffffff'); strip(-HALF + .1, -HALF - 1.1, .1, i => i % 4 < 2 ? '#ff4d4d' : '#ffffff');
  strip(HALF, -HALF, .07, i => i % 10 < 5 ? th.road : '#' + new THREE.Color(th.road).multiplyScalar(.94).getHexString());
  strip(.16, -.16, .12, '#f3f6f2', i => i % 5 > 1);
  for (let r = 0; r < 3; r++) for (let q = 0; q < 10; q++) { const a = -HALF + q * 1.6, f = .4 * r; const s = [at(0, a, .15), at(0, a + 1.6, .15)], o = (v, e) => [v[0] + P[0].fx * e * 3, v[1], v[2] + P[0].fz * e * 3]; rd.quad(o(s[0], f), o(s[1], f), o(s[1], f + .4), o(s[0], f + .4), (r + q) % 2 ? '#ffffff' : '#1c2530'); }
  for (const d of [WALL + .6, -WALL - .6]) {
    const e = Math.sign(d) * .7;
    for (let i = 0; i < n; i++) { const c = i % 6 < 3 ? '#ffffff' : (d > 0 ? '#12a5bd' : '#ff6b52'); rd.quad(at(i, d), at(i + 1, d), at(i + 1, d, 1.1), at(i, d, 1.1), c); rd.quad(at(i, d, 1.1), at(i + 1, d, 1.1), at(i + 1, d + e, 1.1), at(i, d + e, 1.1), c); rd.quad(at(i, d + e), at(i + 1, d + e), at(i + 1, d + e, 1.1), at(i, d + e, 1.1), c); }
  }
  g.add(new THREE.Mesh(rd.done(), MAT));
  const pm = new Mesher();
  for (const p of path.pads) { pm.quad(at(p.i - 1, p.d + 2.1, .16), at(p.i - 1, p.d - 2.1, .16), at(p.i + 2, p.d - 2.1, .16), at(p.i + 2, p.d + 2.1, .16), '#0d7f95'); for (let j = 0; j < 3; j++) { const i = p.i - 1 + j; pm.quad(at(i, p.d + 1.7, .2), at(i, p.d, .2).map((v, a) => v + [P[i % n].fx, 0, P[i % n].fz][a] * 1.6), at(i, p.d, .2).map((v, a) => v + [P[i % n].fx, 0, P[i % n].fz][a] * 2.6), at(i, p.d + 1.7, .2).map((v, a) => v + [P[i % n].fx, 0, P[i % n].fz][a]), '#ffe14a'); pm.quad(at(i, p.d - 1.7, .2), at(i, p.d, .2).map((v, a) => v + [P[i % n].fx, 0, P[i % n].fz][a] * 1.6), at(i, p.d, .2).map((v, a) => v + [P[i % n].fx, 0, P[i % n].fz][a] * 2.6), at(i, p.d - 1.7, .2).map((v, a) => v + [P[i % n].fx, 0, P[i % n].fz][a]), '#ffe14a'); } }
  g.add(new THREE.Mesh(pm.done(), GLOW));
  // props in the start line's own frame: x = left, z = forward
  const st = new Mesher();
  for (const x of [WALL + 1.6, -WALL - 1.6]) { st.box(1.2, 10, 1.2, x, 5, 0, '#ffffff'); st.box(1.8, 1, 1.8, x, .5, 0, '#ff4d4d'); }
  st.box(WALL * 2 + 4.6, 2.6, 1, 0, 9.4, 0, '#ff4d4d');
  for (let i = 0; i < 24; i++) for (let j = 0; j < 2; j++) st.box(1.2, .55, .1, -13.8 + i * 1.2, 7.55 - j * .55, -.05, (i + j) % 2 ? '#ffffff' : '#1c2530');
  for (let i = 0; i < 5; i++) st.add(new THREE.CylinderGeometry(.55, .55, .3, 10), '#7dff8a', -4 + i * 2, 9.4, -.6, Math.PI / 2);
  const crowd = ['#ff4d4d', '#ffc21a', '#12b5cb', '#ffffff', '#ff7ab8', '#2f62e0'], skin = ['#8d5a3b', '#c98d62', '#5e3b28', '#e8b98f'];
  for (const zc of [-34, -10, 26]) {
    for (let r = 0; r < 5; r++) { st.box(1.8, 1 + r, 20, -WALL - 6 - r * 1.8, (1 + r) / 2, zc, r % 2 ? '#f4f7f5' : '#d4e2e2'); for (let q = 0; q < 12; q++) if (R() > .22) { const z = zc - 9 + q * 1.6 + R() * .4, x = -WALL - 6 - r * 1.8, y = 1 + r; st.box(.6, .9, .6, x, y + .45, z, crowd[Math.floor(R() * 6)]); st.box(.42, .42, .42, x, y + 1.12, z, skin[Math.floor(R() * 4)]); } }
    st.box(10.5, .3, 21, -WALL - 10, 8.6, zc, '#ffc21a', 0, 0, -.12); for (const z of [-9.5, 9.5]) st.box(.4, 9, .4, -WALL - 14.6, 4.5, zc + z, '#ffffff');
  }
  const sm2 = new THREE.Mesh(st.done(), MAT); sm2.position.set(P[0].x, 0, P[0].z); sm2.rotation.y = P[0].t; g.add(sm2);
  // palms
  const pal = new Mesher(), trunk = th.night ? '#6b5347' : '#a87b4f', leaf = th.night ? '#2f8a6a' : '#3fa648', leaf2 = th.night ? '#25705a' : '#2f8a45';
  pal.add(new THREE.CircleGeometry(3, 10), th.dark, -1.8, .06, -1, -Math.PI / 2);
  let bx = 0; for (let i = 0; i < 6; i++) { const nx = bx + .12 * i; pal.add(new THREE.CylinderGeometry(.24 - i * .02, .32 - i * .02, 1.6, 6), i % 2 ? trunk : '#' + new THREE.Color(trunk).multiplyScalar(.88).getHexString(), (bx + nx) / 2, .75 + i * 1.45, 0, 0, 0, -.08 * i); bx = nx; }
  for (let i = 0; i < 9; i++) {
    const a = i / 9 * TAU, L = 3.6 + (i % 3) * .5, c = Math.cos(a), s = Math.sin(a), pt = (r, y, w) => [[bx + c * r - s * w, 9 + y, s * r + c * w], [bx + c * r + s * w, 9 + y, s * r - c * w]];
    const A = pt(.1, .1, .15), C = pt(L * .5, .8, .75), D = pt(L, -1.1, .12); pal.quad(A[0], C[0], C[1], A[1], i % 2 ? leaf : leaf2); pal.quad(C[0], D[0], D[1], C[1], i % 2 ? leaf2 : leaf);
  }
  for (let i = 0; i < 3; i++) pal.add(new THREE.IcosahedronGeometry(.3, 0), '#7a5130', bx + Math.cos(i * 2.1) * .4, 8.6, Math.sin(i * 2.1) * .4);
  const bush = new Mesher(); bush.add(new THREE.CircleGeometry(1.9, 9), th.dark, -.5, .06, -.3, -Math.PI / 2); bush.add(new THREE.IcosahedronGeometry(1.3, 0), leaf, 0, .8, 0); bush.add(new THREE.IcosahedronGeometry(.95, 0), leaf2, 1.1, .6, .5); for (let i = 0; i < 5; i++) bush.box(.3, .3, .3, Math.cos(i * 1.9) * 1, 1.3 + (i % 2) * .5, Math.sin(i * 1.9) * 1, i % 2 ? '#ff7ab8' : '#ffe14a');
  const rock = new Mesher(); rock.add(new THREE.IcosahedronGeometry(1.8, 0), th.night ? '#3c3f4c' : '#9aa7a8', 0, .6, 0, .4, .3); rock.add(new THREE.IcosahedronGeometry(1, 0), th.night ? '#4a4d5a' : '#b4bfbd', 1.7, .3, .7);
  const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);
  const scatter = (geo, want, clear, lo, hi) => {
    const spots = []; for (let t = 0; t < want * 14 && spots.length < want; t++) { const a = R() * TAU, r = Math.sqrt(R()) * 330, x = Math.cos(a) * r, z = Math.sin(a) * r; if (r > coastAt(x, z) + 52 || inPond(x, z) || far(x, z) < clear) continue; const dx = x - P[0].x, dz = z - P[0].z, l = dx * P[0].lx + dz * P[0].lz, f = dx * P[0].fx + dz * P[0].fz; if (l < 0 && l > -40 && Math.abs(f) < 52) continue; spots.push([x, z]); }
    const im = new THREE.InstancedMesh(geo.done(), MAT, spots.length); spots.forEach(([x, z], i) => { const s = lo + R() * (hi - lo); im.setMatrixAt(i, M4.compose(new THREE.Vector3(x, 0, z), Q.setFromAxisAngle(UP, R() * TAU), new THREE.Vector3(s, s * (.9 + R() * .25), s))); }); im.frustumCulled = false; g.add(im);
  };
  scatter(pal, 230, WALL + 5, .85, 1.5); scatter(bush, 170, WALL + 4, .7, 1.5); scatter(rock, 60, WALL + 5, .6, 1.8);
  const hut = new Mesher(); hut.box(6, .5, 6, 0, .5, 0, '#c99a62'); hut.box(4.6, 3, 4.6, 0, 2.2, 0, '#ffe9bf'); hut.box(1.4, 2.2, .1, 0, 1.8, 2.34, '#12a5bd'); hut.add(new THREE.ConeGeometry(4.9, 3.6, 4), '#b8803f', 0, 5.4, 0, 0, Math.PI / 4); hut.add(new THREE.ConeGeometry(3.4, 2.4, 4), '#d39c55', 0, 6.4, 0, 0, Math.PI / 4);
  scatter(hut, 14, WALL + 10, .9, 1.3);
  // sea: boats, islets, volcano
  const bo = new Mesher(); bo.taper(3, 1.2, 8, 0, .4, 0, 1.2, 1.15, 0, '#ffffff'); bo.box(3.1, .3, 7.6, 0, .9, 0, '#ff4d4d'); bo.box(.2, 11, .2, 0, 6.4, .4, '#7a5130'); bo.quad([0, 11.6, .2], [0, 1.8, .2], [0, 1.8, -4.4], [0, 11.6, .2], '#ffc21a'); bo.quad([0, 10.6, .6], [0, 1.8, .6], [0, 1.8, 3.8], [0, 10.6, .6], '#ffffff');
  const boats = new THREE.InstancedMesh(bo.done(), MAT, 16); for (let i = 0; i < 16; i++) { const a = i / 16 * TAU + R() * .3, r = coast[Math.floor(a / TAU * B) % B] + 150 + R() * 160; boats.setMatrixAt(i, M4.compose(new THREE.Vector3(-Math.cos(a) * r, -1.4, -Math.sin(a) * r), Q.setFromAxisAngle(UP, R() * TAU), new THREE.Vector3(2, 2, 2))); } boats.frustumCulled = false; g.add(boats);
  const hl = new Mesher(), hill = th.night ? '#173446' : k === 1 ? '#5f7f86' : '#4aa39a', hill2 = th.night ? '#1d3f50' : k === 1 ? '#7b9390' : '#6bbcab';
  for (let i = 0; i < 13; i++) { const a = i / 13 * TAU + .3, r = 960 + R() * 260, h = 60 + R() * 120; hl.add(new THREE.ConeGeometry(h * (1.3 + R() * .5), h, 7), i % 2 ? hill : hill2, Math.cos(a) * r, h / 2 - 6, Math.sin(a) * r, 0, R() * 3); }
  g.add(new THREE.Mesh(hl.done(), MAT));
  const vo = new Mesher(), vr = th.night ? 560 : 1000; vo.add(new THREE.CylinderGeometry(52, 250, 260, 11, 1, true), th.night ? '#2c2a38' : hill, 0, 128, 0); vo.add(new THREE.CircleGeometry(52, 11), '#ff7a3a', 0, 256, 0, -Math.PI / 2);
  const vm = new THREE.Mesh(vo.done(), MAT); vm.position.set(vr * .62, 0, vr * .9); g.add(vm);
  if (th.night) { const la = new Mesher(); for (let i = 0; i < 6; i++) { const a = -2.6 + i * .33; let r0 = 53, y0 = 257, a0 = a; for (let j = 0; j < 6; j++) { const y1 = 257 - (j + 1) * (22 + i % 3 * 9), r1 = 53 + (257 - y1) * .765, a1 = a0 + (R() - .5) * .18, w = .07 - j * .008; la.quad([Math.cos(a0 - w) * r0, y0, Math.sin(a0 - w) * r0], [Math.cos(a0 + w) * r0, y0, Math.sin(a0 + w) * r0], [Math.cos(a1 + w) * r1, y1, Math.sin(a1 + w) * r1], [Math.cos(a1 - w) * r1, y1, Math.sin(a1 - w) * r1], j % 2 ? '#ff8a3d' : '#ff5a2a'); r0 = r1; y0 = y1; a0 = a1; } } const lm = new THREE.Mesh(la.done(), GLOW); lm.position.copy(vm.position); g.add(lm);
    const lamp = new Mesher(); for (let i = 0; i < n; i += 14) { const d = (i / 14 % 2 ? 1 : -1) * (WALL + 2.4), a = at(i, d); lamp.box(.3, 6, .3, a[0], 3, a[2], '#c9d4d8'); lamp.box(1.3, .5, 1.3, a[0], 6.2, a[2], '#ffe9a8'); lamp.add(new THREE.CircleGeometry(4.2, 14), '#5e6671', ...at(i, d * .5, .09), -Math.PI / 2); } g.add(new THREE.Mesh(lamp.done(), GLOW)); }
  // sky
  const sk = new THREE.SphereGeometry(1850, 24, 18), sc = [], cT = new THREE.Color(th.top), cM = new THREE.Color(th.mid), cL = new THREE.Color(th.low);
  for (let i = 0; i < sk.attributes.position.count; i++) { const y = clamp(sk.attributes.position.getY(i) / 1850, 0, 1), c = y < .22 ? cL.clone().lerp(cM, y / .22) : cM.clone().lerp(cT, Math.min(1, (y - .22) / .5)); sc.push(c.r, c.g, c.b); }
  sk.setAttribute('color', new THREE.Float32BufferAttribute(sc, 3));
  const sky = new THREE.Mesh(sk, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })); sky.renderOrder = -9; g.add(sky);
  const sd = new THREE.Vector3(.55, th.sunY, .8).normalize(), sun = new THREE.Mesh(new THREE.CircleGeometry(k === 1 ? 170 : 95, 32), new THREE.MeshBasicMaterial({ color: th.sun, fog: false })); sun.position.copy(sd).multiplyScalar(1750); sun.lookAt(0, 0, 0); g.add(sun);
  const cl = new Mesher(), cc = th.night ? '#2a4c60' : k === 1 ? '#ffc7a3' : '#ffffff'; for (let i = 0; i < 26; i++) { const a = R() * TAU, r = 800 + R() * 600, y = 190 + R() * 260, s = 26 + R() * 34; for (let j = 0; j < 4; j++) cl.add(new THREE.IcosahedronGeometry(s * (1 - Math.abs(j - 1.5) * .25), 1), cc, Math.cos(a) * r + (j - 1.5) * s * -Math.sin(a) * 1.1, y + (j % 2) * 6, Math.sin(a) * r + (j - 1.5) * s * Math.cos(a) * 1.1); }
  g.add(new THREE.Mesh(cl.done(), new THREE.MeshLambertMaterial({ vertexColors: true, fog: false })));
  return { k, group: g, path, th };
}

/* ---------- the game ---------- */
const E = { cars: [], views: [], mode: 'attract', t: 0, laps: 3, track: -1, world: null, acc: 0, paused: false, simBots: true, skill: 1, on: {} };
const parts = [];
let ren, scene, hemi, sunL, puffs;

function initEngine(canvas) {
  ren = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  ren.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75)); ren.autoClear = false;
  MAT = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }); GLOW = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  scene = new THREE.Scene(); hemi = new THREE.HemisphereLight('#ffffff', '#b9c7a8', .8); sunL = new THREE.DirectionalLight('#ffffff', .6); sunL.position.set(.5, 1, .35); scene.add(hemi, sunL);
  puffs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(.5, 0), new THREE.MeshLambertMaterial({ color: '#ffffff', transparent: true, opacity: .6 }), 120); puffs.frustumCulled = false; scene.add(puffs);
  for (let i = 0; i < 120; i++) parts.push({ l: 0, x: 0, y: -50, z: 0, s: 0 });
}
function setTrack(k) {
  if (E.track === k) return;
  if (E.world) { scene.remove(E.world.group); dispose(E.world.group); }
  E.world = buildWorld(k); E.track = k; scene.add(E.world.group);
  const th = E.world.th; scene.fog = new THREE.Fog(th.low, 260, 1500); scene.background = new THREE.Color(th.low);
  hemi.intensity = th.amb; sunL.intensity = th.dir; sunL.color.set(th.sun); hemi.groundColor.set(th.night ? '#5a5a78' : '#c4cfa8');
}
/* grid entries: {id, name, color, body, kind:'me'|'p2'|'bot'|'remote'} */
function startRace({ track, laps, grid, skill = 1, attract = false }) {
  setTrack(track);
  for (const c of E.cars) { scene.remove(c.mesh); dispose(c.mesh); }
  const { P, n, seg } = E.world.path;
  E.cars = grid.map((q, i) => {
    const back = Math.round((7 + i * 6.5) / seg), p = P[(n - back) % n], d = i % 2 ? -3.4 : 3.4, c = {
      ...q, x: p.x + p.lx * d, z: p.z + p.lz * d, a: p.t, m: p.t, v: 0, st: 0, fuel: .45, pad: 0, i: (n - back) % n, w: -back, prog: -back, d, ft: 0, lap: 0, lapT: 0, best: 0,
      lane: ((i * 37) % 9 - 4) * .9, pace: 1 - ((i * 53) % 7) * .012, boosting: false, drifting: false, gone: false, spin: 0, rx: 0, rz: 0, ra: 0, camA: p.t,
    };
    c.mesh = buildCar(q.body, COLORS[q.color]); c.tag = nameTag(q.name); c.mesh.add(c.tag); c.rx = c.x; c.rz = c.z; c.ra = c.a; scene.add(c.mesh); return c;
  });
  E.laps = laps; E.skill = skill; E.mode = attract ? 'attract' : 'count'; E.t = attract ? 0 : -3.6; E.acc = 0; E.paused = false; E.beep = 4;
  if (attract) for (let i = 0; i < 240; i++) simStep();
}
function repaint(id, color, body) {
  const c = E.cars.find(q => q.id === id); if (!c || (c.color === color && c.body === body)) return;
  scene.remove(c.mesh); c.mesh.remove(c.tag); dispose(c.mesh); c.color = color; c.body = body; c.mesh = buildCar(body, COLORS[color]); c.mesh.add(c.tag); scene.add(c.mesh);
}
function locate(c) {
  const { P, n, seg } = E.world.path; let b = 0, bd = 1e9;
  for (let j = -10; j <= 10; j++) { const p = P[(c.i + j + n) % n], q = (p.x - c.x) ** 2 + (p.z - c.z) ** 2; if (q < bd) { bd = q; b = j; } }
  c.i = (c.i + b + n) % n; c.w += b; const p = P[c.i], dx = c.x - p.x, dz = c.z - p.z;
  c.d = dx * p.lx + dz * p.lz; c.prog = c.w + clamp((dx * p.fx + dz * p.fz) / seg, -.5, .5); return p;
}
function botInput(c) {
  const { P, n, seg } = E.world.path, look = Math.round((9 + c.v * .28) / seg), q = P[(c.i + look) % n];
  let k = 0; for (let j = 2; j < 6 + c.v * .32; j += 2) k = Math.max(k, P[(c.i + j) % n].k);
  let lane = c.lane; for (const o of E.cars) if (o !== c && !o.gone) { const g = o.prog - c.prog; if (g > 0 && g < 5 && Math.abs(o.d - c.d) < 2.6) lane = o.d > 0 ? o.d - 4.6 : o.d + 4.6; }
  lane = clamp(lane, -5.6, 5.6);
  const want = Math.atan2(q.x + q.lx * lane - c.x, q.z + q.lz * lane - c.z), df = wrap(want - c.a), top = 1.3 / Math.max(k, .004) * (.86 + E.skill * .07) * c.pace;
  return { s: clamp(df * 3, -1, 1), g: c.v < top ? 1 : 0, b: c.v > top + 7 ? 1 : 0, d: false, n: k < .008 && c.fuel > .3 && E.skill > 0 };
}
const TOP = [48, 54.5, 59];
function driveCar(c, inp, dt) {
  const bot = c.kind === 'bot' || c.ft > 0, off = Math.abs(c.d) > HALF + .8;
  const boost = (inp.n && c.fuel > 0 && c.v > 6) || c.pad > 0;
  if (inp.n && c.fuel > 0 && c.v > 6 && c.pad <= 0) c.fuel = Math.max(0, c.fuel - dt * .42);
  c.pad = Math.max(0, c.pad - dt); c.boosting = boost;
  let max = bot ? TOP[E.skill] * c.pace : 58; if (c.ft) max = 34; if (off) max *= .56; if (boost) max += off ? 8 : 19;
  if (inp.g) c.v += (boost ? 46 : 27) * clamp(1.12 - c.v / max, -1, 1) * dt; else c.v -= c.v * .35 * dt;
  if (c.v > max) c.v -= (c.v - max) * 1.8 * dt;
  if (inp.b) c.v = c.v > 0 ? c.v - 48 * dt : Math.max(-13, c.v - 16 * dt); else if (c.v < 0 && !inp.g) c.v += Math.min(-c.v, 12 * dt);
  c.st += (inp.s - c.st) * Math.min(1, dt * 9);
  const dr = inp.d && c.v > 16 && Math.abs(c.st) > .2; c.drifting = dr;
  c.a = wrap(c.a + c.st * (dr ? 2.35 : 1.72) * clamp(c.v / 13, -1, 1) * (1 - .22 * clamp(c.v / 78, 0, 1)) * dt);
  const slip = wrap(c.a - c.m); c.m = wrap(c.m + slip * Math.min(1, dt * (dr ? 2.7 : 8.5))); c.v -= Math.abs(slip) * c.v * .3 * dt;
  if (dr && Math.abs(slip) > .1) c.fuel = Math.min(1, c.fuel + dt * .34); c.fuel = Math.min(1, c.fuel + dt * (bot ? .06 : .018));
  c.x += Math.sin(c.m) * c.v * dt; c.z += Math.cos(c.m) * c.v * dt;
  const p = locate(c);
  if (Math.abs(c.d) > WALL - .9) {
    const o = c.d - Math.sign(c.d) * (WALL - .9); c.x -= p.lx * o; c.z -= p.lz * o;
    const fw = Math.cos(c.m - p.t) >= 0 ? p.t : p.t + Math.PI, hit = Math.abs(Math.sin(c.m - p.t)); c.m = wrap(c.m + wrap(fw - c.m) * .6); c.a = wrap(c.a + wrap(fw - c.a) * .12); c.v *= 1 - hit * .32;
    if (hit > .25 && c.kind !== 'bot') E.on.bump?.(hit); c.d = Math.sign(c.d) * (WALL - .9);
  }
  for (const q of E.world.path.pads) if (c.pad < .5 && Math.abs(((c.i - q.i + 5 + E.world.path.n) % E.world.path.n) - 5) < 2 && Math.abs(c.d - q.d) < 2.7) { c.pad = .95; if (c.kind === 'me' || c.kind === 'p2') E.on.pad?.(); }
}
const mine = c => c.kind === 'me' || c.kind === 'p2' || (c.kind === 'bot' && E.simBots);
function simStep() {
  E.t += STEP; if (E.mode === 'count') { if (E.t >= 0) { E.mode = 'race'; E.t = 0; E.on.go?.(); } else return; }
  const n = E.world.path.n;
  for (const c of E.cars) {
    if (c.gone || !mine(c)) continue;
    driveCar(c, E.mode === 'attract' || c.kind === 'bot' || c.ft ? botInput(c) : E.input(c.kind), STEP);
    if (E.mode === 'attract') continue;
    const lap = Math.floor(c.prog / n);
    if (lap > c.lap) { const lt = E.t - c.lapT; c.lap = lap; c.lapT = E.t; if (!c.ft) { c.best = c.best ? Math.min(c.best, lt) : lt; if (c.kind !== 'bot') E.on.lap?.(c, lt); } }
    if (!c.ft && c.prog >= E.laps * n) { c.ft = Math.round(E.t * 1000); E.on.finish?.(c); }
  }
  for (const c of E.cars) { if (c.gone || !mine(c)) continue;
    for (const o of E.cars) { if (o === c || o.gone) continue; const dx = c.x - o.x, dz = c.z - o.z, q = Math.hypot(dx, dz); if (q < 2.9 && q > .01) { const f = (2.9 - q) * (mine(o) ? .5 : .7) / q; c.x += dx * f; c.z += dz * f; if ((dx * Math.sin(c.a) + dz * Math.cos(c.a)) < 0) c.v *= .985; if (c.kind === 'me') E.on.bump?.(.2); } } }
}
/* a car driven somewhere else: s = [x, z, heading, speed, steer, flags, progress] */
function netCar(c, s, ft) { c.net = { x: s[0], z: s[1], a: s[2], v: s[3], t: performance.now() }; c.st = s[4]; c.boosting = !!(s[5] & 1); c.drifting = !!(s[5] & 2); c.prog = s[6]; c.lap = Math.max(0, Math.floor(s[6] / E.world.path.n)); if (ft) c.ft = ft; }
const packCar = c => [+c.x.toFixed(2), +c.z.toFixed(2), +c.a.toFixed(3), +c.v.toFixed(1), +c.st.toFixed(2), (c.boosting ? 1 : 0) | (c.drifting ? 2 : 0), +c.prog.toFixed(1)];
function takeOver(c) { // this page starts simulating a computer car it was only watching
  c.m = c.a; const n = E.world.path.n; c.w = Math.round(c.prog); c.i = ((c.w % n) + n) % n; c.net = null;
}
/* clock: seconds since the shared start (negative before it), or null when this page keeps its own time.
   A page that stalls loses driving time, but its race clock still catches up. */
function advance(dt, cap, clock = null) {
  if (E.paused) return; E.acc = Math.min(E.acc + dt, cap);
  if (clock !== null) E.t = E.mode === 'count' ? Math.min(clock - E.acc, -STEP / 2) : clock - E.acc;
  while (E.acc >= STEP) { simStep(); E.acc -= STEP; }
}
const ranking = () => E.cars.filter(c => !c.gone).sort((a, b) => a.ft && b.ft ? a.ft - b.ft : a.ft ? -1 : b.ft ? 1 : b.prog - a.prog);

let pi = 0;
function puff(x, z, s) { const p = parts[pi = (pi + 1) % parts.length]; p.x = x; p.z = z; p.y = .4; p.s = s; p.l = 1; }
const mm = new Float32Array(16);
function drawCars(dt, now) {
  for (const c of E.cars) {
    c.mesh.visible = !c.gone; if (c.gone) continue;
    if (c.net && !mine(c)) {
      const q = c.net, age = Math.min(.4, (now - q.t) / 1000 + .06), px = q.x + Math.sin(q.a) * q.v * age, pz = q.z + Math.cos(q.a) * q.v * age, f = Math.min(1, dt * 10);
      if (Math.hypot(px - c.x, pz - c.z) > 30) { c.x = px; c.z = pz; } c.x += Math.sin(q.a) * q.v * dt; c.z += Math.cos(q.a) * q.v * dt; c.x += (px - c.x) * f; c.z += (pz - c.z) * f; c.a = wrap(c.a + wrap(q.a - c.a) * f); c.v = q.v; c.m = c.a; const { n } = E.world.path, w = Math.round(c.prog); c.i = ((w % n) + n) % n; const p = E.world.path.P[c.i]; c.d = (c.x - p.x) * p.lx + (c.z - p.z) * p.lz;
    }
    const f = mine(c) ? Math.min(1, dt * 28) : 1; if (Math.hypot(c.x - c.rx, c.z - c.rz) > 15) { c.rx = c.x; c.rz = c.z; } 
    c.rx += Math.sin(c.m) * c.v * dt * (E.paused || E.mode === 'count' ? 0 : 1); c.rz += Math.cos(c.m) * c.v * dt * (E.paused || E.mode === 'count' ? 0 : 1);
    c.rx += (c.x - c.rx) * f; c.rz += (c.z - c.rz) * f; c.ra = wrap(c.ra + wrap(c.a - c.ra) * f);
    const u = c.mesh.userData, off = Math.abs(c.d) > HALF + 1, bob = off && c.v > 8 ? Math.sin(now * .05 + c.i) * .06 : 0;
    c.mesh.position.set(c.rx, .08 + bob, c.rz); c.mesh.rotation.y = c.ra; u.shell.rotation.z = c.st * clamp(c.v / 60, 0, 1) * .1; u.shell.rotation.x = c.boosting ? -.035 : 0;
    c.spin += c.v * dt / .5; u.wheels.forEach((w, i) => { w.q.rotation.x = c.spin; if (i < 2) w.hold.rotation.y = c.st * .4; });
    u.fl.visible = c.boosting; if (c.boosting) u.fl.scale.z = .8 + Math.random() * .5;
    if ((c.drifting || (off && c.v > 14)) && !E.paused && Math.random() < dt * 45) { const s = Math.random() < .5 ? 1 : -1; puff(c.rx - Math.sin(c.ra) * 1.6 + Math.cos(c.ra) * s, c.rz - Math.cos(c.ra) * 1.6 - Math.sin(c.ra) * s, off ? 1.1 : 1.5); }
  }
  parts.forEach((p, i) => { p.l = Math.max(0, p.l - dt * 1.7); p.y += dt * 1.3; const s = p.l > 0 ? p.s * (1.5 - p.l) * Math.min(1, p.l * 3) : 0; mm.fill(0); mm[0] = mm[5] = mm[10] = s; mm[12] = p.x; mm[13] = p.y; mm[14] = p.z; mm[15] = 1; puffs.instanceMatrix.array.set(mm, i * 16); }); puffs.instanceMatrix.needsUpdate = true;
}
/* a view: {car, cam, rect:[x,y,w,h] in px from the top left} */
let orbit = .9;
function render(dt, now, W, H, shift) {
  drawCars(dt, now); ren.setScissorTest(true);
  for (const v of E.views) {
    const c = v.car, [x, y, w, h] = v.rect, cam = v.cam; if (!c || w < 2 || h < 2) continue;
    const asp = w / h, base = asp < 1 ? 78 : asp > 2.4 ? 54 : 64;
    if (E.mode === 'attract') {
      if (!CALM) orbit += dt * .12; const a = c.ra + orbit, r = asp < 1 ? 10.5 : 8.6; cam.position.set(c.rx + Math.sin(a) * r, 2.5, c.rz + Math.cos(a) * r); cam.lookAt(c.rx, 1.2, c.rz); cam.fov = asp < 1 ? 62 : 48;
      cam.setViewOffset(w, h, shift[0] * w, shift[1] * h, w, h);
    } else {
      cam.clearViewOffset(); c.camA = wrap(c.camA + wrap(c.m + wrap(c.a - c.m) * .35 - c.camA) * Math.min(1, dt * 6.5));
      const done = c.ft > 0, intro = E.mode === 'count' ? clamp(-E.t - 2, 0, 1.6) : 0, a = c.camA + (done ? 2.6 : 0) + intro * .9, r = 8.4 + intro * 3;
      cam.position.set(c.rx - Math.sin(a) * r, 3.7 + intro * 1.4, c.rz - Math.cos(a) * r); cam.lookAt(c.rx + Math.sin(a) * (done ? 0 : 5), 1.5, c.rz + Math.cos(a) * (done ? 0 : 5));
      const f = base + (CALM ? 0 : clamp(c.v / 78, 0, 1) * 9 + (c.boosting ? 6 : 0)); cam.fov += (f - cam.fov) * Math.min(1, dt * 5);
    }
    cam.aspect = asp; cam.updateProjectionMatrix();
    for (const q of E.cars) q.tag.visible = E.mode !== 'attract' && q !== c && Math.hypot(q.rx - c.rx, q.rz - c.rz) < 90;
    ren.setViewport(x, H - y - h, w, h); ren.setScissor(x, H - y - h, w, h); ren.clear(); ren.render(scene, cam);
  }
}
