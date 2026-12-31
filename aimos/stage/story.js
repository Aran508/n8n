// The 3D stage for "In this town" stories. A story is data: shots with a set, a camera move, actors and effects.
// Every frame depends only on its number, so parts of a video can be drawn in parallel.
import * as THREE from 'three';
import { RoundedBoxGeometry } from '/node_modules/three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from '/node_modules/three/examples/jsm/utils/BufferGeometryUtils.js';

const W = 1080, H = 1920, PI = Math.PI;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, k) => a + (b - a) * k;
const rand = (n) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };
const EASE = { line: (k) => k, out: (k) => 1 - (1 - k) ** 3, in: (k) => k ** 2.6, io: (k) => k * k * (3 - 2 * k) };
const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0, ...extra });
const lit = (color, extra = {}) => new THREE.MeshBasicMaterial({ color, toneMapped: false, ...extra });

// fixed scenery is gathered into two meshes, so a whole town costs two draw calls
class Kit {
  constructor() { this.solid = []; this.light = []; }
  put(g, color, [x, y, z], { rot, glow } = {}) {
    g = g.index ? g.toNonIndexed() : g; if (rot) { g.rotateX(rot[0]); g.rotateY(rot[1]); g.rotateZ(rot[2]); }
    g.computeBoundingBox(); const { min, max } = g.boundingBox, c = new THREE.Color(color), p = g.attributes.position, col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const k = glow ? 1 : 0.78 + 0.22 * ((p.getY(i) - min.y) / (max.y - min.y || 1)); col.set([c.r * k, c.g * k, c.b * k], i * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.deleteAttribute('uv'); g.translate(x, y, z); (glow ? this.light : this.solid).push(g); return this;
  }
  box(w, h, d, at, color, o) { return this.put(new THREE.BoxGeometry(w, h, d), color, at, o); }
  cyl(a, b, h, at, color, o = {}) { return this.put(new THREE.CylinderGeometry(a, b, h, o.n || 14), color, at, o); }
  roof(w, h, d, [x, y, z], color, across) { const s = new THREE.Shape([[-w / 2, 0], [w / 2, 0], [0, h]].map((p) => new THREE.Vector2(...p))), g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false }); g.translate(0, 0, -d / 2); if (across) g.rotateY(PI / 2); return this.put(g, color, [x, y, z]); }
  done() {
    const out = new THREE.Group();
    if (this.solid.length) { const m = new THREE.Mesh(mergeGeometries(this.solid), std(0xffffff, { vertexColors: true })); m.castShadow = m.receiveShadow = true; out.add(m); }
    if (this.light.length) out.add(new THREE.Mesh(mergeGeometries(this.light), lit(0xffffff, { vertexColors: true })));
    return out;
  }
}

const picture = (w, h, paint) => { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
const soft = picture(128, 128, (c) => { const g = c.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.3, 'rgba(255,255,255,.45)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, 128, 128); });
const halo = (color, size, opacity = 1) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: soft, color, opacity, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })); s.scale.setScalar(size); return s; };

function mesh(parent, geo, mat, at = [0, 0, 0], rot) { const m = new THREE.Mesh(geo, mat); m.position.set(...at); if (rot) m.rotation.set(...rot); m.castShadow = m.receiveShadow = !mat.isMeshBasicMaterial; parent.add(m); return m; }
const block = (w, h, d, r = 0.06) => new RoundedBoxGeometry(w, h, d, 3, r);

// ---------- people ----------
const CROWD = { skin: [0xf2c08f, 0xd79a66, 0x9a623b, 0xf7d3ac, 0x7b4a2c], hair: [0x2a1a14, 0x6b3a1d, 0xd9a441, 0x8d2f1c, 0x1b1b26, 0xb9b3ad], top: [0xe0503f, 0x3f8fe0, 0x3fae6a, 0xe8a63a, 0x9a5fd0, 0xe87fb0, 0x4fc0c0], legs: [0x2d3a5c, 0x4a3a30, 0x3a3a44, 0x5a4a6a], style: ['short', 'long', 'cap', 'bun', 'messy', 'bald'] };
const pick = (list, n) => list[Math.floor(rand(n) * list.length)];
const stranger = (n) => ({ skin: pick(CROWD.skin, n + 1), hair: pick(CROWD.hair, n + 21), top: pick(CROWD.top, n + 41), legs: pick(CROWD.legs, n + 61), style: CROWD.style[n % 6], size: 0.92 + 0.16 * rand(n + 81) });

function paintFace(c, mood, eyes, iris) {
  c.clearRect(0, 0, 512, 512); c.lineCap = 'round'; c.lineJoin = 'round';
  const oval = (x, y, a, b, f) => { c.fillStyle = f; c.beginPath(); c.ellipse(x, y, a, b, 0, 0, 7); c.fill(); };
  const line = (w, f, p) => { c.strokeStyle = f; c.lineWidth = w; c.beginPath(); c.moveTo(p[0], p[1]); c.quadraticCurveTo(p[2], p[3], p[4], p[5]); c.stroke(); };
  const INK = '#1d1420', wide = mood === 'shock' || mood === 'scared', red = eyes && eyes !== 'none';
  for (const s of [-1, 1]) {
    const x = 256 + s * 96, y = 216;
    if (red) { const g = c.createRadialGradient(x, y, 4, x, y, 92); g.addColorStop(0, '#fff'); g.addColorStop(0.28, eyes); g.addColorStop(0.55, eyes); g.addColorStop(1, eyes.length === 7 ? eyes + '00' : 'rgba(255,0,0,0)'); oval(x, y, 92, 92, g); oval(x, y, 40, 48, eyes); oval(x, y, 15, 24, '#fff'); }
    else if (mood === 'closed' || mood === 'peace') { line(16, INK, [x - 46, y + 8, x, y + 42, x + 46, y + 8]); for (const k of [-1, 0, 1]) line(9, INK, [x + k * 32, y + 26 - Math.abs(k) * 6, x + k * 37, y + 38, x + k * 41, y + 48 - Math.abs(k) * 6]); }
    else if (mood === 'happy') line(18, INK, [x - 44, y + 18, x, y - 46, x + 44, y + 18]);
    else {
      const a = wide ? 62 : 52, b = wide ? 78 : 62; oval(x, y, a + 7, b + 7, INK); oval(x, y, a, b, '#fff');
      const p = mood === 'shock' ? 13 : mood === 'scared' ? 20 : 30; if (iris) { oval(x - s * 4, y + 6, 40, 48, INK); oval(x - s * 4, y + 6, 35, 43, iris); oval(x - s * 4, y + 16, 22, 24, 'rgba(255,255,255,.35)'); } const e = iris ? p * 0.62 : p; oval(x - s * 4, y + 6, e, e * 1.3, INK); oval(x - s * 4 - p * 0.35, y - p * 0.35, p * 0.32, p * 0.4, '#fff');
      if (mood === 'tired' || mood === 'evil' || mood === 'brave') { c.save(); c.beginPath(); c.ellipse(x, y, a + 9, b + 9, 0, 0, 7); c.clip(); c.fillStyle = '#0000'; c.globalCompositeOperation = 'destination-out'; const lid = mood === 'tired' ? 62 : 30; c.beginPath(); c.moveTo(x - 90, y - 90); c.lineTo(x + 90, y - 90); c.lineTo(x + 90, y - 62 + lid + (mood === 'tired' ? 8 * s : -s * 26)); c.lineTo(x - 90, y - 62 + lid + (mood === 'tired' ? -8 * s : s * 26)); c.fillStyle = '#000'; c.fill(); c.restore(); line(15, INK, [x - 56, y - 62 + lid + (mood === 'tired' ? -5 * s : s * 16), x, y - 62 + lid, x + 56, y - 62 + lid + (mood === 'tired' ? 5 * s : -s * 16)]); }
      if (mood === 'tired') line(9, 'rgba(90,40,90,.6)', [x - 40, y + 74, x, y + 96, x + 40, y + 74]);
    }
    const up = { shock: -62, scared: -40, brave: 14, evil: 18, tired: 6 }[mood] || 0, tilt = { scared: 22, shock: 10, brave: -30, evil: -34, tired: 16 }[mood] || 0;
    if (mood !== 'peace' && !(red && mood === 'smile')) line(20, INK, [x - s * 48, y - 100 + up - tilt, x, y - 112 + up, x + s * 50, y - 100 + up + tilt]);
  }
  if (mood === 'shock') { oval(256, 392, 48, 66, INK); oval(256, 420, 28, 28, '#c8404f'); }
  else if (mood === 'scared') { c.fillStyle = INK; c.beginPath(); c.roundRect(186, 358, 140, 62, 26); c.fill(); c.fillStyle = '#fff'; c.beginPath(); c.roundRect(196, 367, 120, 44, 16); c.fill(); for (let i = 0; i < 5; i++) line(5, INK, [212 + i * 22, 366, 212 + i * 22, 388, 212 + i * 22, 412]); line(5, INK, [196, 389, 256, 393, 316, 389]); }
  else if (mood === 'evil' || mood === 'grin') { c.fillStyle = INK; c.beginPath(); c.moveTo(128, 326); c.quadraticCurveTo(256, 380, 384, 326); c.quadraticCurveTo(350, 470, 256, 470); c.quadraticCurveTo(162, 470, 128, 326); c.fill(); c.fillStyle = '#fff'; for (let i = 0; i < 9; i++) { const x = 150 + i * 24; const y0 = 350 + 22 * Math.sin((i + 0.5) / 9 * PI); c.beginPath(); c.moveTo(x, y0 - 6); c.lineTo(x + 22, y0 - 6); c.lineTo(x + 11, y0 + 34); c.fill(); c.beginPath(); c.moveTo(x + 8, 440); c.lineTo(x + 26, 440); c.lineTo(x + 17, 412); if (i > 1 && i < 7) c.fill(); } }
  else if (mood === 'smile' || mood === 'peace') line(17, INK, [186, 366, 256, 420, 326, 366]);
  else if (mood === 'happy') { c.fillStyle = INK; c.beginPath(); c.arc(256, 350, 74, 0, PI); c.fill(); oval(256, 402, 36, 18, '#e8606e'); }
  else if (mood === 'tired' || mood === 'closed') line(15, INK, [206, 394, 256, 372, 306, 394]);
  else line(17, INK, [200, 386, 256, 380, 312, 386]);
}

const shades = () => { const g = new THREE.Group(), m = std(0x0c0c12, { roughness: 0.18, metalness: 0.3 }); for (const s of [-1, 1]) { mesh(g, block(0.36, 0.29, 0.07, 0.03), m, [s * 0.21, 0, 0]); mesh(g, block(0.05, 0.05, 0.46, 0.02), m, [s * 0.46, 0.06, -0.24]); const q = mesh(g, new THREE.PlaneGeometry(0.05, 0.2), lit(0x9fb4d8), [s * 0.21 + 0.08, 0.01, 0.037], [0, 0, -0.5]); q.castShadow = false; } mesh(g, block(0.16, 0.06, 0.06, 0.02), m, [0, 0.05, 0]); return g; };
const links = (n) => { const g = new THREE.Group(), m = std(0xa8b0c0, { metalness: 0.6, roughness: 0.35 }); for (let i = 0; i < n; i++) mesh(g, new THREE.TorusGeometry(0.085, 0.028, 6, 12), m, [0, -i * 0.13, 0], [0, i % 2 ? PI / 2 : 0, 0]); return g; };

class Person {
  constructor(L) {
    this.look = L; this.root = new THREE.Group(); this.tip = new THREE.Group(); this.root.add(this.tip); const b = (this.body = new THREE.Group()); this.tip.add(b);
    const skin = std(L.skin), top = std(L.top), legs = std(L.legs), hair = std(L.hair, { roughness: 0.85 }), shoe = std(L.shoes || 0x2a2430);
    this.legs = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * 0.2, 0.74, 0); mesh(g, block(0.37, 0.64, 0.4), legs, [0, -0.3, 0]); mesh(g, block(0.38, 0.17, 0.5), shoe, [0, -0.66, 0.05]); b.add(g); return g; });
    this.chest = new THREE.Group(); this.chest.position.y = 0.72; b.add(this.chest); mesh(this.chest, block(0.82, 0.84, 0.46, 0.09), top, [0, 0.42, 0]);
    this.arms = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * 0.55, 0.74, 0); mesh(g, block(0.29, 0.56, 0.33, 0.08), top, [0, -0.2, 0]); mesh(g, block(0.27, 0.24, 0.3, 0.08), skin, [0, -0.58, 0]); this.chest.add(g); return g; });
    const h = (this.head = new THREE.Group()); h.position.y = 0.88; this.chest.add(h); mesh(h, block(0.98, 0.9, 0.88, 0.16), skin, [0, 0.45, 0]);
    this.canvas = document.createElement('canvas'); this.canvas.width = this.canvas.height = 512; this.tex = new THREE.CanvasTexture(this.canvas); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 4;
    this.face = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.86), new THREE.MeshStandardMaterial({ map: this.tex, transparent: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 })); this.face.position.set(0, 0.43, 0.447); h.add(this.face);
    const spike = (x, y, z, r, len, rx, rz) => mesh(h, new THREE.ConeGeometry(r, len, 5), hair, [x, y, z], [rx, 0, rz]), S = L.style;
    if (S !== 'bald') { mesh(h, block(1.06, 0.3, 0.98, 0.12), hair, [0, 0.86, -0.02]); mesh(h, block(1.06, 0.66, 0.3, 0.1), hair, [0, 0.6, -0.36]); for (const s of [-1, 1]) mesh(h, block(0.12, S === 'long' ? 0.95 : 0.34, 0.6, 0.05), hair, [s * 0.52, S === 'long' ? 0.42 : 0.68, -0.1]); }
    if (S === 'messy') { for (let i = 0; i < 9; i++) spike(-0.42 + (i % 3) * 0.42, 1.06, 0.3 - Math.floor(i / 3) * 0.32, 0.23, 0.5, -0.25 + 0.5 * rand(i) - 0.3, 0.5 - (i % 3) * 0.5 + 0.3 * rand(i + 9)); for (let i = 0; i < 5; i++) spike(-0.4 + i * 0.2, 0.8, 0.47, 0.13, 0.32, PI - 0.15, 0.25 - 0.12 * i); }
    if (S === 'bun') mesh(h, new THREE.SphereGeometry(0.28, 14, 10), hair, [0, 1.12, -0.2]);
    if (S === 'long') mesh(h, block(1.0, 0.9, 0.2, 0.08), hair, [0, 0.2, -0.44]);
    if (S === 'cap') { const c = std(L.top); mesh(h, block(1.08, 0.3, 1.0, 0.12), c, [0, 0.94, 0]); mesh(h, block(0.8, 0.07, 0.4, 0.03), c, [0, 0.82, 0.62]); }
    if (S === 'tophat') { const c = std(0x15121c, { roughness: 0.4 }); mesh(h, new THREE.CylinderGeometry(0.8, 0.8, 0.09, 24), c, [0, 0.98, 0]); mesh(h, new THREE.CylinderGeometry(0.5, 0.46, 0.8, 24), c, [0, 1.38, 0]); mesh(h, new THREE.CylinderGeometry(0.49, 0.48, 0.14, 24), std(0x9b1c2c), [0, 1.1, 0]); }
    if (L.suit) { mesh(this.chest, block(0.26, 0.7, 0.05, 0.02), std(0xf4f0f4), [0, 0.46, 0.225]); mesh(this.chest, block(0.12, 0.56, 0.05, 0.02), std(0xb3202f), [0, 0.42, 0.25]); mesh(this.chest, new THREE.TorusGeometry(0.12, 0.03, 8, 20), std(0xf0bd45, { metalness: 0.5, roughness: 0.35 }), [0.2, 0.5, 0.25]); }
    if (L.moustache) mesh(h, block(0.56, 0.13, 0.08, 0.05), hair, [0, 0.25, 0.47]);
    if (L.hood) { mesh(this.chest, block(0.86, 0.28, 0.6, 0.1), std(L.hood), [0, 0.8, -0.1]); for (const s of [-1, 1]) mesh(this.chest, block(0.04, 0.3, 0.04, 0.015), std(0xffffff), [s * 0.12, 0.6, 0.25]); mesh(this.chest, block(0.5, 0.24, 0.06, 0.03), std(L.hood), [0, 0.2, 0.225]); }
    if (L.stripe) mesh(this.chest, block(0.84, 0.16, 0.48, 0.06), std(L.stripe), [0, 0.42, 0]);
    this.bottle = new THREE.Group(); mesh(this.bottle, new THREE.CylinderGeometry(0.13, 0.15, 0.32, 12), lit(0x4fd8ff)); mesh(this.bottle, new THREE.CylinderGeometry(0.06, 0.08, 0.16, 10), lit(0xc8f6ff), [0, 0.22, 0]); this.bottle.add(halo(0x39b8ff, 1.3, 0.75)); this.bottle.position.set(0, -0.72, 0.16); this.bottle.rotation.x = PI / 2; this.arms[1].add(this.bottle);
    this.all = []; this.root.traverse((m) => m.isMesh && m.material.isMeshStandardMaterial && this.all.push(m.material));
  }
  wear(glasses, chain) {
    if (glasses && !this.specs) { this.specs = shades(); this.specs.position.set(0, 0.5, 0.5); this.head.add(this.specs); this.held = shades(); this.held.position.set(0, -0.8, 0.2); this.arms[1].add(this.held); }
    if (chain && !this.links) { this.links = links(9); this.links.position.set(0, -0.66, 0.16); this.arms[1].add(this.links); }
    if (this.specs) { this.specs.visible = glasses === true; this.held.visible = glasses === 'hand'; } if (this.links) { this.links.visible = !!chain; this.links.rotation.x = -this.arms[1].rotation.x; }
  }
  mood(mood, eyes, iris = this.look.iris) { const key = mood + eyes + iris; if (key !== this.key) { this.key = key; paintFace(this.canvas.getContext('2d'), mood, eyes, iris); this.tex.needsUpdate = true; this.face.material.emissive.setHex(eyes ? 0xffffff : 0); this.face.material.emissiveMap = this.tex; this.face.material.emissiveIntensity = eyes ? 1.6 : 0; this.face.material.needsUpdate = true; } }
  act(a, t, k, seed, shade) {
    const [L, R] = this.arms, [p, q] = this.legs, j = seed * 1.7, b = Math.sin(t * 2.4 + j);
    this.tip.position.set(0, 0, 0); this.tip.rotation.set(0, 0, 0); this.body.position.set(0, 0, 0); this.body.rotation.set(0, 0, 0); this.chest.rotation.set(0, 0, 0); this.chest.scale.set(1, 1 + 0.014 * b, 1); this.head.rotation.set(0, 0, 0);
    L.rotation.set(0.05 * b, 0, -0.06); R.rotation.set(-0.05 * b, 0, 0.06); p.rotation.set(0, 0, 0); q.rotation.set(0, 0, 0); this.bottle.visible = false; const h = this.head.rotation;
    if (a === 'walk' || a === 'run') { const f = a === 'run', w = t * (f ? 15 : 7.5) + j, s = Math.sin(w), z = f ? 1.15 : 0.6; p.rotation.x = s * z; q.rotation.x = -s * z; L.rotation.x = -s * z * 1.1; R.rotation.x = s * z * 1.1; if (f) { L.rotation.z = -0.2; R.rotation.z = 0.2; } this.body.position.y = Math.abs(Math.cos(w)) * (f ? 0.16 : 0.06); this.chest.rotation.set(f ? 0.24 : 0.04, s * 0.14, 0); h.x = f ? -0.16 : 0; }
    else if (a === 'tremble') { this.body.position.x = Math.sin(t * 61 + j) * 0.018; L.rotation.set(-2.1 + 0.05 * Math.sin(t * 50), 0, 0.42); R.rotation.set(-2.1 + 0.05 * Math.cos(t * 53), 0, -0.42); h.z = Math.sin(t * 43 + j) * 0.03; }
    else if (a === 'drink') { const u = EASE.io(clamp(k * 2.2)); this.bottle.visible = true; R.rotation.set(-2.35 * u, 0, -0.5 * u); h.x = -0.3 * u; }
    else if (a === 'hold') { this.bottle.visible = true; R.rotation.set(-1.25, 0, -0.1); h.z = 0.1 * b; }
    else if (a === 'point') { const u = EASE.out(clamp(k * 3.5)); R.rotation.set(-2.2 * u, 0, 0.5 * u); L.rotation.set(-0.5, 0, -0.5); h.x = -0.12; }
    else if (a === 'warn') { R.rotation.set(-2.5 + 0.25 * Math.sin(t * 9), 0, 0.3); L.rotation.set(-1.2 + 0.2 * Math.sin(t * 7), 0, -0.5); h.set(0.05 * Math.sin(t * 9), 0.12 * Math.sin(t * 3), 0); this.chest.rotation.x = 0.08; }
    else if (a === 'fall') { const u = EASE.in(clamp(k * 2.4)); this.tip.rotation.x = -1.32 * u; this.tip.position.set(0, 0.24 * u + 0.35 * Math.sin(clamp(k * 2.4) * PI), -0.4 * u); L.rotation.set(-1.9, 0, -0.9); R.rotation.set(-1.9, 0, 0.9); p.rotation.x = -0.8 * u; q.rotation.x = -0.5 * u; h.x = 0.5 * u; }
    else if (a === 'floor') { this.tip.rotation.x = -0.95; this.tip.position.set(0, -0.32, 0); p.rotation.x = -0.75; q.rotation.x = -0.5; L.rotation.set(0.75, 0, -0.35); R.rotation.set(0.75, 0, 0.35); h.x = 0.62; this.body.position.x = Math.sin(t * 57) * 0.01; }
    else if (a === 'sleep') { this.tip.rotation.x = -PI / 2; this.tip.position.set(0, 0.3, 1.1); this.chest.scale.z = 1 + 0.06 * Math.sin(t * 2 + j); L.rotation.z = -0.25; R.rotation.z = 0.25; }
    else if (a === 'nod') { h.x = 0.3 * EASE.io(clamp(k * 1.1)) + 0.05 * b; h.z = 0.12 * Math.sin(t * 1.3); this.chest.rotation.x = 0.06 * k; this.body.rotation.z = 0.04 * Math.sin(t * 1.6); }
    else if (a === 'pull') { const u = clamp(k * 1.5), d = EASE.in(u); L.rotation.set(-2.95 + 1.1 * d, 0, 0.16); R.rotation.set(-2.75 + 1.1 * d, 0, -0.16); this.body.position.y = -0.16 * d; p.rotation.x = -0.5 * d; q.rotation.x = 0.4 * d; this.chest.rotation.x = 0.3 * d; h.x = -0.55; }
    else if (a === 'breathe') { this.chest.scale.set(1 + 0.05 * Math.sin(t * 6), 1 + 0.045 * Math.sin(t * 6), 1); h.x = 0.05 * Math.sin(t * 6); }
    else if (a === 'cheer') { L.rotation.set(-2.9, 0, -0.35); R.rotation.set(-2.9, 0, 0.35); this.body.position.y = 0.3 * Math.abs(Math.sin(t * 7 + j)); }
    else if (a === 'horror') { L.rotation.set(-2.5, 0, 0.3); R.rotation.set(-2.5, 0, -0.3); this.body.position.x = Math.sin(t * 50) * 0.012; this.chest.rotation.x = -0.12; }
    else if (a === 'summon') { L.rotation.set(-2.2 + 0.08 * b, 0, -0.75); R.rotation.set(-2.2 - 0.08 * b, 0, 0.75); h.x = -0.18; }
    else if (a === 'hide') { this.tip.position.y = -0.55; p.rotation.x = q.rotation.x = -1.45; L.rotation.set(-1.9, 0, 0.5); R.rotation.set(-1.9, 0, -0.5); this.body.position.x = Math.sin(t * 55) * 0.013; }
    else if (a === 'sneeze') { const u = k < 0.5 ? -0.35 * EASE.io(k * 2) : mix(0.75, 0, EASE.io(clamp((k - 0.56) * 2.4))); h.x = u; this.chest.rotation.x = u * 0.5; const w = k < 0.5 ? k * 2 : 1; R.rotation.set(-2.3 * w, 0, -0.5 * w); }
    else if (a === 'raise') { const u = EASE.out(clamp(k * 2.5)); R.rotation.set(-2.75 * u, 0, 0.25 * u); L.rotation.set(-0.2, 0, -0.3); h.x = -0.08 * u; }
    else if (a === 'still') this.chest.scale.y = 1;
    const dark = shade || 0; if (dark !== this.dark) { this.dark = dark; this.all.forEach((m) => { m.userData.c ||= m.color.clone(); m.color.copy(m.userData.c).multiplyScalar(1 - dark); }); }
  }
}

// ---------- monsters ----------
class Shade {
  constructor() {
    this.root = new THREE.Group(); const m = (this.mat = std(0x0d0a16, { roughness: 1, emissive: 0x2c1850, emissiveIntensity: 0.75 })), b = (this.body = new THREE.Group()); this.root.add(b);
    for (const s of [-1, 1]) mesh(b, block(0.3, 2.3, 0.32, 0.08), m, [s * 0.3, 1.15, 0]);
    mesh(b, block(1.0, 1.9, 0.5, 0.14), m, [0, 3.1, 0]); for (let i = 0; i < 5; i++) mesh(b, new THREE.ConeGeometry(0.2, 0.9, 5), m, [-0.44 + i * 0.22, 2.1, 0.1], [PI, 0, 0]);
    this.arms = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * 0.66, 3.9, 0); mesh(g, block(0.26, 1.5, 0.28, 0.08), m, [0, -0.7, 0]); const e = new THREE.Group(); e.position.y = -1.42; g.add(e); mesh(e, block(0.22, 1.4, 0.24, 0.07), m, [0, -0.65, 0]); const f = [0, 1, 2].map((i) => mesh(e, new THREE.ConeGeometry(0.085, 0.75, 5), m, [(i - 1) * 0.13, -1.62, 0], [PI, 0, (i - 1) * 0.22])); b.add(g); g.elbow = e; g.fingers = f; return g; });
    const h = (this.head = new THREE.Group()); h.position.y = 4.15; b.add(h); mesh(h, block(1.25, 1.35, 1.0, 0.16), m, [0, 0.62, 0], [0, 0, 0.09]); for (const s of [-1, 1]) mesh(h, new THREE.ConeGeometry(0.17, 0.75, 5), m, [s * 0.48, 1.5, -0.05], [0, 0, -s * 0.35]);
    this.eyeMat = lit(0xffffff); this.eyes = [-1, 1].map((s) => mesh(h, block(0.3, s > 0 ? 0.42 : 0.3, 0.06, 0.05), this.eyeMat, [s * 0.3, 0.78 + s * 0.05, 0.53], [0, 0, s * 0.16])); this.halos = [-1, 1].map((s) => { const q = halo(0xffffff, 1.5, 0.8); q.position.set(s * 0.3, 0.78, 0.7); h.add(q); return q; });
    const c = new THREE.Shape(); c.moveTo(-0.42, 0.1); for (let i = 0; i <= 8; i++) c.lineTo(-0.42 + i * 0.105, i % 2 ? 0.0 : 0.12); for (let i = 8; i >= 0; i--) c.lineTo(-0.42 + i * 0.105, i % 2 ? -0.03 : -0.16); this.mouth = mesh(h, new THREE.ShapeGeometry(c), this.eyeMat, [0, 0.27, 0.53]);
  }
  act(a, t, k, eyes) {
    const [L, R] = this.arms, col = new THREE.Color(eyes || '#ffffff'); this.eyeMat.color.copy(col); this.halos.forEach((q) => { q.material.color.copy(col); q.material.opacity = 0.75 + 0.2 * Math.sin(t * 5); });
    const b = Math.sin(t * 1.9); this.body.position.y = 0.05 * b; this.body.rotation.set(0.05, 0, 0.02 * b); this.head.rotation.set(0.12, 0.05 * b, 0.12 * Math.sin(t * 1.1)); L.rotation.set(-0.12 + 0.05 * b, 0, -0.14); R.rotation.set(-0.12 - 0.05 * b, 0, 0.14); L.elbow.rotation.set(-0.35, 0, 0); R.elbow.rotation.set(-0.35, 0, 0); R.fingers.forEach((f) => f.scale.set(1, 1, 1)); this.mouth.scale.set(1, 1, 1);
    if (a === 'point') { const u = EASE.io(clamp(k * 2.6)); R.rotation.set(mix(-0.12, -1.65, u), 0, 0.1); R.elbow.rotation.x = mix(-0.35, 0, u); R.fingers.forEach((f, i) => f.scale.set(1, i === 1 ? 1.3 : mix(1, 0.35, u), 1)); }
    else if (a === 'aim') { const u = EASE.io(clamp(k * 2.6)); R.rotation.set(0.25 * u, 0, mix(0.14, 1.85, u)); R.elbow.rotation.x = mix(-0.35, 0, u); R.fingers.forEach((f, i) => f.scale.set(1, i === 1 ? 1.4 : mix(1, 0.3, u), 1)); this.head.rotation.set(0.05, 0.45 * u, 0.1); }
    else if (a === 'knock') { const w = Math.max(0, Math.sin(clamp(k * 1.5) * PI * 6)); R.rotation.set(-1.5 - 0.1 * w, 0, -0.1); R.elbow.rotation.x = -0.75 + 0.7 * w; }
    else if (a === 'loom') { this.body.rotation.x = 0.16; L.rotation.set(-1.3, 0, -0.75); R.rotation.set(-1.3, 0, 0.75); L.elbow.rotation.x = R.elbow.rotation.x = -0.9 + 0.12 * b; this.mouth.scale.set(1.25, 1.5 + 0.2 * Math.sin(t * 13), 1); }
    else if (a === 'no') { this.head.rotation.y = 0.55 * Math.sin(t * 9); L.rotation.set(-1.0, 0, -0.35); R.rotation.set(-1.0, 0, 0.35); L.elbow.rotation.x = R.elbow.rotation.x = -1.1; }
    else if (a === 'whisper') { this.head.rotation.set(0.2, 0, 0.16); this.mouth.scale.y = 0.7 + 0.7 * Math.abs(Math.sin(t * 9)); }
    else if (a === 'wave') { R.rotation.set(-2.7, 0, 0.35 + 0.25 * Math.sin(t * 8)); }
  }
}
class Beast {
  constructor() {
    this.root = new THREE.Group(); const m = std(0x140d22, { roughness: 0.9, emissive: 0x3c1868, emissiveIntensity: 0.7 }), horn = std(0x3a2a4a), tooth = std(0xe8dcc8); const r = this.root;
    mesh(r, block(5.2, 3.1, 3.2, 0.4), m, [0, 4.3, 0]); mesh(r, block(8.5, 3.4, 2.6, 0.5), m, [0, 1.6, -1.2]);
    for (const s of [-1, 1]) { mesh(r, new THREE.ConeGeometry(0.55, 2.9, 6), horn, [s * 2.1, 6.7, -0.2], [0, 0, -s * 0.5]); mesh(r, new THREE.ConeGeometry(0.4, 1.7, 6), horn, [s * 0.9, 6.4, 0], [0.2, 0, -s * 0.2]); }
    this.lid = lit(0xffffff); this.eyes = [[-1.35, 4.9, 0.95], [1.35, 4.9, 0.95], [-0.45, 5.55, 0.5], [0.45, 5.55, 0.5]].map(([x, y, s]) => { const g = new THREE.Group(); g.position.set(x, y, 1.66); mesh(g, new THREE.CircleGeometry(s * 0.62, 24), lit(0xff2a1c)); mesh(g, new THREE.PlaneGeometry(s * 0.16, s * 0.95), lit(0x14060a), [0, 0, 0.02]); g.halo = halo(0xff3018, s * 4, 0.8); g.add(g.halo); r.add(g); return g; });
    const j = (this.jaw = new THREE.Group()); j.position.set(0, 3.2, 0.4); r.add(j); mesh(j, block(4.4, 0.8, 2.7, 0.25), m, [0, -0.4, 0.2]); this.throat = mesh(r, block(3.9, 1.6, 0.2, 0.05), lit(0x7a1420), [0, 2.9, 0.7]);
    for (let i = 0; i < 8; i++) { mesh(r, new THREE.ConeGeometry(0.2, 0.8, 5), tooth, [-1.9 + i * 0.543, 2.6, 1.5], [PI, 0, 0]); mesh(j, new THREE.ConeGeometry(0.18, 0.7, 5), tooth, [-1.65 + i * 0.47, 0.2, 1.4]); }
    this.arms = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * 4.1, 2.8, 0); mesh(g, block(1.2, 3.2, 1.3, 0.3), m, [0, -1, 1], [-0.75, 0, 0]); for (let i = 0; i < 3; i++) mesh(g, new THREE.ConeGeometry(0.24, 1.2, 5), tooth, [(i - 1) * 0.42, -2.1, 2.7], [PI / 2 + 0.5, 0, 0]); r.add(g); return g; });
  }
  act(a, t, k) {
    const open = a === 'asleep' ? 0.03 : a === 'wake' ? EASE.out(clamp(k * 3 - 0.2)) : 1, roar = a === 'wake' ? EASE.io(clamp(k * 2.2 - 0.7)) : a === 'roar' ? 1 : 0;
    this.eyes.forEach((g) => { g.scale.set(1, Math.max(0.05, open), 1); g.halo.material.opacity = 0.8 * open; }); this.jaw.position.y = 3.2 - 1.25 * roar - 0.06 * Math.sin(t * 40) * roar; this.throat.visible = roar > 0.05; this.arms.forEach((g, i) => { g.rotation.x = -0.5 * roar + 0.05 * Math.sin(t * 3 + i); });
    this.root.scale.setScalar(1 + 0.02 * Math.sin(t * 1.8) + 0.06 * roar); this.root.rotation.z = 0.02 * Math.sin(t * 30) * roar;
  }
}
class Tentacles {
  constructor() { this.root = new THREE.Group(); const m = std(0x120a1c, { emissive: 0x7a1c96, emissiveIntensity: 0.8 }); this.list = [...Array(10).keys()].map((i) => ({ a: (i / 10) * 2 * PI + 0.2, parts: [...Array(15).keys()].map((n) => mesh(this.root, block(1, 1, 1, 0.16), m)) })); }
  grow(t, k) { this.list.forEach(({ a, parts }, i) => { let x = Math.cos(a) * 1.35, y = Math.sin(a) * 1.5, d = a; const reach = EASE.out(clamp(k * 1.25 - 0.02 * i)) * parts.length; parts.forEach((m, n) => { const s = 0.62 * (1 - n / 16); d += 0.17 * Math.sin(t * 2.6 + n * 0.55 + i * 2) + (i % 2 ? 0.05 : -0.05); const l = s * 0.8 * clamp(reach - n); x += Math.cos(d) * l; y += Math.sin(d) * l; m.visible = reach > n; m.position.set(x, y, 0.25 + 0.04 * n); m.rotation.z = d; m.scale.set(s * 1.05, s * 0.85, s * 0.8); }); }); }
}

// ---------- small horned monsters, a shadow that answers, things on the floor ----------
class Imp {
  constructor(n) {
    this.n = n; const v = n % 4, skin = [0x4a3f8c, 0x2f6f84, 0x7a3f86, 0x3f5aa0][v], dark = [0x342c66, 0x215062, 0x582c62, 0x2c4078][v], horn = 0xe6d2a8; this.big = 0.88 + 0.26 * rand(n + 5); this.root = new THREE.Group(); const b = (this.body = new THREE.Group()); this.root.add(b); const wrap = (k, parent) => { const g = k.done(); parent.add(g); return g; };
    let k = new Kit(); k.put(block(1.0, 0.85, 0.75, 0.2), skin, [0, 0.78, 0]); k.put(block(0.62, 0.55, 0.1, 0.05), 0xb9a6d8, [0, 0.74, 0.36]); for (let i = 0; i < 3; i++) k.put(new THREE.ConeGeometry(0.1, 0.34, 5), horn, [0, 0.55 + i * 0.27, -0.46], { rot: [-1.3, 0, 0] }); wrap(k, b);
    this.legs = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * 0.27, 0.42, 0); k = new Kit(); k.put(block(0.32, 0.4, 0.34, 0.08), dark, [0, -0.18, 0]); k.put(block(0.38, 0.16, 0.52, 0.06), dark, [0, -0.34, 0.1]); wrap(k, g); b.add(g); return g; });
    this.arms = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * 0.6, 1.02, 0); k = new Kit(); k.put(block(0.26, 0.66, 0.28, 0.09), skin, [0, -0.26, 0]); for (let i = -1; i < 2; i++) k.put(new THREE.ConeGeometry(0.055, 0.24, 5), horn, [i * 0.09, -0.68, 0.04], { rot: [PI, 0, 0] }); wrap(k, g); b.add(g); return g; });
    const h = (this.head = new THREE.Group()); h.position.y = 1.12; b.add(h); k = new Kit(); k.put(block(1.3, 1.0, 1.0, 0.22), skin, [0, 0.5, 0]); k.put(block(1.0, 0.34, 0.12, 0.05), dark, [0, 0.22, 0.47]);
    for (const s of [-1, 1]) { const up = 0.55 + 0.35 * rand(n + s); limb(k, [s * 0.42, 0.9, 0], [s * 0.72, 1.2, 0], 0.17, 0.12, horn); limb(k, [s * 0.72, 1.2, 0], [s * 0.66, 1.2 + up, 0.05], 0.12, 0.02, horn); k.put(new THREE.ConeGeometry(0.17, 0.5, 4), skin, [s * 0.82, 0.55, -0.05], { rot: [0, 0, -s * 1.35] }); } wrap(k, h);
    this.eyeMat = lit(0xffc83a); this.ink = lit(0x140c1c); this.eyes = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * 0.29, 0.62, 0.515); mesh(g, new THREE.CircleGeometry(0.2, 20), this.eyeMat); g.dot = mesh(g, new THREE.CircleGeometry(0.08, 14), this.ink, [-s * 0.02, 0, 0.012]); g.dot.scale.y = 1.6; h.add(g); return g; }); this.halos = [-1, 1].map((s) => { const q = halo(0xffc83a, 0.95, 0.5); q.position.set(s * 0.29, 0.62, 0.6); h.add(q); return q; });
    this.brows = [-1, 1].map((s) => mesh(h, block(0.42, 0.1, 0.1, 0.03), std(dark), [s * 0.29, 0.86, 0.52])); this.mouth = new THREE.Group(); this.mouth.position.set(0, 0.22, 0.54); h.add(this.mouth); mesh(this.mouth, new THREE.PlaneGeometry(0.72, 0.2), this.ink); for (let i = 0; i < 5; i++) mesh(this.mouth, new THREE.ConeGeometry(0.065, 0.16, 4), lit(0xf4ead2), [-0.28 + i * 0.14, i % 2 ? -0.05 : 0.05, 0.02], [i % 2 ? 0 : PI, 0, 0]);
  }
  act(a, t, k, eyes) {
    const j = this.n * 1.3, b = Math.sin(t * 2.6 + j), [L, R] = this.arms, [p, q] = this.legs, h = this.head, soft = ['sit', 'bow', 'calm', 'leave'].includes(a), col = new THREE.Color(eyes || '#ffc83a'); this.eyeMat.color.copy(col); this.halos.forEach((e) => { e.material.color.copy(col); }); this.root.scale.multiplyScalar(this.big);
    this.body.position.set(0, 0, 0); this.body.rotation.set(0, 0, 0); h.rotation.set(0, 0, 0.03 * b); L.rotation.set(0.08 * b, 0, -0.16); R.rotation.set(-0.08 * b, 0, 0.16); p.rotation.set(0, 0, 0); q.rotation.set(0, 0, 0); this.mouth.scale.y = soft ? 0.45 : 1; this.brows.forEach((m, i) => { m.rotation.z = (i ? 1 : -1) * (soft ? -0.22 : 0.35); m.position.y = soft ? 0.93 : 0.86; }); this.eyes.forEach((e) => { e.scale.y = (t + j) % 3.1 < 0.1 && a !== 'freeze' ? 0.1 : 1; });
    if (a === 'loom') { L.rotation.set(-1.9 + 0.12 * b, 0, -0.5); R.rotation.set(-1.9 - 0.12 * b, 0, 0.5); this.mouth.scale.y = 1.7 + 0.3 * Math.sin(t * 13 + j); this.body.rotation.x = 0.12; this.body.position.y = 0.08 * Math.abs(Math.sin(t * 6 + j)); }
    else if (a === 'freeze') { L.rotation.set(-1.7, 0, -0.5); R.rotation.set(-1.2, 0, 0.5); h.rotation.z = 0; }
    else if (a === 'sit') { const u = EASE.io(clamp(k * 3)); this.body.position.y = -0.36 * u + 0.12 * Math.sin(u * PI); p.rotation.set(-1.45 * u, 0.25, 0); q.rotation.set(-1.45 * u, -0.25, 0); L.rotation.set(-0.55 * u, 0, 0.2); R.rotation.set(-0.55 * u, 0, -0.2); h.rotation.set(-0.1 * u, 0, 0.14 * Math.sin(t * 1.6 + j)); }
    else if (a === 'bow') { const u = EASE.io(clamp(k * 1.8)); this.body.rotation.x = 0.34 * u; h.rotation.x = 0.1 * u; L.rotation.set(-0.9 * u, 0, 0.5 * u); R.rotation.set(-0.4 * u, 0, 0.3); }
    else if (a === 'guard') { L.rotation.set(-0.2, 0, -1.35 + 0.06 * b); R.rotation.set(-0.2, 0, 1.35 + 0.06 * b); }
    else if (a === 'talk' || a === 'warn') { this.mouth.scale.y = 0.6 + 1.3 * Math.abs(Math.sin(t * 9)); h.rotation.set(0.05, 0.08 * Math.sin(t * 2), 0.05 * b); if (a === 'warn') { const u = EASE.out(clamp(k * 3)); R.rotation.set(-1.5 * u, 0, 0.9 * u); L.rotation.set(-0.8, 0, 0.3); } }
    else if (a === 'walk' || a === 'leave' || a === 'run') { const f = a === 'run' ? 14 : 8, w = Math.sin(t * f + j); p.rotation.x = 0.7 * w; q.rotation.x = -0.7 * w; L.rotation.x = -0.6 * w; R.rotation.x = 0.6 * w; this.body.position.y = 0.09 * Math.abs(Math.cos(t * f + j)); this.body.rotation.z = 0.07 * w; }
  }
}
class Shadow { // a flat black copy of a child on a wall
  constructor() {
    this.root = new THREE.Group(); const m = (this.mat = new THREE.MeshBasicMaterial({ color: 0x05060f, fog: false })), b = (this.body = new THREE.Group()), flat = (parent, w, h, x, y, z = 0) => mesh(parent, new THREE.PlaneGeometry(w, h), m, [x, y, z]); this.root.add(b); for (const s of [-1, 1]) flat(b, 0.38, 0.8, s * 0.2, 0.4); flat(b, 0.86, 0.9, 0, 1.2, 0.002);
    this.arms = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * 0.55, 1.5, 0.004); flat(g, 0.29, 0.92, 0, -0.38); for (let i = -1; i < 2; i++) mesh(g, new THREE.ConeGeometry(0.06, 0.42, 3), m, [i * 0.1, -1, 0], [PI, 0, 0]).scale.z = 0.05; b.add(g); g.claws = g.children.slice(1); return g; });
    const h = (this.head = new THREE.Group()); h.position.set(0, 1.62, 0.006); b.add(h); flat(h, 1.06, 1.0, 0, 0.5); for (let i = 0; i < 6; i++) mesh(h, new THREE.ConeGeometry(0.2, 0.5, 3), m, [-0.45 + i * 0.18, 1.12, 0], [0, 0, 0.45 - i * 0.18]).scale.z = 0.05;
    this.glow = lit(0x49b4ff, { fog: false }); this.eyes = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * 0.22, 0.55, 0.02); mesh(g, new THREE.CircleGeometry(0.14, 20), this.glow); const q = halo(0x3fa0ff, 0.9, 0.7); q.position.z = 0.35; g.add(q); h.add(g); return g; }); this.mouth = mesh(h, jagged(0.62, 0.3, 8), this.glow, [0, 0.2, 0.02]);
  }
  act(a, t, k) {
    const u = a === 'no' ? EASE.out(clamp(k * 4)) : 0, [L, R] = this.arms; this.eyes.forEach((e) => { e.visible = u > 0; e.scale.set(1, Math.max(0.05, u), 1); }); this.mouth.visible = u > 0.3; this.mouth.scale.y = 0.6 + 0.8 * Math.abs(Math.sin(t * 9)); this.body.scale.setScalar(1 + 0.22 * u); this.body.position.z = 0.4 * u; this.head.rotation.z = u * 0.16 * Math.sin(t * 7) + 0.02 * Math.sin(t * 2); L.rotation.z = -0.08 - 2.1 * u; R.rotation.z = 0.08 + 2.1 * u; for (const g of this.arms) g.claws.forEach((c) => { c.visible = u > 0.1; });
  }
}
class Thing { // glasses that fall and crack, or a birthday cake
  constructor(kind) {
    this.kind = kind; this.root = new THREE.Group(); if (kind === 'glasses') { this.g = shades(); this.g.scale.setScalar(1.6); this.root.add(this.g); this.cracks = new THREE.Group(); this.g.add(this.cracks); for (const s of [-1, 1]) for (let i = 0; i < 6; i++) mesh(this.cracks, new THREE.PlaneGeometry(0.012, 0.13 + 0.08 * rand(i)), lit(0xdff0ff), [s * 0.21 + 0.06 * Math.cos(i * 1.05 + 0.4), 0.055 * Math.sin(i * 1.05 + 0.4), 0.042], [0, 0, i * 1.05 + 0.4 + PI / 2]); return; }
    const k = new Kit(); k.cyl(0.85, 0.85, 0.5, [0, 0.25, 0], 0xf6a8c4, { n: 28 }); k.cyl(0.6, 0.6, 0.4, [0, 0.7, 0], 0xfff0dc, { n: 28 }); for (let i = 0; i < 14; i++) k.put(new THREE.SphereGeometry(0.1, 8, 6), 0xffffff, [Math.cos(i * 0.449) * 0.84, 0.5, Math.sin(i * 0.449) * 0.84]); for (let i = 0; i < 10; i++) { const x = Math.cos(i * 0.628) * 0.42, z = Math.sin(i * 0.628) * 0.42; k.cyl(0.035, 0.035, 0.3, [x, 1.03, z], [0x4fa8ff, 0xffd23c, 0xff6a8a][i % 3], { n: 6 }); k.put(new THREE.ConeGeometry(0.05, 0.16, 6), 0xffc04a, [x, 1.26, z], { glow: true }); const h = halo(0xffa030, 0.5, 0.6); h.position.set(x, 1.28, z); this.root.add(h); } this.root.add(k.done());
  }
  act(a, t, k) { if (this.kind !== 'glasses') return; const u = clamp(k / 0.45), d = clamp((k - 0.45) * 5); this.g.position.y = 0.42 + 2.6 * (1 - u * u) + 0.25 * Math.sin(d * PI); this.g.rotation.set(mix(3, -0.85, u) + 0.2 * Math.sin(d * PI), mix(1.5, 0.2, u), mix(2, 0.12, u)); this.cracks.visible = k >= 0.45; }
}

// ---------- the forest ----------
const limb = (kit, a, b, r1, r2, color) => { const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), g = new THREE.CylinderGeometry(r2, r1, d.length(), 6).toNonIndexed(); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())); return kit.put(g, color, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]); };
const jagged = (w, h, n) => { const c = new THREE.Shape(); c.moveTo(-w / 2, h / 2); for (let i = 1; i <= n; i++) c.lineTo(-w / 2 + i * w / n, i % 2 ? h * 0.12 : h / 2); for (let i = n; i >= 0; i--) c.lineTo(-w / 2 + i * w / n, i % 2 ? -h * 0.2 : -h / 2); return new THREE.ShapeGeometry(c); };
class Tree {
  static shapes = [];
  constructor(n) {
    this.n = n; const v = n % 4; Tree.shapes[v] ||= (() => {
      const k = new Kit(), bark = [0x5e4334, 0x4f3a30, 0x664a38, 0x57402f][v], leaf = [0x2f6a4a, 0x28604c, 0x3a7048, 0x24584a][v]; k.cyl(0.42, 0.78, 4.8, [0, 2.4, 0], bark, { n: 7 }); for (let i = 0; i < 5; i++) { const a = i * 1.257 + v; limb(k, [Math.cos(a) * 0.4, 0.5, Math.sin(a) * 0.4], [Math.cos(a) * 1.35, -0.1, Math.sin(a) * 1.35], 0.26, 0.07, bark); }
      for (const q of [-1, 1]) { const e = [q * 1.7, 3.9 + 0.5 * rand(v + q), 0.35], h = [q * 2.35, 3.0 + 0.9 * rand(v + 3 * q), 1.1]; limb(k, [q * 0.3, 3.2, 0], e, 0.22, 0.14, bark); limb(k, e, h, 0.14, 0.08, bark); for (let i = -1; i < 2; i++) limb(k, h, [h[0] + q * 0.3 + i * 0.24, h[1] - 0.65, h[2] + 0.35], 0.07, 0.015, bark); }
      for (let i = 0; i < 6; i++) { const a = i * 1.05 + v, u = 1.1 + 0.5 * rand(i + v * 9), b = 1.7 + 0.8 * rand(i + v * 7); k.box(b, b * 0.75, b, [i < 5 ? Math.cos(a) * u : 0, i < 5 ? 5 + 0.8 * rand(i + v) : 6.5, i < 5 ? Math.sin(a) * u - 0.3 : -0.2], i % 2 ? leaf : new THREE.Color(leaf).multiplyScalar(1.25).getHex()); }
      return k.done().children[0];
    })();
    this.root = new THREE.Group(); this.root.add(Tree.shapes[v].clone()); const f = (this.face = new THREE.Group()); f.position.set(0, 2.55, 0.66); f.rotation.x = -0.07; this.root.add(f); this.mat = lit(0x120b0a);
    this.eyes = [-1, 1].map((q) => { const m = mesh(f, new THREE.CircleGeometry(0.2, 5), this.mat, [q * 0.27, 0.26, 0.02], [0, 0, q * 0.35]); m.scale.y = 0.75; return m; }); this.glad = [-1, 1].map((q) => mesh(f, new THREE.TorusGeometry(0.15, 0.045, 6, 12, PI), this.mat, [q * 0.27, 0.2, 0.02])); this.mouth = mesh(f, jagged(0.78, 0.42, 6), this.mat, [0, -0.32, 0.03]); this.smile = mesh(f, new THREE.TorusGeometry(0.27, 0.05, 6, 16, PI), this.mat, [0, -0.2, 0.04], [0, 0, PI]);
    this.halos = [-1, 1].map((q) => { const h = halo(0xffffff, 1.3, 0.7); h.position.set(q * 0.27, 0.26, 0.15); f.add(h); return h; });
  }
  act(a, t, k, eyes) {
    const glad = a === 'smile', on = eyes && eyes !== 'none'; this.mat.color.set(on ? eyes : '#1a100c'); this.eyes.forEach((m) => { m.visible = !glad; }); this.glad.forEach((m) => { m.visible = glad; }); this.mouth.visible = !glad; this.smile.visible = glad; this.halos.forEach((h) => { h.visible = !!on; h.material.color.set(on ? eyes : '#000'); }); this.mouth.scale.y = 1 + (a === 'talk' ? 0.6 * Math.abs(Math.sin(t * 9 + this.n)) : 0);
  }
}
class Deer {
  constructor() {
    this.root = new THREE.Group(); const r = this.root, bark = 0x6b4a36, dark = 0x4a3428, moss = 0x4a8a56, wrap = (k, parent, at = [0, 0, 0]) => { const g = k.done(); g.position.set(...at); parent.add(g); g.children[0].material.emissive.setHex(0x4a3020); g.children[0].material.emissiveIntensity = 0.75; return g; };
    let k = new Kit(); k.box(2, 1.9, 3.9, [0, 4.1, -0.4], bark); k.box(2.15, 1.5, 1.5, [0, 4.2, 1.1], dark); for (let i = 0; i < 7; i++) k.box(0.7 + 0.5 * rand(i), 0.35, 0.8, [(rand(i + 5) - 0.5) * 1.5, 5.08, 1.2 - i * 0.55], i % 2 ? moss : 0x3a7048); for (let i = 0; i < 6; i++) limb(k, [(i % 2 ? 1 : -1) * 0.98, 4.7, 1.2 - i * 0.5], [(i % 2 ? 1 : -1) * 1.08, 3.3, 1 - i * 0.5], 0.08, 0.05, dark); wrap(k, r);
    this.legs = [[-0.7, 1.1], [0.7, 1.1], [-0.7, -1.9], [0.7, -1.9]].map(([x, z]) => { const g = new THREE.Group(); g.position.set(x, 3.4, z); k = new Kit(); limb(k, [0, 0.2, 0], [0, -1.6, -0.2], 0.36, 0.2, bark); limb(k, [0, -1.6, -0.2], [0, -3.2, 0.05], 0.2, 0.15, dark); k.box(0.42, 0.34, 0.5, [0, -3.22, 0.1], 0x2a1c18); wrap(k, g); r.add(g); return g; });
    const n = (this.neck = new THREE.Group()); n.position.set(0, 4.6, 1.5); r.add(n); k = new Kit(); limb(k, [0, -0.4, 0], [0, 2.3, 0.2], 0.72, 0.42, bark); for (let i = 0; i < 5; i++) limb(k, [(i - 2) * 0.24, 0.5 + 0.2 * (i % 2), 0.5], [(i - 2) * 0.26, -0.6, 0.75], 0.13, 0.02, moss); wrap(k, n);
    const h = (this.head = new THREE.Group()); h.position.set(0, 2.35, 0.2); n.add(h); k = new Kit(); k.box(1.25, 1.2, 1.2, [0, 0.35, 0], bark); k.box(0.72, 0.46, 0.8, [0, -0.02, 0.9], 0x9a7454); k.box(0.42, 0.2, 0.16, [0, 0.12, 1.28], 0x1c1210); k.box(0.7, 0.2, 0.7, [0, 1, 0.05], moss); for (const q of [-1, 1]) { limb(k, [q * 0.55, 0.6, -0.1], [q * 1.35, 0.95, -0.15], 0.26, 0.05, 0x7d5a42); k.box(0.5, 0.16, 0.2, [q * 0.36, 0.86, 0.6], dark, { rot: [0, 0, -q * 0.3] }); }
    for (const q of [-1, 1]) { const P = [[0.34, 0.9, -0.1], [0.85, 1.9, -0.2], [1.6, 2.7, -0.1], [2.0, 3.7, 0.1]].map(([x, y, z]) => [q * x, 0.9 + (y - 0.9) * 0.68, z]); P.slice(1).forEach((b, i) => limb(k, P[i], b, 0.2 - i * 0.045, 0.15 - i * 0.045, 0x8a6a4c)); for (const [a, b] of [[1, [0.5, 2.9, 0.4]], [1, [1.7, 1.9, 0.5]], [2, [1.2, 3.8, 0.2]], [2, [2.6, 2.9, 0.3]], [3, [1.6, 4.4, 0.1]], [3, [2.6, 4.3, 0]]]) limb(k, P[a], [q * b[0], 0.9 + (b[1] - 0.9) * 0.68, b[2]], 0.1, 0.02, 0xa8845e); k.box(0.4, 0.3, 0.4, [q * 1.6, 2.1, -0.1], moss); } wrap(k, h);
    this.jaw = new THREE.Group(); this.jaw.position.set(0, -0.2, 0.5); h.add(this.jaw); mesh(this.jaw, block(0.62, 0.18, 0.8, 0.05), std(0x7d5a42, { emissive: 0x4a3020, emissiveIntensity: 0.6 }), [0, -0.1, 0.35]); mesh(h, block(0.52, 0.2, 0.7, 0.04), lit(0x5a1810), [0, -0.24, 0.8]);
    this.eyeMat = lit(0xff8a2a); this.halos = [-1, 1].map((q) => { const e = mesh(h, new THREE.SphereGeometry(0.2, 14, 10), this.eyeMat, [q * 0.4, 0.58, 0.6]); e.scale.set(1, 0.8, 0.4); mesh(h, new THREE.CircleGeometry(0.07, 12), lit(0x2a0a04), [q * 0.38, 0.57, 0.69]).scale.x = 0.55; const g = halo(0xff7a20, 1.15, 0.6); g.position.set(q * 0.4, 0.58, 0.66); h.add(g); return g; });
  }
  act(a, t, k, eyes) {
    const b = Math.sin(t * 1.8), col = new THREE.Color(eyes || '#ff8a2a'); this.eyeMat.color.copy(col); this.halos.forEach((q) => { q.material.color.copy(col); q.material.opacity = 0.5 + 0.12 * Math.sin(t * 6); }); this.legs.forEach((l) => l.rotation.set(0, 0, 0)); this.jaw.rotation.x = 0.03; let bend = 0.12 + 0.03 * b, turn = 0.05 * b;
    if (a === 'bend') bend = mix(0.1, 1.05, EASE.io(clamp(k * 1.5))); else if (a === 'talk' || a === 'talkhigh') { bend = (a === 'talk' ? 1.05 : 0.35) + 0.04 * b; this.jaw.rotation.x = 0.1 + 0.38 * Math.abs(Math.sin(t * 8)); } else if (a === 'back') turn = 0.9 * EASE.io(clamp(k * 1.6)); else if (a === 'run') { this.legs.forEach((l, i) => { l.rotation.x = 0.75 * Math.sin(t * 11 + (i < 2 ? 0 : 2) + (i % 2) * 0.5); }); bend = 0.5 + 0.12 * Math.sin(t * 11); }
    this.root.position.y += a === 'run' ? 0.4 * Math.abs(Math.sin(t * 5.5)) : 0; this.neck.rotation.set(bend, turn * 0.5, 0); this.head.rotation.set(-bend + 0.1, turn * 0.6, 0.05 * Math.sin(t * 1.2));
  }
}

// ---------- sets ----------
const LIGHTS = {
  rednight: { top: 0x0d0820, low: 0x5c1a2c, fog: [0x4a1c3c, 12, 95], sky: 0xa49cf0, ground: 0x5a2a40, amb: 2.2, key: 0xff9a78, power: 3.6, from: [5, 14, -12], fill: 0x7f9cff, fillPower: 1.25, moon: 0xff3b2a, stars: 1 },
  bluenight: { top: 0x070a20, low: 0x24386e, fog: [0x141f42, 14, 90], sky: 0x8fa6ff, ground: 0x2c2c50, amb: 2.0, key: 0xa9c2ff, power: 2.9, from: [-6, 14, 9], fill: 0xffa860, fillPower: 0.7, moon: 0xff3b2a, stars: 1 },
  room: { top: 0x0d0820, low: 0x5c1a2c, fog: [0x32122a, 18, 80], sky: 0x9a94e0, ground: 0x5a3a50, amb: 1.6, key: 0xffd0a0, power: 2.0, from: [-3, 6, 6], fill: 0xff4a3a, fillPower: 1.3, moon: 0xff3b2a, stars: 1 },
  tower: { top: 0x0a0a1c, low: 0x141430, fog: [0x0f0f26, 12, 40], sky: 0x7a86d8, ground: 0x2a2040, amb: 1.7, key: 0xffc27a, power: 2.8, from: [4, 11, 9], fill: 0xff3a2a, fillPower: 1.4, moon: 0, stars: 0 },
  dawn: { top: 0x5b8fe0, low: 0xffc98a, fog: [0xffcf9c, 30, 150], sky: 0xfff2e0, ground: 0xb08a68, amb: 1.9, key: 0xffd79a, power: 3.2, from: [9, 11, 9], fill: 0xffb0a0, fillPower: 0.6, moon: 0, sun: 1, stars: 0 },
  morning: { top: 0x5b8fe0, low: 0xffc98a, fog: [0xffcf9c, 30, 150], sky: 0xfff2e0, ground: 0x9a7a60, amb: 1.5, key: 0xffd79a, power: 2.7, from: [5, 7, 7], fill: 0x9ab0ff, fillPower: 0.6, moon: 0, sun: 1, stars: 0 },
};
LIGHTS.school = { top: 0x0a1214, low: 0x1a2c2c, fog: [0x14262a, 9, 40], sky: 0xb8e0d0, ground: 0x2c3a3c, amb: 1.7, key: 0xe0ffe4, power: 2.2, from: [2, 9, 7], fill: 0x6a8cff, fillPower: 1.1, moon: 0, stars: 0 };
LIGHTS.hall = { ...LIGHTS.school, amb: 2.3, power: 2.4, from: [0.5, 0.95, 10] };
LIGHTS.alarm = { ...LIGHTS.hall, low: 0x3a0c10, fog: [0x3a1014, 9, 42], sky: 0xffa090, ground: 0x4a1a1c, key: 0xffc8a0, fill: 0xff2a20, fillPower: 2 };
LIGHTS.forest = { top: 0x050d1a, low: 0x2a6a66, fog: [0x17403f, 12, 80], sky: 0x9fdcd0, ground: 0x30443a, amb: 2.0, key: 0xc4e0ff, power: 2.8, from: [-5, 10, 9], fill: 0xffa050, fillPower: 1, moon: 0xe6f6ff, glow: 0x7fd8e8, stars: 1 };
LIGHTS.watch = { ...LIGHTS.forest, from: [4, 8, -10], amb: 2.2 };
LIGHTS.dayback = { ...LIGHTS.morning, from: [-5, 8, -8], amb: 1.8 };
LIGHTS.frost = { top: 0x0a0a2c, low: 0x3a4fae, fog: [0x232c6e, 16, 85], sky: 0xa8b4ff, ground: 0x34346a, amb: 2.1, key: 0xc8dcff, power: 2.8, from: [-5, 11, 9], fill: 0x5a7aff, fillPower: 1.2, moon: 0xd8ecff, glow: 0x4f9cff, stars: 1 };
LIGHTS.frostback = { ...LIGHTS.frost, from: [4, 8, -10] };
LIGHTS.party = { ...LIGHTS.frost, top: 0x1c1030, low: 0x4a2a50, fog: [0x3a2244, 14, 60], sky: 0xffd8c0, ground: 0x6a4a50, amb: 1.7, key: 0xffd0a0, power: 2.2, from: [2, 4, 8], fill: 0x7a90ff, fillPower: 1 };
LIGHTS.moonlit = { ...LIGHTS.frost, amb: 1.35, power: 1.7, from: [-3, 5, 8] };
LIGHTS.moonface = { ...LIGHTS.moonlit, amb: 1.7, power: 2, from: [2, 1.2, -1.6] };
LIGHTS.dread = { ...LIGHTS.morning, top: 0x140510, low: 0x3a0c14, fog: [0x2a0a12, 14, 60], sky: 0xb06a78, ground: 0x2a0c14, amb: 0.7, key: 0xff6a58, power: 1.5, fill: 0xff2a20, fillPower: 1.6 };
LIGHTS.dreadback = { ...LIGHTS.dread, from: [3, 5, -9], sky: 0xc890a0, amb: 1.3, key: 0xffc0a8, power: 2 };

const clockFace = () => picture(512, 512, (c) => { c.fillStyle = '#1c1420'; c.beginPath(); c.arc(256, 256, 256, 0, 7); c.fill(); c.fillStyle = '#ffe9b0'; c.beginPath(); c.arc(256, 256, 226, 0, 7); c.fill(); c.fillStyle = '#2a1a20'; c.font = '900 62px Inter'; c.textAlign = 'center'; c.textBaseline = 'middle'; for (let i = 1; i <= 12; i++) c.fillText(i, 256 + Math.sin(i * PI / 6) * 178, 260 - Math.cos(i * PI / 6) * 178); });
function clock(parent, r, at) { const g = new THREE.Group(); g.position.set(...at); mesh(g, new THREE.CircleGeometry(r, 48), lit(0xffffff, { map: clockFace() })); const h = halo(0xffc870, r * 4, 0.35); h.position.z = 0.1; g.add(h); const hand = (l, w) => { const q = new THREE.Group(); q.position.z = 0.08; mesh(q, new THREE.BoxGeometry(r * w, r * l, 0.05), lit(0x1c1018), [0, r * l * 0.42, 0]); g.add(q); return q; }; g.hour = hand(0.48, 0.1); g.minute = hand(0.72, 0.065); parent.add(g); return g; }

const SETS = {
  town(g) {
    const k = new Kit(), HOUSE = [0xd9825b, 0x6fa0c8, 0xe2c068, 0x9a7fc0, 0x7fb58a, 0xd88a9a, 0xc9b79a, 0x7f93b8], ROOF = [0x7a2f35, 0x3a3f66, 0x5a3550, 0x34505a];
    k.box(260, 1, 260, [0, -0.52, -20], 0x4c7a4a); k.box(6, 0.1, 62, [0, 0, -5], 0x4a4656); for (const s of [-1, 1]) k.box(1.5, 0.26, 62, [s * 3.7, 0.02, -5], 0x9a94a4); for (let i = 0; i < 13; i++) k.box(0.22, 0.03, 1.7, [0, 0.07, 22 - i * 4.4], 0xe8dcae);
    k.cyl(12, 12, 0.24, [0, 0, -35], 0x8a8496, { n: 40 }); k.cyl(8.4, 8.4, 0.3, [0, 0, -35], 0xa59eb0, { n: 40 }); k.cyl(4, 4, 0.34, [0, 0, -35], 0x8a8496, { n: 40 });
    const house = (x, z, n, side) => { const w = 6, h = 5 + 2.4 * rand(n), d = 6.4, c = HOUSE[n % 8]; k.box(w, h, d, [x, h / 2, z], c); k.box(w + 0.16, 0.3, d + 0.16, [x, 0.2, z], 0x5c5566); k.roof(d + 1, 2.6, w + 0.7, [x, h, z], ROOF[n % 4], true); k.box(0.8, 2, 0.8, [x - side * 1.4, h + 2.1, z - 1.4], 0x8a5a4a);
      const fx = x - side * (w / 2 + 0.03); k.box(0.14, 2.3, 1.25, [fx, 1.2, z], 0x5a3524); k.box(0.7, 0.24, 1.8, [fx - side * 0.3, 0.12, z], 0x8f8a98); for (const [dy, dz] of [[1.7, -2], [1.7, 2], [h - 1.3, -1.7], [h - 1.3, 1.7]]) { k.box(0.16, 1.44, 1.3, [fx, dy, z + dz], 0xf2ead8); k.box(0.2, 1.16, 1.02, [fx, dy, z + dz], rand(n * 7 + dy + dz) > 0.3 ? 0xffc65c : 0x3a4468, { glow: true }); k.box(0.24, 1.2, 0.09, [fx, dy, z + dz], 0xf2ead8); k.box(0.24, 0.09, 1.06, [fx, dy, z + dz], 0xf2ead8); }
      for (const dx of [-1.5, 1.5]) { k.box(1.3, 1.44, 0.16, [x + dx, 1.9, z + d / 2], 0xf2ead8); k.box(1.02, 1.16, 0.2, [x + dx, 1.9, z + d / 2], 0xffc65c, { glow: true }); k.box(0.09, 1.2, 0.24, [x + dx, 1.9, z + d / 2], 0xf2ead8); } };
    for (let i = 0; i < 4; i++) { if (i) house(-7.6, -i * 7.4, i, -1); house(7.6, -i * 7.4 + 1, i + 4, 1); } house(7.6, 9.4, 9, 1); for (let i = 0; i < 12; i++) { const a = PI * (0.08 + i * 0.076), r = 25 + 9 * rand(i + 3); if (Math.abs(Math.cos(a)) > 0.3) house(Math.cos(a) * r, -35 - Math.sin(a) * r * 0.8, i + 11, Math.sign(Math.cos(a))); }
    // Noah's house, with a deep window that a person can stand in
    k.box(6, 7, 6, [-7.2, 3.5, 0], 0x6f7fb4); k.roof(7, 3, 6.8, [-7.2, 7, 0], 0x7a2f35); k.box(6.2, 0.3, 6.2, [-7.2, 0.2, 0], 0x5c5566); const X = -6.2, Y = 4.3; k.box(3, 3, 0.1, [X, Y, 3.06], 0xffb95a, { glow: true });
    for (const s of [-1, 1]) { k.box(0.24, 3.2, 1.5, [X + s * 1.5, Y, 3.7], 0xf2ead8); k.box(3.3, 0.24, 1.5, [X, Y + s * 1.5, 3.7], 0xf2ead8); } k.box(3.6, 0.2, 1.9, [X, Y - 1.62, 3.8], 0xd8cdb8); k.box(0.1, 3, 0.1, [X - 0.95, Y, 4.4], 0xf2ead8); k.box(0.1, 3, 0.1, [X + 0.95, Y, 4.4], 0xf2ead8); k.box(1.2, 2.2, 0.16, [-8.9, 1.3, 3.05], 0x5a3524);
    // clock tower and stage
    k.box(7.4, 17, 7.4, [0, 8.5, -51], 0x8f7a88); for (const y of [0.4, 6, 10.6, 17]) k.box(8.1, 0.6, 8.1, [0, y, -51], 0x6a586a); k.put(new THREE.ConeGeometry(5.9, 7, 4), 0x3a3358, [0, 20.8, -51], { rot: [0, PI / 4, 0] }); k.box(2, 3.6, 0.2, [0, 2, -47.25], 0x3a2430); for (const s of [-1, 1]) k.box(0.8, 2.2, 0.16, [s * 2.2, 8.3, -47.25], 0xffc65c, { glow: true });
    k.box(9, 1.3, 3.8, [0, 0.65, -43.4], 0x7a5038); k.box(9.3, 0.2, 4.1, [0, 1.36, -43.4], 0xa8754c); for (const s of [-1, 1]) { k.box(0.24, 4.6, 0.24, [s * 4.3, 3.6, -45], 0x5a3524); k.box(1.6, 3.2, 0.08, [s * 3.4, 4, -45], 0x9b1c2c); }
    // the mansion on its hill
    k.put(new THREE.SphereGeometry(17, 26, 10, 0, 7, 0, PI / 2).scale(1, 0.2, 1), 0x41663f, [40, -0.3, 0]); const M = [40, 3, 0], q = 0x5a4a6c; k.box(11, 8.6, 7, [40, 7.2, 0], q); for (const s of [-1, 1]) { k.box(3.6, 11.5, 3.6, [40 + s * 6.2, 8.6, 1.6], 0x4a3c5e); k.put(new THREE.ConeGeometry(3.1, 5.4, 4), 0x2a2440, [40 + s * 6.2, 17, 1.6], { rot: [0, PI / 4, 0] }); for (const y of [6, 10.6]) { k.box(1.4, 2.2, 0.1, [40 + s * 6.2, y, 3.42], 0x241c34); k.box(1.1, 1.9, 0.14, [40 + s * 6.2, y, 3.42], 0xd9702c, { glow: true }); } } k.roof(12, 4, 7.6, [40, 11.5, 0], 0x2a2440, false); k.box(2, 3.2, 0.2, [40, 4.7, 3.6], 0x2a1420);
    k.box(3.6, 3.8, 0.1, [40, 9.2, 3.56], 0xff8f3a, { glow: true }); for (const s of [-1, 1]) { k.box(0.26, 4.1, 1.3, [40 + s * 1.85, 9.2, 4.1], 0x241c34); k.box(4, 0.26, 1.3, [40, 9.2 + s * 1.95, 4.1], 0x241c34); k.box(0.12, 3.8, 0.12, [40 + s * 0.62, 9.2, 4.7], 0x241c34); } for (let i = 0; i < 11; i++) if (i !== 5) { k.box(0.16, 2.2, 0.16, [32 + i * 1.6, 2.9, 12.2], 0x1c1626); k.box(1.6, 0.1, 0.1, [32 + i * 1.6, 3.4, 12.2], 0x1c1626); }
    // lamps and trees
    this.lamps = []; for (let i = 0; i < 5; i++) for (const s of [-1, 1]) { const x = s * 3.4, z = 7 - i * 7.6 + (s > 0 ? 3 : 0); k.cyl(0.08, 0.12, 3.6, [x, 1.9, z], 0x2a2634, { n: 8 }); k.box(0.52, 0.6, 0.52, [x, 3.9, z], 0xffd98a, { glow: true }); k.box(0.7, 0.14, 0.7, [x, 4.28, z], 0x2a2634); const h = halo(0xffb050, 3.6, 0.5); h.position.set(x, 3.9, z); g.add(h); }
    for (let i = 0; i < 30; i++) { const a = rand(i) * 2 * PI, r = 16 + 38 * rand(i + 50), x = i < 6 ? (i % 2 ? -11.8 : 11.8) : Math.cos(a) * r - 6, z = i < 6 ? 6 - i * 6 : -18 + Math.sin(a) * r; if (Math.abs(x) < 9.5 && z > -56) continue; if (Math.hypot(x - 40, z - 4) < 19) continue; const s = 0.8 + 0.7 * rand(i + 9); k.box(0.6 * s, 2.4 * s, 0.6 * s, [x, 1.2 * s, z], 0x5a3a28); k.box(3 * s, 2.2 * s, 3 * s, [x, 3.2 * s, z], 0x3a7a4a); k.box(2 * s, 1.5 * s, 2 * s, [x, 4.9 * s, z], 0x4a9058); }
    g.add(k.done()); this.clock = clock(g, 2.7, [0, 13.9, -47.2]); this.tent = new Tentacles(); this.tent.root.position.set(40, 9.2, 4); g.add(this.tent.root);
  },
  room(g) {
    const k = new Kit(), wall = 0x6a72a8; k.box(9, 0.3, 9, [0, -0.15, 0], 0x8a5a3c); for (let i = 0; i < 9; i++) k.box(0.04, 0.02, 9, [-4 + i, 0.01, 0], 0x5a3524); k.cyl(2, 2, 0.05, [0.4, 0.03, 0.4], 0xc0566a, { n: 30 }); k.cyl(1.5, 1.5, 0.06, [0.4, 0.035, 0.4], 0xe8c070, { n: 30 });
    k.box(3.3, 6, 0.3, [-2.85, 3, -4.4], wall); k.box(3.3, 6, 0.3, [2.85 + 0.2, 3, -4.4], wall); k.box(3, 1.3, 0.3, [0.1, 0.65, -4.4], wall); k.box(3, 1.5, 0.3, [0.1, 5.25, -4.4], wall); for (const s of [-1, 1]) k.box(0.3, 6, 9, [s * 4.5, 3, 0], 0x5a6296); k.box(9, 0.3, 0.4, [0, 0.15, -4.2], 0xf2ead8);
    for (const s of [-1, 1]) { k.box(0.2, 3.5, 0.45, [0.1 + s * 1.5, 2.9, -4.3], 0xf2ead8); k.box(3.2, 0.2, 0.45, [0.1, 2.9 + s * 1.6, -4.3], 0xf2ead8); k.box(0.55, 3.7, 0.2, [0.1 + s * 1.95, 2.9, -4.05], 0x9b2c3c); } k.box(0.09, 3.2, 0.12, [0.1, 2.9, -4.35], 0xf2ead8); k.box(3, 0.09, 0.12, [0.1, 2.9, -4.35], 0xf2ead8); k.box(4.6, 0.12, 0.12, [0.1, 4.85, -4.05], 0xd8a84a);
    k.box(2.2, 0.6, 3.8, [-3.1, 0.4, -1.8], 0x5a3524); k.box(2.1, 0.4, 3.6, [-3.1, 0.85, -1.8], 0xf2ead8); k.box(2.2, 0.3, 2.4, [-3.1, 1.02, -1.2], 0x3f6fc0); k.box(1.5, 0.3, 0.7, [-3.1, 1.15, -3.2], 0xffffff); k.box(2.2, 1.9, 0.2, [-3.1, 1, -3.75], 0x5a3524);
    k.box(1.6, 0.14, 1.2, [3.5, 1.5, -2.6], 0x8a5a3c); for (const s of [-1, 1]) k.box(0.14, 1.5, 1, [3.5 + s * 0.7, 0.75, -2.6], 0x6a4028); k.cyl(0.1, 0.22, 0.5, [3.7, 1.8, -2.8], 0xd8a84a); k.cyl(0.3, 0.5, 0.5, [3.7, 2.3, -2.8], 0xffd98a, { glow: true }); k.box(0.1, 1.3, 1, [4.3, 3.6, 0.4], 0xe8c070); k.box(0.12, 1.1, 0.8, [4.29, 3.6, 0.4], 0x3a4a80); k.box(1.1, 0.8, 0.1, [-3.1, 3.6, -4.2], 0xe05a48); k.box(0.9, 0.6, 0.12, [-3.1, 3.6, -4.2], 0xffe08a);
    for (let i = 0; i < 9; i++) { const x = -16 + i * 4.2, h = 3 + 4 * rand(i + 5); k.box(3.4, h, 3, [x, h / 2 - 4, -26], 0x2a1a38); k.roof(4, 1.8, 3.4, [x, h - 4, -26], 0x1c1228); k.box(0.6, 0.8, 0.1, [x + 0.6, h - 5.4, -24.4], 0xffb050, { glow: true }); }
    g.add(k.done()); const h = halo(0xffb050, 4, 0.6); h.position.set(3.7, 2.4, -2.5); g.add(h);
  },
  mirror(g) {
    const k = new Kit(), side = (z, w) => { for (const s of [-1, 1]) k.box(6, 8, 0.3, [s * 4.2, 3.4, z], w); }; side(0, 0x7f88bc); k.box(2.6, 2.6, 0.3, [0, 5.75, 0], 0x7f88bc); k.box(2.6, 0.5, 0.3, [0, 0.15, 0], 0x7f88bc);
    for (const s of [-1, 1]) { k.box(0.26, 4.5, 0.5, [s * 1.32, 2.4, 0.05], 0xe0ab3e); k.box(2.9, 0.26, 0.5, [0, 2.4 + s * 2.15, 0.05], 0xe0ab3e); k.box(0.4, 0.4, 0.6, [s * 1.32, 4.55, 0.05], 0xffd36a); k.box(0.4, 0.4, 0.6, [s * 1.32, 0.25, 0.05], 0xffd36a); } k.put(new THREE.OctahedronGeometry(0.4), 0xd8303c, [0, 4.85, 0.15]);
    k.box(14, 0.2, 14, [0, -0.1, 0], 0x8a5a3c); k.box(14, 8, 0.3, [0, 3.4, -5], 0x6a72a8); k.box(2.2, 1, 2, [-1.9, 0.5, -4], 0x3f6fc0); k.box(1.4, 0.3, 0.8, [-1.9, 1.1, -4.3], 0xffffff); k.box(1.3, 0.9, 0.1, [0.9, 4, -4.8], 0xe05a48); g.add(k.done());
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 4.2), new THREE.MeshBasicMaterial({ color: 0xbfe0ff, transparent: true, opacity: 0.09, depthWrite: false })); m.position.set(0, 2.4, -0.05); g.add(m);
  },
  tower(g) {
    const k = new Kit(); k.box(16, 0.4, 16, [0, -0.2, 0], 0x4a3c50); for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) if ((i + j) % 2) k.box(1.9, 0.04, 1.9, [-7 + i * 2, 0.02, -7 + j * 2], 0x5c4c62);
    for (let y = 0; y < 14; y++) for (let i = 0; i < 9; i++) { const x = -8 + i * 2 + (y % 2), c = [0x5c4a62, 0x66526c, 0x524058][Math.floor(3 * rand(y * 9 + i))]; if (y < 7 || y > 11 || Math.abs(x) > 3.6) k.box(1.94, 0.94, 0.5, [x, y + 0.5, -7.4], c); for (const s of [-1, 1]) k.box(0.5, 0.94, 1.94, [s * 7.6, y + 0.5, x], c); }
    for (const s of [-1, 1]) { k.box(0.7, 14, 0.7, [s * 5.6, 7, -5.6], 0x3a2430); for (let i = 0; i < 2; i++) { k.cyl(0.08, 0.12, 1.4, [s * 5.4, 1 + 0.2, -2 + i * 5], 0x2a2634, { n: 8 }); k.box(0.36, 0.5, 0.36, [s * 5.4, 2.1, -2 + i * 5], 0xffb050, { glow: true }); const h = halo(0xff9a3c, 4, 0.6); h.position.set(s * 5.4, 2.2, -2 + i * 5); g.add(h); } } k.box(12, 0.7, 0.7, [0, 9.2, 0.8], 0x3a2430); g.add(k.done());
    this.back = clock(g, 3.5, [0, 9.4, -7.2]); this.gears = [[-4.6, 7, 1.7], [4.7, 6.4, 2], [-5.2, 10.4, 1.2], [5.3, 10, 1.3]].map(([x, y, r], i) => { const q = new THREE.Group(); q.position.set(x, y, -6.7); const m = std(0xb07a34, { metalness: 0.5, roughness: 0.4 }); mesh(q, new THREE.TorusGeometry(r * 0.75, r * 0.16, 8, 24), m); for (let n = 0; n < 10; n++) mesh(q, new THREE.BoxGeometry(r * 0.24, r * 0.26, 0.4), m, [Math.cos(n * PI / 5) * r * 0.96, Math.sin(n * PI / 5) * r * 0.96, 0], [0, 0, n * PI / 5]); for (let n = 0; n < 2; n++) mesh(q, new THREE.BoxGeometry(r * 1.5, r * 0.14, 0.2), m, [0, 0, 0], [0, 0, n * PI / 2]); q.dir = i % 2 ? 1 : -1; g.add(q); return q; });
    const b = (this.bell = new THREE.Group()); b.position.set(0, 8.8, 0.8); const gold = std(0xffc23c, { metalness: 0.65, roughness: 0.28, emissive: 0xc07a10, emissiveIntensity: 0.6 }); mesh(b, new THREE.LatheGeometry([[0.05, 0], [0.55, -0.1], [0.8, -0.6], [0.95, -1.5], [1.4, -2.2], [1.45, -2.4], [1.2, -2.4]].map((p) => new THREE.Vector2(...p)), 28), gold); mesh(b, new THREE.SphereGeometry(0.3, 14, 10), gold, [0, -2.5, 0]); this.bellGlow = halo(0xffc040, 8, 0.6); this.bellGlow.position.y = -1.4; b.add(this.bellGlow); g.add(b);
    this.chain = new THREE.Group(); this.chain.position.set(0, 6.3, 0.8); for (let i = 0; i < 22; i++) mesh(this.chain, new THREE.TorusGeometry(0.11, 0.035, 6, 12), gold, [0, -i * 0.2, 0], [0, i % 2 ? PI / 2 : 0, 0]); g.add(this.chain);
  },
  forest(g) { // the village is at +z, the fence at z 0, the forest behind it, the hills far away
    const k = new Kit(); k.box(300, 1, 300, [0, -0.5, 0], 0x3f6e4c); k.box(3.4, 0.08, 34, [0, 0.02, 14], 0x9a7a58); for (let i = 0; i < 70; i++) { const x = (rand(i) - 0.5) * 30, z = 14 - 26 * rand(i + 90); if (Math.abs(x) > 2) k.put(new THREE.ConeGeometry(0.12, 0.5 + 0.4 * rand(i + 7), 4), 0x5a9a5c, [x, 0.2, z]); }
    const w0 = new Kit(); for (let i = -10; i <= 10; i++) if (Math.abs(i) > 1) { w0.box(0.24, 1.25, 0.24, [i * 1.5, 0.62, 0], 0x8a6a4a); w0.put(new THREE.ConeGeometry(0.19, 0.3, 4), 0x8a6a4a, [i * 1.5, 1.38, 0]); } for (const q of [-1, 1]) for (const y of [0.45, 0.95]) w0.box(12.2, 0.17, 0.1, [q * 9, y, 0.05], 0xa07c56); this.fence = w0.done(); g.add(this.fence); for (const q of [-1, 1]) { k.box(0.45, 3.2, 0.45, [q * 2.2, 1.6, 0], 0x6e5038); k.box(0.46, 0.56, 0.46, [q * 2.2, 3.5, 0], 0xffc870, { glow: true }); k.box(0.66, 0.14, 0.66, [q * 2.2, 3.85, 0], 0x3a2a24); const h = halo(0xffa840, 3.4, 0.55); h.position.set(q * 2.2, 3.5, 0); g.add(h); }
    const C = [0xd9825b, 0x6fa0c8, 0xe2c068, 0x9a7fc0, 0xd88a9a, 0x7fb58a]; [[-6.4, 11], [6.4, 12], [-12.6, 14], [12.6, 15], [-4.6, 21], [4.8, 22]].forEach(([x, z], i) => { const h = 3.8 + rand(i) * 1.2; k.box(5, h, 5, [x, h / 2, z], C[i]); k.roof(6, 2.6, 5.6, [x, h, z], [0x7a2f35, 0x3a3f66, 0x5a3550][i % 3], false); k.box(0.7, 1.8, 0.7, [x + 1.4, h + 1.8, z], 0x8a5a4a); for (const f of [-1, 1]) { k.box(1.1, 2.1, 0.12, [x, 1.05, z + f * 2.54], 0x5a3524); for (const q of [-1, 1]) { k.box(1.2, 1.3, 0.12, [x + q * 1.55, 2.1, z + f * 2.54], 0xf2ead8); k.box(0.95, 1.05, 0.16, [x + q * 1.55, 2.1, z + f * 2.54], 0xffc65c, { glow: true }); k.box(0.08, 1.1, 0.2, [x + q * 1.55, 2.1, z + f * 2.54], 0xf2ead8); } } });
    g.add(k.done()); this.gate = [-1, 1].map((q) => { const d = new THREE.Group(), w = new Kit(); d.position.set(q * 2, 0, 0); for (let i = 0; i < 4; i++) w.box(0.38, 1.35 + 0.12 * (i % 2), 0.12, [-q * (0.28 + i * 0.46), 0.75, 0], 0x9a7850); for (const y of [0.45, 1.05]) w.box(1.8, 0.18, 0.18, [-q * 0.96, y, 0.06], 0x7a5a3e); d.add(w.done()); g.add(d); return d; });
    this.trees = [...Array(66).keys()].map((i) => { const q = new Tree(i); q.row = Math.floor(i / 11); q.x = -14.5 + (i % 11) * 2.9 + (q.row % 2) * 1.4 + (rand(i) - 0.5) * 0.9; q.big = 0.85 + 0.4 * rand(i + 31); g.add(q.root); return q; });
    const rock = (w, h, c, at) => { const m = mesh(g, new THREE.ConeGeometry(w, h, 9, 5), std(c, { fog: false, flatShading: true }), at), a = m.geometry.attributes.position; for (let i = 0; i < a.count; i++) { const y = a.getY(i) / h + 0.5, s = 1 + 0.55 * Math.sin(y * PI); a.setXYZ(i, a.getX(i) * s, a.getY(i), a.getZ(i) * s); } m.geometry.computeVertexNormals(); m.castShadow = false; return m; };
    rock(20, 27, 0x3c6a70, [-29, 10, -92]); rock(21, 30, 0x35606a, [30, 11, -94]); const M = (this.mount = new THREE.Group()); g.add(M); const peak = rock(25, 44, 0x44747c, [0, 20, 0]); M.add(peak);
    const e = (this.eye = new THREE.Group()); e.position.set(0, 21, 21); e.rotation.x = -0.3; M.add(e); const L = (c) => lit(c, { fog: false }); mesh(e, new THREE.CircleGeometry(8.6, 40), L(0x120808), [0, 0, 0]).scale.y = 0.62; this.lids = new THREE.Group(); this.lids.position.z = 0.4; e.add(this.lids); mesh(this.lids, new THREE.CircleGeometry(7.7, 40), L(0xffc82e)).scale.y = 0.6; mesh(this.lids, new THREE.CircleGeometry(4.4, 36), L(0xff6a18), [0, 0, 0.2]); this.pupil = mesh(this.lids, new THREE.CircleGeometry(3.9, 30), L(0x140605), [0, 0, 0.4]); this.pupil.scale.x = 0.3; mesh(this.lids, new THREE.CircleGeometry(0.8, 16), L(0xffffff), [-1.7, 1.7, 0.6]); this.eyeGlow = halo(0xff8a20, 44, 0.7); this.eyeGlow.position.z = 3; e.add(this.eyeGlow);
  },
  bedroom(g) { // a wide plain wall with a patch of moonlight, for shadows; table for a cake
    const k = new Kit(), wall = 0x5c6cb0; k.box(12, 0.3, 12, [0, -0.15, 1], 0x7a5440); for (let i = 0; i < 12; i++) k.box(0.05, 0.02, 12, [-5.5 + i, 0.01, 1], 0x4e3428); k.box(12, 7, 0.3, [0, 3.5, -3.2], wall); for (const s of [-1, 1]) k.box(0.3, 7, 12, [s * 5, 3.5, 1], 0x4c5a9c); k.box(12, 0.34, 0.4, [0, 0.17, -3], 0xe8e2f0); for (const s of [-1, 1]) k.box(0.36, 0.34, 12, [s * 4.95, 0.17, 1], 0xe8e2f0);
    k.box(2.2, 0.6, 3.8, [-3.6, 0.4, 0.4], 0x4a3024); k.box(2.1, 0.4, 3.6, [-3.6, 0.85, 0.4], 0xf2ead8); k.box(2.2, 0.3, 2.4, [-3.6, 1.02, 1], 0xd8643f); k.box(1.4, 0.3, 0.7, [-3.6, 1.15, -1], 0xffffff); k.box(2.2, 1.9, 0.2, [-3.6, 1, -1.5], 0x4a3024); k.box(0.1, 1.2, 0.9, [-4.8, 3.6, 1.8], 0xe8c070); k.box(0.12, 1, 0.7, [-4.79, 3.6, 1.8], 0x2f7a6a);
    g.add(k.done()); const p = (this.party = new THREE.Group()), q = new Kit(); q.cyl(1.25, 1.25, 0.14, [0, 1.05, 0], 0xb0784a, { n: 28 }); q.cyl(0.18, 0.3, 1, [0, 0.5, 0], 0x7a5030); for (let i = 0; i < 9; i++) { const x = -4 + i; q.put(new THREE.ConeGeometry(0.24, 0.5, 3), [0xff6a5a, 0xffd23c, 0x5ac8ff, 0x8ae06a][i % 4], [x, 4.75 - 0.35 * Math.sin(i / 8 * PI), -2.9], { rot: [PI, 0, 0] }); } for (const [x, y, c] of [[-1.7, 3.5, 0xff5a6a], [1.8, 3.8, 0xffc83a], [2.6, 3.1, 0x5ac8ff]]) { q.put(new THREE.SphereGeometry(0.42, 16, 12).scale(1, 1.2, 1), c, [x, y, -2.2]); q.cyl(0.01, 0.01, 1.6, [x, y - 1.2, -2.2], 0xffffff, { n: 4 }); } p.add(q.done()); g.add(p);
    this.beam = new THREE.Group(); this.beam.position.set(0.9, 2.55, -3.02); g.add(this.beam); const m = lit(0x8fb8ff, { transparent: true, opacity: 0.75 }); mesh(this.beam, new THREE.PlaneGeometry(4.4, 5), m); const n = lit(0x4a5a9c); mesh(this.beam, new THREE.PlaneGeometry(0.12, 5), n, [0, 0, 0.005]); mesh(this.beam, new THREE.PlaneGeometry(4.4, 0.12), n, [0, 0.9, 0.005]); const h = halo(0x6fa0ff, 9, 0.3); h.position.z = 0.2; this.beam.add(h);
  },
  classroom(g) {
    const k = new Kit(); k.box(11, 0.3, 14, [0, -0.15, 1], 0xb08a5c); for (let i = 0; i < 11; i++) k.box(0.05, 0.02, 14, [-5 + i, 0.01, 1], 0x7a5a38); k.box(11, 6.4, 0.3, [0, 3.2, -5.5], 0x7fa08c); k.box(11, 1.6, 0.36, [0, 0.8, -5.5], 0x4f6e60); for (const s of [-1, 1]) { k.box(0.3, 6.4, 14, [s * 5.4, 3.2, 1], 0x74937f); k.box(0.36, 1.6, 14, [s * 5.4, 0.8, 1], 0x4f6e60); }
    k.box(6, 2.5, 0.1, [0, 3.3, -5.3], 0x7a4e2c); k.box(5.7, 2.2, 0.14, [0, 3.3, -5.3], 0x1f4a3a); for (let i = 0; i < 9; i++) k.box(0.5 + rand(i) * 0.9, 0.06, 0.16, [-2 + (i % 3) * 1.8, 3.9 - Math.floor(i / 3) * 0.55, -5.3], 0xdfeee6); k.box(5.8, 0.1, 0.3, [0, 2.1, -5.2], 0x7a4e2c);
    for (const [x, z] of [[-3.2, 1], [3.2, 1], [-3.2, 3.8], [3.2, 3.8], [-3.2, -1.8], [3.2, -1.8]]) { k.box(1.7, 0.12, 1, [x, 1.25, z], 0xd9a05c); for (const s of [-1, 1]) k.box(0.1, 1.2, 0.8, [x + s * 0.75, 0.6, z], 0x3a4a5a); k.box(0.5, 0.12, 0.36, [x - 0.3, 1.36, z], pick([0xd8503f, 0x3f7fd0, 0xe8b03a], x + z)); }
    k.box(3.4, 0.16, 1.5, [0, 2.5, -2.6], 0x8a5530); for (const s of [-1, 1]) k.box(0.16, 2.5, 1.4, [s * 1.6, 1.25, -2.6], 0x6a4024); k.box(3.2, 2.4, 0.1, [0, 1.25, -3.25], 0x6a4024); k.box(0.3, 0.34, 0.3, [1.1, 2.75, -2.6], 0xd8303c);
    for (const z of [-1.5, 3]) { k.box(0.1, 2.6, 2.4, [-5.24, 3.6, z], 0xf2ead8); k.box(0.14, 2.3, 2.1, [-5.24, 3.6, z], 0x9fc8ff, { glow: true }); k.box(0.18, 2.4, 0.1, [-5.24, 3.6, z], 0xf2ead8); k.box(0.18, 0.1, 2.2, [-5.24, 3.6, z], 0xf2ead8); } g.add(k.done()); this.wallClock = clock(g, 0.75, [0, 5.4, -5.25]); this.teeth(g, 10.4, 6.6, -1.2, 'classJaws');
  },
  hall(g) {
    const k = new Kit(); for (let i = 0; i < 15; i++) for (let j = 0; j < 3; j++) k.box(1.96, 0.2, 1.96, [-2 + j * 2, -0.1, 8 - i * 2], (i + j) % 2 ? 0xc9d4c4 : 0x6e8c80);
    for (const s of [-1, 1]) { k.box(0.3, 5.6, 30, [s * 3.15, 2.8, -6], 0x86a896); k.box(0.36, 1.5, 30, [s * 3.13, 0.75, -6], 0x4f6e60); for (let i = 0; i < 6; i++) { const z = 5.4 - i * 4; for (let j = 0; j < 3; j++) { k.box(0.5, 2.5, 0.74, [s * 2.85, 1.35, z + j * 0.78], [0x3f6fa8, 0x4a7ab4, 0x3a659c][j]); k.box(0.54, 0.06, 0.4, [s * 2.84, 2.2, z + j * 0.78], 0x1c2c44); } } }
    k.box(6.3, 0.3, 30, [0, 5.6, -6], 0x5a6e66); for (let i = 0; i < 5; i++) k.box(1.6, 0.1, 0.7, [0, 5.42, 4 - i * 5], 0xe8fff0, { glow: true }); k.box(6.3, 5.6, 0.3, [0, 2.8, -20], 0x86a896); k.box(6.3, 1.5, 0.36, [0, 0.75, -20], 0x4f6e60); k.box(0.24, 0.9, 0.7, [2.94, 2.35, 3.6], 0xd8202c); k.box(0.3, 0.34, 0.34, [2.9, 2.35, 3.6], 0xffffff); g.add(k.done());
    // the end wall is the face of the school: two windows and a door that is a mouth
    const f = (this.wall = new THREE.Group()); f.position.set(0, 0, -19.8); g.add(f); const wood = std(0x7a4a34), frame = std(0xd8c9a8), D = (this.mouthDoor = new THREE.Group()); D.position.set(0, 1.6, 0); f.add(D); mesh(D, block(2.9, 3.3, 0.24, 0.05), frame); mesh(D, block(2.4, 3.0, 0.34, 0.05), wood); for (const y of [-0.7, 0.7]) mesh(D, block(1.8, 1.0, 0.42, 0.05), std(0x8c5840), [0, y, 0]); mesh(D, new THREE.SphereGeometry(0.13, 12, 8), std(0xf0bd45), [0.95, 0, 0.26]);
    this.wallEyes = [-1, 1].map((s) => { const e = new THREE.Group(); e.position.set(s * 1.7, 4.3, 0.1); f.add(e); mesh(e, block(1.5, 1.05, 0.2, 0.04), frame); e.glow = mesh(e, new THREE.PlaneGeometry(1.25, 0.82), lit(0xffb52e), [0, 0, 0.12]); e.pupil = mesh(e, new THREE.PlaneGeometry(0.2, 0.7), lit(0x1a0c08), [0, 0, 0.14]); e.halo = halo(0xff9a20, 4, 0.7); e.add(e.halo); return e; });
    const M = (this.maw = new THREE.Group()); f.add(M); mesh(M, block(3.4, 2.7, 0.1, 0.04), lit(0x5a0c18), [0, 1.65, 0.3]); this.mawTeeth = [1, -1].map((s) => { const q = new THREE.Group(); M.add(q); for (let i = 0; i < 7; i++) mesh(q, new THREE.ConeGeometry(0.27, 1.05, 5), std(0xf4ead2), [-1.44 + i * 0.48, 0, 0.5], s > 0 ? [PI, 0, 0] : [0, 0, 0]); return q; });
    this.hidden = new THREE.Group(); g.add(this.hidden); for (const s of [-1, 1]) for (let i = 0; i < 4; i++) { mesh(this.hidden, new THREE.PlaneGeometry(1.7, 3.2), lit(0xffd880), [s * 2.56, 1.7, 2.6 - i * 4], [0, -s * PI / 2, 0]); const h = halo(0xffc050, 4, 0.5); h.position.set(s * 2.3, 1.8, 2.6 - i * 4); this.hidden.add(h); }
  },
  void(g) {},
};

const T0 = (shot, k) => mix(...(shot.clock || [11.5, 11.8]), k);
const LOOKS = {}; // filled from the story

export class Stage {
  constructor(story) {
    this.story = story; Object.assign(LOOKS, story.cast || {});
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })); r.setSize(W, H); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.2;
    this.out = document.createElement('canvas'); this.out.width = W; this.out.height = H; this.ctx = this.out.getContext('2d'); this.small = document.createElement('canvas'); this.small.width = 135; this.small.height = 240; this.sctx = this.small.getContext('2d');
    const s = (this.scene = new THREE.Scene()); s.fog = new THREE.Fog(0, 10, 90); this.camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 400);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x222222, 1); s.add(this.hemi); this.key = new THREE.DirectionalLight(0xffffff, 2); this.key.castShadow = true; this.key.shadow.mapSize.set(1536, 1536); this.key.shadow.bias = -0.0008; this.key.shadow.normalBias = 0.04; Object.assign(this.key.shadow.camera, { left: -14, right: 14, top: 16, bottom: -12, near: 1, far: 70 }); s.add(this.key, this.key.target); this.fill = new THREE.DirectionalLight(0xffffff, 1); s.add(this.fill, this.fill.target);
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(190, 24, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { a: { value: new THREE.Color() }, b: { value: new THREE.Color() } }, vertexShader: 'varying vec3 p;void main(){p=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying vec3 p;uniform vec3 a,b;void main(){gl_FragColor=vec4(mix(b,a,smoothstep(-.02,.5,p.y)),1.);\n#include <colorspace_fragment>\n}' })); s.add(this.sky);
    const dots = new Float32Array(900); for (let i = 0; i < 300; i++) { const a = rand(i) * 6.283, e = 0.08 + 1.3 * rand(i + 400); dots.set([Math.cos(a) * Math.cos(e) * 180, Math.sin(e) * 180, Math.sin(a) * Math.cos(e) * 180], i * 3); } this.stars = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(dots, 3)), new THREE.PointsMaterial({ color: 0xffffff, size: 3.4, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.8 })); s.add(this.stars);
    this.moon = new THREE.Group(); this.disc = mesh(this.moon, new THREE.CircleGeometry(13, 48), lit(0xffffff, { fog: false, map: picture(512, 512, (c) => { c.fillStyle = '#fff'; c.fillRect(0, 0, 512, 512); for (let i = 0; i < 26; i++) { c.fillStyle = `rgba(70,0,10,${0.1 + 0.2 * rand(i)})`; c.beginPath(); c.arc(512 * rand(i + 30), 512 * rand(i + 60), 12 + 52 * rand(i + 90) ** 2, 0, 7); c.fill(); } }) })); this.disc.castShadow = false; this.moonGlow = halo(0xff3020, 66, 0.75); this.moonGlow.position.z = -1; this.moon.add(this.moonGlow); s.add(this.moon);
    this.sets = {}; this.people = {}; this.fx = new THREE.Group(); s.add(this.fx); this.hands = 0;
    for (const q of story.shots) this.sets[q.set] || this.build(q.set);
  }
  build(name) { const g = (this.sets[name] = new THREE.Group()); SETS[name].call(this, g); this.scene.add(g); }
  teeth(g, wide, high, z, name) { // two rows that can close over a room
    this[name] = [1, -1].map((s) => { const q = new THREE.Group(); q.position.z = z; const n = Math.round(wide / 0.95); for (let i = 0; i < n; i++) mesh(q, new THREE.ConeGeometry(0.52, 2.5, 6), std(0xf4ead2), [-wide / 2 + (i + 0.5) * wide / n, 0, 0], s > 0 ? [PI, 0, 0] : [0, 0, 0]); mesh(q, block(wide, 0.7, 0.9, 0.2), std(0xa82a44), [0, s * 1.35, 0]); q.high = high; q.side = s; g.add(q); return q; });
  }
  school(shot, t, k) {
    const b = shot.bite ? mix(shot.bite[0], shot.bite[1], EASE.in(clamp(k * 1.4))) : 0; for (const q of this.classJaws || []) { q.visible = b > 0.01; q.position.y = q.side > 0 ? mix(q.high + 1.4, q.high / 2 + 1, b) : mix(-1.4, q.high / 2 - 1, b); } if (this.wallClock) { this.wallClock.hour.rotation.z = -T0(shot, k) * PI / 6; this.wallClock.minute.rotation.z = -T0(shot, k) * 2 * PI; }
    if (!this.wall) return; const live = !!shot.alive, talk = live ? 0.25 + 0.3 * Math.abs(Math.sin(t * 8)) : 0, p = shot.breath ? 0.5 + 0.5 * Math.sin(t * 7) : 0; this.wallEyes.forEach((e) => { e.visible = live; e.scale.y = live && t % 2.3 < 0.1 ? 0.1 : 1; e.pupil.position.x = 0.25 * Math.sin(t * 1.4); }); this.maw.visible = live; this.mouthDoor.visible = !live; this.mouthDoor.scale.set(1 + 0.1 * p, 1 + 0.08 * p, 1 + 3.5 * p); this.mawTeeth[0].position.y = 2.45 + talk; this.mawTeeth[1].position.y = 0.85 - talk; this.hidden.visible = !!shot.doors;
  }
  wood(shot, t, k) {
    if (!this.trees) return; const F = shot.forest || {}, jumped = F.jump && k >= F.jump[0], front = jumped ? F.jump[1] : mix(F.front ?? -8, F.to ?? F.front ?? -8, EASE[F.ease || 'io'](k)), grow = Array.isArray(F.grow) ? mix(...F.grow, EASE.io(k)) : F.grow || 1, go = F.to !== undefined, look = jumped || !F.jump ? F.eyes : 'none';
    for (const q of this.trees) { const z = front - q.row * 3.3 - 1.3 * rand(q.n + 70); let x = q.x; if (z > -2.5) x += Math.sign(x || 1) * Math.max(0, (F.path ?? 3.2) - Math.abs(x)); q.root.position.set(x, go ? 0.25 * Math.abs(Math.sin(t * 9 + q.n)) : 0, z); q.root.scale.setScalar(q.big * grow); q.root.rotation.set((F.lean || 0) * 0.3, (F.turned ? PI : 0) + (rand(q.n + 11) - 0.5) * 0.5 - x * 0.02, (go ? 0.09 * Math.sin(t * 9 + q.n) : 0.015 * Math.sin(t * 1.4 + q.n)) + (F.lean || 0) * Math.sign(x) * 0.35); q.act(F.act, t, k, look); }
    const o = shot.gate ? mix(...shot.gate, EASE.out(clamp(k * 1.5))) : 0; this.fence.visible = shot.fence !== false; this.gate.forEach((d, i) => { d.visible = shot.fence !== false; d.rotation.y = (i ? -1 : 1) * 1.75 * o; });
    const B = !!shot.behind, g = shot.gaze ? mix(...shot.gaze, EASE.io(clamp(k * (shot.gazeFast || 1.6)))) : 0; this.mount.visible = shot.hills !== 2; this.mount.position.set(0, 0, B ? 84 : -98); this.mount.rotation.y = B ? PI : 0; this.eye.visible = g > 0.01; this.eye.scale.set(1, Math.max(0.02, g), 1); this.eyeGlow.material.opacity = 0.65 * g; this.lids.position.x = 0.8 * Math.sin(t * 1.1);
  }
  actor(id, spec) { if (!this.people[id]) { const p = spec.kind === 'shade' ? new Shade() : spec.kind === 'beast' ? new Beast() : spec.kind === 'deer' ? new Deer() : spec.kind === 'tree' ? new Tree(spec.seed || 0) : spec.kind === 'imp' ? new Imp(spec.seed || 0) : spec.kind === 'shadow' ? new Shadow() : ['glasses', 'cake'].includes(spec.kind) ? new Thing(spec.kind) : new Person(LOOKS[spec.who] || stranger(spec.seed || 1)); this.scene.add(p.root); this.people[id] = p; } return this.people[id]; }
  points(list, size, map = soft, blend = THREE.AdditiveBlending) { // list of [x, y, z, colour, strength]
    const p = new Float32Array(list.length * 3), c = new Float32Array(list.length * 3), q = new THREE.Color(); list.forEach((e, i) => { p.set(e.slice(0, 3), i * 3); q.set(e[3]).multiplyScalar(clamp(e[4])); c.set([q.r, q.g, q.b], i * 3); });
    const m = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(p, 3)).setAttribute('color', new THREE.BufferAttribute(c, 3)), new THREE.PointsMaterial({ size, map, vertexColors: true, transparent: true, depthWrite: false, blending: blend, fog: false })); m.frustumCulled = false; this.fx.add(m);
  }
  effect(f, t, k, dt) {
    const [x, y, z] = f.at || [0, 0, 0], n = f.n || 60, u = clamp((k - (f.from || 0)) / ((f.till || 1) - (f.from || 0)));
    if (f.kind === 'dust') this.points([...Array(n).keys()].map((i) => [x + (rand(i) - 0.5) * (f.wide || 14) + Math.sin(t * 0.5 + i), y + ((rand(i + 40) + t * 0.05 * (f.speed || 1)) % 1) * (f.tall || 8), z + (rand(i + 80) - 0.5) * (f.wide || 14), f.color || '#ffb070', 0.4 + 0.4 * Math.sin(t * 2 + i)]), f.size || 0.16);
    else if (f.kind === 'vanish' && u > 0) this.points([...Array(n).keys()].map((i) => { const a = rand(i) * 6.283, r = 0.35 + u * 1.5 * rand(i + 7); return [x + Math.cos(a) * r, y + 0.2 + 2.2 * rand(i + 3) * (f.tall || 1) + u * 3 * rand(i + 5), z + Math.sin(a) * r, f.color || '#8a5cff', (1 - u) * 1.2]; }), f.size || 0.5);
    else if (f.kind === 'dreams') this.points([...Array(n).keys()].map((i) => { const v = (rand(i) + t * 0.33) % 1, [a, b, c] = f.to, sx = x + (rand(i + 3) - 0.5) * (f.wide || 18), sz = z + (rand(i + 5) - 0.5) * (f.deep || 24), q = EASE.io(v); return [mix(sx, a, q) + Math.sin(v * 9 + i) * 0.7 * (1 - v), mix(y, b, q) + Math.sin(v * PI) * 5, mix(sz, c, q), ['#7fe8ff', '#c58bff', '#ffe98a'][i % 3], Math.sin(v * PI) * 1.3]; }), f.size || 0.9);
    else if (f.kind === 'wave' && u > 0) { const e = EASE.out(u); for (let i = 0; i < 3; i++) { const m = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 64), new THREE.MeshBasicMaterial({ color: f.color || [0xffd23c, 0xffef9a, 0xff9a2c][i], transparent: true, opacity: (1 - u * u) * 0.95, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })); m.rotation.x = -PI / 2; m.position.set(x, y - i * 2.5, z); m.scale.setScalar(1 + u * (f.wide || 60) * (1 - i * 0.14)); this.fx.add(m); } const h = halo(f.color || 0xffd060, 10 + e * 80, 1 - u * 0.8); h.position.set(x, y, z); this.fx.add(h); const d = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.MeshBasicMaterial({ color: f.color || 0xffb020, transparent: true, opacity: 0.32 * (1 - u), blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })); d.position.set(x, y, z); d.scale.setScalar(1 + e * (f.wide || 60) * 0.8); this.fx.add(d); }
    else if (f.kind === 'burst' && u > 0) this.points([...Array(n).keys()].map((i) => { const a = rand(i) * 6.283, e = (rand(i + 9) - 0.3) * 2.4, v = 2 + 9 * rand(i + 4), q = EASE.out(u); return [x + Math.cos(a) * Math.cos(e) * v * q, y + Math.sin(e) * v * q, z + Math.sin(a) * Math.cos(e) * v * q, f.color || '#ffd23c', 1 - u]; }), f.size || 0.6);
    else if (f.kind === 'glow') { const h = halo(f.color || 0xffffff, f.size || 4, (f.power || 0.7) * (0.85 + 0.15 * Math.sin(t * 6))); h.position.set(x, y, z); this.fx.add(h); }
    else if (f.kind === 'zzz') for (let i = 0; i < 3; i++) { const v = (t * 0.35 + i / 3) % 1, h = new THREE.Sprite(new THREE.SpriteMaterial({ map: (this.zed ||= picture(128, 128, (c) => { c.font = '900 110px Inter'; c.textAlign = 'center'; c.lineWidth = 16; c.strokeStyle = '#1d1420'; c.strokeText('Z', 64, 104); c.fillStyle = '#fff'; c.fillText('Z', 64, 104); })), transparent: true, opacity: Math.sin(v * PI), depthWrite: false })); h.position.set(x + Math.sin(v * 5) * 0.25 + v * 0.5, y + v * 1.7, z); h.scale.setScalar(0.35 + v * 0.4); this.fx.add(h); }
  }
  place(id, spec, t, k, dt) {
    let s = spec; for (const [at, more] of spec.then || []) if (k >= at) s = { ...s, ...more, since: at };
    const p = this.actor(id, spec), e = EASE[s.ease || 'line'](k), a = s.at, b = s.to || a, q = s.since ? (k - s.since) / (1 - s.since) : k, y = a.length > 2 ? 1 : 0;
    p.root.visible = !s.gone; p.root.position.set(mix(a[0], b[0], e), y ? mix(a[1], b[1], e) : 0.12, mix(a[a.length - 1], b[b.length - 1], e)); p.root.rotation.set(0, mix(s.face || 0, s.turn ?? (s.face || 0), EASE.io(clamp(k * 1.6))) * PI / 180, 0); p.root.scale.setScalar(s.size || p.look?.size || 1);
    const secs = q * dt; if (['shade', 'deer', 'tree', 'imp', 'shadow', 'glasses', 'cake'].includes(s.kind)) p.act(s.act, t, q, s.eyes); else if (s.kind === 'beast') p.act(s.act, t, q); else { const blink = !s.eyes && ['calm', 'tired', 'smile'].includes(s.mood || 'calm') && (t + (spec.seed || 0) * 0.37) % 2.9 < 0.11; p.mood(blink ? 'closed' : s.mood || 'calm', s.eyes, s.iris); p.head.visible = !s.headless; p.act(s.act || 'idle', t, ['fall', 'drink', 'point'].includes(s.act) ? clamp(secs / 1.1) : q, spec.seed || 0, s.shade); p.wear(s.glasses, s.chain); }
  }
  hud(shot, t, k, dt) {
    const c = this.ctx, S = this.story; c.globalCompositeOperation = 'source-over'; c.drawImage(this.renderer.domElement, 0, 0);
    this.sctx.filter = 'brightness(0.8) contrast(2.1)'; this.sctx.drawImage(this.renderer.domElement, 0, 0, 135, 240); c.save(); c.globalCompositeOperation = 'screen'; c.globalAlpha = 0.38; c.imageSmoothingQuality = 'high'; c.filter = 'blur(14px)'; c.drawImage(this.small, 0, 0, W, H); c.restore();
    const v = c.createRadialGradient(W / 2, H / 2, 560, W / 2, H / 2, 1200); v.addColorStop(0, 'rgba(5,0,12,0)'); v.addColorStop(1, `rgba(5,0,12,${shot.light === 'dawn' ? 0.35 : 0.72})`); c.fillStyle = v; c.fillRect(0, 0, W, H);
    if (shot.flash && k * dt < 0.18) { c.fillStyle = `rgba(255,255,255,${0.75 * (1 - k * dt / 0.18)})`; c.fillRect(0, 0, W, H); } if (shot.close) { const g = clamp((k - 0.35) / 0.4), z = Math.round(H / 2 * EASE.io(g) * shot.close); c.fillStyle = '#000'; c.fillRect(0, 0, W, z); c.fillRect(0, H - z, W, z); }
    if (shot.blink !== undefined) { const u = clamp(1.25 - Math.abs(k - shot.blink) * dt / 0.13); if (u > 0) { c.fillStyle = '#050208'; for (const q of [-1, 1]) { c.beginPath(); c.ellipse(W / 2, H / 2 + q * (H * 0.98 - EASE.io(u) * H * 0.5), W * 1.25, H * 0.5, 0, 0, 7); c.fill(); } } }
    if (shot.set === 'void') { c.fillStyle = '#000'; c.fillRect(0, 0, W, H); if (shot.eyes) { const o = clamp(1 - Math.abs(k - 0.5) * 2.2) * 1.4; c.globalAlpha = clamp(o); for (const s of [-1, 1]) { const g = c.createRadialGradient(540 + s * 150, 860, 6, 540 + s * 150, 860, 150); g.addColorStop(0, '#fff'); g.addColorStop(0.18, shot.eyes); g.addColorStop(1, 'rgba(255,0,0,0)'); c.fillStyle = g; c.fillRect(540 + s * 150 - 150, 710, 300, 300); } c.globalAlpha = 1; } }
    const write = (s, x, y, size, color) => { c.font = `900 ${size}px Inter, sans-serif`; c.textAlign = 'center'; const w = c.measureText(s).width; if (w > 930) { size *= 930 / w; c.font = `900 ${size}px Inter, sans-serif`; } c.lineJoin = 'round'; c.lineWidth = size * 0.26; c.strokeStyle = '#0d0814'; c.strokeText(s, x, y); c.fillStyle = color; c.fillText(s, x, y); };
    if (shot.text) { const a = k * dt, z = 1 + 0.6 * Math.exp(-a * 13); c.save(); c.translate(540, 400); c.scale(z, z); c.rotate(-0.02); shot.text.split('\n').forEach((s, i) => write(s, 0, i * 128, 124, i % 2 ? '#fff' : '#ff3b3b')); c.restore(); }
    if (shot.count) { const n = shot.count.length, i = Math.min(n - 1, Math.floor(k * n)), a = (k * n - i) * dt / n, z = 1 + 0.5 * Math.exp(-a * 11); c.save(); c.translate(540, 560); c.scale(z, z); write(shot.count[i], 0, 0, 260, '#fff'); c.restore(); }
    const g = S.captions.find((q) => t >= q.start && t < q.end); if (g) { const a = t - g.start, z = 1 + 0.16 * Math.exp(-a * 18); c.save(); c.translate(540, 1440); c.scale(z, z); let size = 96; c.font = `900 ${size}px Inter, sans-serif`; const gap = 26, wide = () => g.words.reduce((q, w) => q + c.measureText(w.text).width, 0) + gap * (g.words.length - 1); if (wide() > 920) { size *= 920 / wide(); c.font = `900 ${size}px Inter, sans-serif`; } let x = -wide() / 2; for (const w of g.words) { const l = c.measureText(w.text).width; write(w.text, x + l / 2, 0, size, g.color ? g.color : w.hot ? '#ff4040' : t >= w.start && t < w.end + 0.03 ? '#ffd93b' : '#fff'); c.font = `900 ${size}px Inter, sans-serif`; x += l + gap; } c.restore(); }
  }
  draw(n) {
    const S = this.story, t = n / S.fps, i = Math.max(0, S.shots.findLastIndex((q) => q.start <= t + 1e-6)), shot = S.shots[i], dt = shot.end - shot.start, k = clamp((t - shot.start) / dt), L = LIGHTS[shot.light || 'rednight'];
    for (const [name, g] of Object.entries(this.sets)) g.visible = name === shot.set; for (const p of Object.values(this.people)) p.root.visible = false; this.fx.traverse((m) => { if (m.geometry && !m.isSprite) m.geometry.dispose(); m.material?.dispose(); }); this.fx.clear();
    if (shot.set !== 'void') {
      this.sky.material.uniforms.a.value.set(L.top); this.sky.material.uniforms.b.value.set(L.low); this.scene.fog.color.set(L.fog[0]); this.scene.fog.near = L.fog[1]; this.scene.fog.far = L.fog[2]; this.hemi.color.set(L.sky); this.hemi.groundColor.set(L.ground); this.hemi.intensity = L.amb; this.key.color.set(L.key); this.key.intensity = L.power; this.fill.color.set(L.fill); this.fill.intensity = L.fillPower; this.stars.visible = !!L.stars;
      const C = shot.cam, e = EASE[C.ease || 'io'](k), m3 = (a, b = a) => a.map((v, j) => mix(v, b[j], e)), pos = m3(C.at, C.to), look = m3(C.look, C.lookTo); let shake = (C.shake || 0) * 0.05; for (const h of shot.hits || []) { const a = (k - h) * dt; if (a >= 0 && a < 0.6) shake += 0.16 * Math.exp(-a * 8); }
      this.camera.fov = mix(C.fov || 50, C.fovTo || C.fov || 50, e); this.camera.updateProjectionMatrix(); this.camera.position.set(pos[0] + Math.sin(t * 73) * shake + 0.02 * Math.sin(t * 1.3), pos[1] + Math.cos(t * 61) * shake + 0.02 * Math.sin(t * 1.7), pos[2]); this.camera.lookAt(...look); this.camera.rotateZ(((C.roll || 0) + (C.rollTo !== undefined ? (C.rollTo - (C.roll || 0)) * e : 0)) * PI / 180 + Math.sin(t * 67) * shake * 0.06);
      const f = shot.focus || look; this.key.target.position.set(...f); this.key.position.set(f[0] + L.from[0] * 1.6, f[1] + L.from[1] * 1.6, f[2] + L.from[2] * 1.6); this.fill.target.position.set(...f); this.fill.position.set(f[0] - L.from[0], f[1] + 4, f[2] - L.from[2]);
      this.moon.visible = !!(L.moon || L.sun); this.disc.material.color.set(L.sun ? 0xfff3c0 : L.moon); this.moonGlow.material.color.set(L.sun ? 0xffb050 : L.glow || 0xff3020); const M = shot.moon || (shot.set === 'room' ? [5, 13, -95] : L.sun ? [10, 14, -120] : [9, 35, -110]); this.moon.position.set(...M); this.moon.scale.setScalar(shot.moonSize || 1); this.moon.lookAt(this.camera.position); this.sky.position.copy(this.camera.position); this.stars.position.copy(this.camera.position);
      const h = shot.clock || [11.5, 11.8], T = mix(h[0], h[1], e); for (const c of [this.clock, this.back]) if (c) { c.hour.rotation.z = -T * PI / 6; c.minute.rotation.z = -T * 2 * PI; } (this.gears || []).forEach((g) => { g.rotation.z = g.dir * t * 0.9; }); if (this.tent) { this.tent.root.visible = !!shot.tentacles; if (shot.tentacles) this.tent.grow(t, k); }
      if (this.beam) { this.beam.visible = !shot.party; this.party.visible = !!shot.party; }
      this.school(shot, t, k); this.wood(shot, t, k);
      if (this.bell) { const u = shot.ring === undefined ? 0 : clamp((k - shot.ring) * dt * 3); this.bell.rotation.z = 0.32 * Math.sin((k - (shot.ring || 0)) * dt * 9) * u; this.bellGlow.material.opacity = 0.4 + 0.25 * u; this.bellGlow.scale.setScalar(7 + 7 * u); this.chain.visible = !shot.nochain; this.chain.position.y = 6.3 - (shot.pull ? 0.5 * EASE.in(clamp(k * 1.5)) : 0); }
      (shot.actors || []).forEach((a) => this.place(a.id || a.who || a.kind, a, t, k, dt));
      if (shot.crowd) { const c = shot.crowd; for (let j = 0; j < c.n; j++) { const col = j % c.across, row = Math.floor(j / c.across), s = (c.seed || 0) + j; this.place('crowd' + (c.kind || '') + s, { seed: s, kind: c.kind, eyes: c.eyes, glasses: c.glasses, size: c.size, to: c.move && [c.at[0] + c.move[0] + (col - (c.across - 1) / 2) * (c.gap || 1.7), 0.18, c.at[1] + c.move[1] - row * (c.deep || 1.8)], ease: c.ease, at: [c.at[0] + (col - (c.across - 1) / 2) * (c.gap || 1.7) + (rand(s) - 0.5) * 0.5 + (row % 2) * 0.7, c.y ?? 0.18, c.at[1] - row * (c.deep || 1.8) + (rand(s + 5) - 0.5) * 0.5], face: (c.face || 0) + (rand(s + 9) - 0.5) * (c.vary ?? 30), act: c.act, mood: Array.isArray(c.mood) ? c.mood[s % c.mood.length] : c.mood, then: c.then }, t, k, dt); } }
      for (const f of shot.fx || []) this.effect(f, t, k, dt); this.renderer.render(this.scene, this.camera);
    }
    this.hud(shot, t, k, dt); return this.out;
  }
}
