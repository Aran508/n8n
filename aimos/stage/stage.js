// The 3D stage for Weapon Duel. Every frame depends only on its number, so parts of a video can be drawn in parallel.
import * as THREE from 'three';
import { ARENAS, MORE, arm, dress } from './cast.js';
import { COUNTRIES, flag } from './flags.js';

const W = 1080, H = 1920, DARK = 0x120c1c;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (t) => 1 - Math.pow(1 - clamp(t), 3);
const rand = (n) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };
const css = (c) => '#' + c.toString(16).padStart(6, '0');

const steps = new THREE.DataTexture(new Uint8Array([95, 95, 95, 255, 175, 175, 175, 255, 255, 255, 255, 255]), 3, 1);
steps.minFilter = steps.magFilter = THREE.NearestFilter; steps.needsUpdate = true;
const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, gradientMap: steps, ...extra });
const ink = new THREE.MeshBasicMaterial({ color: DARK, side: THREE.BackSide });
const solid = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
const glow = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });

function part(parent, geo, color, [x, y, z] = [0, 0, 0], { line = 0.035, mat, rot, scale } = {}) {
  const m = new THREE.Mesh(geo, mat || toon(color));
  m.position.set(x, y, z);
  if (rot) m.rotation.set(...rot);
  if (scale) m.scale.set(...scale);
  m.castShadow = true; m.receiveShadow = true;
  if (line) {
    const g = geo.clone(), p = g.attributes.position, n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * line, p.getY(i) + n.getY(i) * line, p.getZ(i) + n.getZ(i) * line);
    m.add(new THREE.Mesh(g, ink));
  }
  parent.add(m);
  return m;
}
const ball = (r) => new THREE.SphereGeometry(r, 28, 20);
const pill = (r, l) => new THREE.CapsuleGeometry(r, l, 6, 16);
// a curved, tapering lock of hair or flame
function lock(points, width) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const g = new THREE.TubeGeometry(curve, 14, width, 9, false), p = g.attributes.position, c = new THREE.Vector3();
  for (let i = 0; i <= 14; i++) {
    curve.getPointAt(i / 14, c);
    const k = Math.pow(1 - i / 14, 0.65) + 0.02;
    for (let j = 0; j <= 9; j++) { const n = i * 10 + j; p.setXYZ(n, c.x + (p.getX(n) - c.x) * k, c.y + (p.getY(n) - c.y) * k, c.z + (p.getZ(n) - c.z) * k); }
  }
  g.computeVertexNormals();
  return g;
}

const LOOKS = {
  Blaze: { skin: 0xffd2ad, hair: 0xff3b30, tip: 0xffa22e, cloth: 0x8e1b2c, trim: 0xffc23c, boots: 0x3a1420, iris: '#ff7a00', glow: 0xff6a1f },
  ...MORE,
  Drip: { skin: 0xf4e4f4, hair: 0x35a0ff, tip: 0xbfeeff, cloth: 0x23489e, trim: 0xe8f6ff, boots: 0x14264f, iris: '#7a4dff', glow: 0x4cc9ff },
};

const flagPicture = (name) => { const c = document.createElement('canvas'); c.width = 384; c.height = 256; const g = c.getContext('2d'); g.beginPath(); g.rect(0, 0, 384, 256); g.clip(); flag(g, name, 384, 256); return c; };
for (const [name, [cloth, trim, glow]] of Object.entries(COUNTRIES)) LOOKS[name] = { skin: 0xf6f2ff, hair: cloth, tip: trim, cloth, trim, boots: 0x2a2438, iris: '#4a3aa8', glow };

function face(ctx, look, mood, blink) {
  ctx.clearRect(0, 0, 512, 512);
  const line = (w, c, pts) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); ctx.quadraticCurveTo(pts[2], pts[3], pts[4], pts[5]); ctx.stroke(); };
  const oval = (x, y, a, b, c) => { ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(x, y, a, b, 0, 0, 7); ctx.fill(); };
  for (const s of [-1, 1]) {
    const x = 256 + s * 98, y = 262, hurt = mood === 'hurt';
    oval(x + s * 38, y + 92, 34, 17, 'rgba(255,80,110,.45)');
    if (hurt) { line(17, '#1a1020', [x - s * 40, y - 34, x, y - 14, x + s * 30, y]); line(17, '#1a1020', [x - s * 40, y + 34, x, y + 14, x + s * 30, y]); }
    else if (mood === 'joy' || blink) line(17, '#1a1020', [x - 46, y + 12, x, y + (blink ? 26 : -48), x + 46, y + 12]);
    else {
      oval(x, y, 54, 74, '#1a1020'); oval(x, y + 5, 48, 66, '#fff');
      oval(x - s * 5, y + 7, 37, 56, '#1a1020');
      const g = ctx.createLinearGradient(0, y - 40, 0, y + 62); g.addColorStop(0, '#2a1230'); g.addColorStop(0.55, look.iris); g.addColorStop(1, '#fff3c8');
      oval(x - s * 5, y + 9, 32, 50, g); oval(x - s * 5, y + 4, 14, 24, '#1a1020');
      oval(x - 17, y - 21, 15, 19, '#fff'); oval(x + 13, y + 33, 7, 9, '#fff');
      line(19, '#1a1020', [x - 54, y - 40, x, y - 98, x + 54, y - 40]);
    }
    if (mood === 'angry') line(19, css(look.hair), [x - s * 58, y - 74, x, y - 104, x + s * 52, y - 132]);
    else line(16, css(look.hair), [x - 44, y - 118, x, y - 140, x + 44, y - 118]);
  }
  if (mood === 'hurt') { oval(256, 408, 42, 50, '#5c1228'); oval(256, 434, 26, 18, '#ff7a8a'); }
  else if (mood === 'joy') { ctx.fillStyle = '#5c1228'; ctx.beginPath(); ctx.arc(256, 372, 56, 0, Math.PI); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillRect(208, 372, 96, 15); }
  else if (mood === 'angry') { ctx.fillStyle = '#5c1228'; ctx.beginPath(); ctx.roundRect(212, 374, 88, 40, 14); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillRect(220, 380, 72, 12); ctx.fillRect(220, 398, 72, 9); }
  else line(13, '#5c1228', [222, 386, 262, 408, 296, 376]);
}

class Fighter {
  constructor(name) {
    const L = (this.look = LOOKS[name]);
    this.name = name;
    this.root = new THREE.Group();
    this.tilt = new THREE.Group(); this.root.add(this.tilt);
    const body = (this.body = new THREE.Group()); this.tilt.add(body);
    part(body, new THREE.LatheGeometry([[0.02, 0], [0.42, 0.02], [0.4, 0.16], [0.3, 0.42], [0.25, 0.66], [0.02, 0.72]].map((p) => new THREE.Vector2(...p)), 24), L.cloth, [0, 0.42, 0]);
    part(body, new THREE.TorusGeometry(0.33, 0.055, 10, 28), L.trim, [0, 0.76, 0], { rot: [Math.PI / 2, 0, 0] });
    part(body, ball(0.085), L.trim, [0, 0.76, 0.35]);
    this.legs = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * 0.18, 0.48, 0); part(g, pill(0.1, 0.16), L.boots, [0, -0.18, 0]); part(g, ball(0.16), L.boots, [0, -0.36, 0.06], { scale: [0.9, 0.7, 1.3] }); body.add(g); return g; });
    this.arms = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * 0.3, 1.02, 0); part(g, pill(0.09, 0.24), L.cloth, [0, -0.2, 0]); part(g, ball(0.125), L.skin, [0, -0.43, 0]); body.add(g); return g; });
    const head = (this.head = new THREE.Group()); head.position.y = 1.72; body.add(head);
    part(head, ball(0.72), L.skin, [0, 0, 0], { scale: [1.04, 0.96, 1] });
    this.canvas = document.createElement('canvas'); this.canvas.width = this.canvas.height = 512;
    this.tex = new THREE.CanvasTexture(this.canvas); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 4;
    const patch = new THREE.Mesh(new THREE.SphereGeometry(0.735, 32, 24, Math.PI / 2 - 0.92, 1.84, Math.PI / 2 - 0.72, 1.62), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false }));
    patch.scale.set(1.04, 0.96, 1); patch.renderOrder = 2; head.add(patch);
    this.locks = [];
    const hair = (pts, w, c = L.hair) => { const m = part(head, lock(pts, w), c, [0, 0, 0], { line: 0.03 }); this.locks.push(m); return m; };
    if (COUNTRIES[name]) { // a mascot with a helmet in the national colours and a flag on its back
      part(head, new THREE.SphereGeometry(0.8, 30, 20, 0, 7, 0, 1.2), L.hair, [0, 0.02, -0.04], { rot: [-0.25, 0, 0] });
      part(head, new THREE.TorusGeometry(0.77, 0.065, 10, 36), L.tip, [0, 0.3, -0.02], { rot: [1.32, 0, 0] });
      part(head, ball(0.13), L.tip, [0, 0.86, -0.1]);
      this.pole = part(body, new THREE.CylinderGeometry(0.035, 0.035, 2.3, 8), 0xffffff, [0.3, 2.35, -0.55]);
      const g = new THREE.PlaneGeometry(1.5, 1, 14, 1); g.translate(0.75, 0, 0);
      const map = new THREE.CanvasTexture(flagPicture(name)); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
      this.flag = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, toneMapped: false })); this.flag.position.set(0.32, 3, -0.55); this.flag.userData.rest = g.attributes.position.array.slice(); body.add(this.flag);
    } else if (MORE[name]) dress(name, { part, lock, toon, ball, pill, head, body, hair, L });
    else part(head, new THREE.SphereGeometry(0.79, 30, 20, 0, 7, 0, 1.12), L.hair, [0, 0.02, -0.06], { rot: [-0.32, 0, 0] });
    if (name === 'Blaze') {
      for (let i = 0; i < 11; i++) { const a = (i / 11) * 6.283, r = 0.5; hair([[Math.cos(a) * r, 0.38, Math.sin(a) * r - 0.1], [Math.cos(a) * 0.8, 0.78, Math.sin(a) * 0.8 - 0.16], [Math.cos(a + 0.25) * 0.86, 1.32 + 0.22 * rand(i), Math.sin(a + 0.25) * 0.75 - 0.34]], 0.27, i % 3 ? L.hair : L.tip); }
      for (const [x, k] of [[0, 1.65], [-0.26, 1.42], [0.28, 1.4]]) hair([[x, 0.5, -0.05], [x * 1.1, 1, -0.12], [x * 1.5 + 0.1, k, -0.34]], 0.31, x ? L.hair : L.tip);
      for (const x of [-0.48, -0.17, 0.16, 0.46]) hair([[x * 0.8, 0.66, 0.36], [x * 1.05, 0.52, 0.66], [x * 1.25 + 0.05, 0.26, 0.79 - Math.abs(x) * 0.35]], 0.17);
    } else if (name === 'Drip') {
      for (let i = 0; i < 9; i++) { const a = Math.PI + 0.12 + (i / 8) * (Math.PI - 0.24); hair([[Math.cos(a) * 0.55, 0.42, Math.sin(a) * 0.5], [Math.cos(a) * 0.86, -0.25, Math.sin(a) * 0.76], [Math.cos(a) * 1.02, -1.05 - 0.18 * rand(i), Math.sin(a) * 0.9 - 0.12]], 0.25, i % 4 === 2 ? L.tip : L.hair); }
      hair([[0.18, 0.72, 0.32], [-0.34, 0.5, 0.68], [-0.6, -0.12, 0.62]], 0.24); hair([[0.18, 0.72, 0.32], [0.42, 0.5, 0.62], [0.66, 0.06, 0.5]], 0.2); hair([[0.05, 0.74, 0.34], [0.02, 0.56, 0.68], [-0.12, 0.26, 0.8]], 0.14, L.tip);
      part(head, new THREE.OctahedronGeometry(0.17), 0xd8fbff, [0.34, 0.8, 0.3], { rot: [0.3, 0.4, 0.3], mat: toon(0x9be6ff) });
    }
    // a scarf that streams behind
    this.scarf = [0, 1].map((k) => { const m = part(body, lock([[k * 0.16 - 0.08, 1.12, -0.22], [k * 0.3 - 0.15, 1.1, -0.72], [k * 0.5 - 0.25, 0.95, -1.3 - 0.2 * k]], 0.13), L.trim); return m; });
    part(body, new THREE.TorusGeometry(0.24, 0.09, 10, 24), L.trim, [0, 1.12, 0], { rot: [Math.PI / 2, 0, 0] });
    this.makeWeapon(name);
    this.aura = new THREE.Mesh(new THREE.RingGeometry(0.64, 0.8, 40), solid(L.glow, 0.7)); this.aura.rotation.x = -Math.PI / 2; this.aura.position.y = 0.03; this.root.add(this.aura);
    this.mood = null;
  }
  makeWeapon(name) {
    const L = this.look, g = (this.weapon = new THREE.Group()), blade = (this.blade = new THREE.Group());
    part(g, new THREE.CylinderGeometry(0.055, 0.065, 0.5, 12), L.boots, [0.62, 0, 0], { rot: [0, 0, Math.PI / 2] });
    if (name === 'Blaze' || COUNTRIES[name]) {
      part(g, new THREE.BoxGeometry(0.12, 0.14, 0.62), L.trim, [0.88, 0, 0]);
      const s = new THREE.Shape([[0, -0.2], [0.72, -0.25], [0.86, -0.15], [1, 0.02], [0.72, 0.23], [0, 0.2]].map((p) => new THREE.Vector2(...p)));
      const e = new THREE.ExtrudeGeometry(s, { depth: 0.07, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 2 }); e.rotateX(-Math.PI / 2);
      part(blade, e, 0xffe3c0, [0, 0, 0], { mat: toon(COUNTRIES[name] ? L.glow : 0xff8a2a) });
      const c = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.13), solid(COUNTRIES[name] ? 0xffffff : 0xffe9a0, COUNTRIES[name] ? 0.7 : 0.95)); c.rotation.x = -Math.PI / 2; c.position.set(0.42, 0.13, 0); blade.add(c);
    } else if (MORE[name]) arm(name, { part, lock, ball, blade, L });
    else {
      const shaft = part(blade, new THREE.CylinderGeometry(0.045, 0.045, 0.7, 10), 0xe8f6ff, [0.32, 0.03, 0], { rot: [0, 0, Math.PI / 2] }); shaft.castShadow = true;
      for (const [x, z, k] of [[0.82, 0, 1], [0.66, 0.15, 0.55], [0.66, -0.15, 0.55]]) part(blade, new THREE.OctahedronGeometry(0.2), 0xa9ecff, [x, 0.03, z], { scale: [1.75 * k, 0.55, 0.95 * k], rot: [0, -z * 2.2, 0], mat: toon(0x55c8ff) });
    }
    blade.position.x = 0.94; g.add(blade); g.position.y = 0.82; this.root.add(g);
    this.trail = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    this.trail.position.y = 0.86; this.root.add(this.trail);
  }
  setMood(mood, blink) { const key = mood + blink; if (key !== this.mood) { this.mood = key; face(this.canvas.getContext('2d'), this.look, mood, blink); this.tex.needsUpdate = true; } }
  swoosh(angle, spin, inner, outer) {
    const n = 26, sweep = clamp(Math.abs(spin) * 0.17, 0, 2.6) * -Math.sign(spin), pos = [], col = [], idx = [], c = new THREE.Color(this.look.glow);
    for (let i = 0; i <= n; i++) { const a = angle + (sweep * i) / n, k = Math.pow(1 - i / n, 1.6); pos.push(Math.cos(a) * (inner + (outer - inner) * 0.35), 0, -Math.sin(a) * (inner + (outer - inner) * 0.35), Math.cos(a) * outer, 0, -Math.sin(a) * outer); col.push(c.r, c.g, c.b, k * 0.1, c.r, c.g, c.b, k * 0.85); if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); }
    const g = this.trail.geometry; g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4)); g.setIndex(idx);
  }
}

export class Stage {
  constructor(duel) {
    this.duel = duel; const A = (this.arena = ARENAS[duel.arena || 'lava']);
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }));
    r.setSize(W, H); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.25;
    this.out = document.createElement('canvas'); this.out.width = W; this.out.height = H; this.ctx = this.out.getContext('2d');
    const s = (this.scene = new THREE.Scene()); s.background = new THREE.Color(A.sky); s.fog = new THREE.Fog(A.fog, 20, 46);
    this.camera = new THREE.PerspectiveCamera(46, W / H, 0.1, 120);
    s.add(new THREE.HemisphereLight(0xcfd8ff, A.under, 1.7));
    const sun = (this.sun = new THREE.DirectionalLight(0xfff0dc, 3.1)); sun.position.set(-5, 13, 6); sun.castShadow = true; sun.shadow.mapSize.set(1536, 1536);
    Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6 }); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03; s.add(sun);
    this.world();
    this.fighters = duel.names.map((n) => { const f = new Fighter(n); s.add(f.root); return f; });
    this.sparks = new THREE.Group(); s.add(this.sparks);
    this.chunk = new THREE.TetrahedronGeometry(0.13); this.ring = new THREE.RingGeometry(0.82, 1, 48); this.star = new THREE.CircleGeometry(1, 24);
  }
  world() {
    const s = this.scene, R = this.duel.radius + 0.75, A = this.arena, [hue, sat, lum] = A.floor;
    const top = document.createElement('canvas'); top.width = top.height = 1024; const c = top.getContext('2d');
    c.fillStyle = `hsl(${hue},${sat}%,${lum - 9}%)`; c.fillRect(0, 0, 1024, 1024);
    for (let ring = 0; ring < 6; ring++) { const n = 6 + ring * 6; for (let i = 0; i < n; i++) { const a = (i / n) * 6.283, b = ((i + 1) / n) * 6.283, r0 = ring * 86, r1 = r0 + 86, q = rand(ring * 50 + i); c.fillStyle = `hsl(${hue + q * 14},${sat - 2 + q * 8}%,${lum + q * 9}%)`; c.beginPath(); c.arc(512, 512, r1 - 4, a + 0.012, b - 0.012); c.arc(512, 512, r0 + 4, b - 0.012, a + 0.012, true); c.fill(); } }
    c.strokeStyle = A.trim; c.lineWidth = 11; c.shadowColor = A.trim; c.shadowBlur = 34; for (const r of [190, 458]) { c.beginPath(); c.arc(512, 512, r, 0, 7); c.stroke(); }
    for (let i = 0; i < 8; i++) { const a = i * 0.7854; c.beginPath(); c.moveTo(512 + 60 * Math.cos(a), 512 + 60 * Math.sin(a)); c.lineTo(512 + (i % 2 ? 130 : 188) * Math.cos(a), 512 + (i % 2 ? 130 : 188) * Math.sin(a)); c.stroke(); }
    const map = new THREE.CanvasTexture(top); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
    const floor = new THREE.Mesh(new THREE.CircleGeometry(R, 72), new THREE.MeshToonMaterial({ map, gradientMap: steps })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; s.add(floor);
    part(s, new THREE.CylinderGeometry(R + 0.02, R - 0.35, 0.7, 72, 1, true), A.wall, [0, -0.36, 0], { line: 0 });
    part(s, new THREE.ConeGeometry(R - 0.35, 5, 14, 3, true), A.wall, [0, -3.2, 0], { rot: [Math.PI, 0.2, 0], line: 0 });
    for (let i = 0; i < 20; i++) { const a = (i / 20) * 6.283; part(s, new THREE.BoxGeometry(0.62, 0.32 + 0.14 * rand(i), 0.36), i % 5 ? A.stone : new THREE.Color(A.trim), [Math.cos(a) * (R - 0.12), 0.14, Math.sin(a) * (R - 0.12)], { rot: [0, -a + Math.PI / 2, 0] }); }
    this.braziers = [];
    for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.283 + 0.52, x = Math.cos(a) * (R + 1.7), z = Math.sin(a) * (R + 1.7); part(s, new THREE.CylinderGeometry(0.42, 0.55, 4.6, 8), A.wall, [x, -0.9, z]); part(s, new THREE.CylinderGeometry(0.62, 0.42, 0.36, 8), new THREE.Color(A.trim), [x, 1.55, z]); const f = new THREE.Group(); f.position.set(x, 1.7, z); for (let k = 0; k < 3; k++) { const m = new THREE.Mesh(new THREE.ConeGeometry(0.44 - k * 0.12, 1.25 - k * 0.25, 9), new THREE.MeshBasicMaterial({ color: A.flame[k] })); m.position.y = 0.55 - k * 0.1; f.add(m); } s.add(f); this.braziers.push(f); }
    this.lava = new THREE.ShaderMaterial({ uniforms: { t: { value: 0 }, a: { value: new THREE.Vector3(...A.sea[0]) }, b: { value: new THREE.Vector3(...A.sea[1]) }, d: { value: new THREE.Vector3(...A.sea[2]) } }, vertexShader: 'varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec2 p;uniform float t;uniform vec3 a,b,d;vec2 h(vec2 q){return fract(sin(vec2(dot(q,vec2(127.1,311.7)),dot(q,vec2(269.5,183.3))))*43758.5);}
      void main(){vec2 q=p*.42+vec2(t*.12,sin(t*.3)*.2);vec2 i=floor(q),f=fract(q);float m=9.,k=9.;for(int y=-1;y<2;y++)for(int x=-1;x<2;x++){vec2 g=vec2(x,y);vec2 o=.5+.42*sin(t*.7+6.28*h(i+g));float l=length(g+o-f);if(l<m){k=m;m=l;}else if(l<k)k=l;}
      float e=smoothstep(.02,.24,k-m);vec3 c=mix(a,b,e);c=mix(c,d,smoothstep(.25,.8,k-m));float r=length(p);c=mix(c,d*.8,smoothstep(14.,40.,r));gl_FragColor=vec4(c,1.);}` });
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(110, 110), this.lava); sea.rotation.x = -Math.PI / 2; sea.position.y = -5; s.add(sea);
    for (let i = 0; i < 16; i++) { const a = rand(i) * 6.283, d = 11 + rand(i + 40) * 15, h = 3 + rand(i + 80) * 8; part(s, new THREE.ConeGeometry(1 + rand(i + 9) * 1.6, h, 6), A.wall, [Math.cos(a) * d, -5 + h / 2, Math.sin(a) * d - 3], { line: 0.07 }); }
    this.embers = new THREE.Group(); for (let i = 0; i < 70; i++) this.embers.add(new THREE.Mesh(new THREE.CircleGeometry(0.035 + 0.05 * rand(i), 6), glow(i % 3 ? A.spark : 0xffffff, 0.9))); s.add(this.embers);
  }
  pose(f, i, st, t, vt) {
    const d = this.duel, other = st[1 - i], me = st[i], [x, z, vx, vz, ang, len, hp, spin] = me;
    const lost = d.loser === i && t > d.ko, won = d.loser === 1 - i && t > d.ko, age = t - d.ko;
    const hits = d.events.filter((e) => e.kind === 'hit' && e.t <= t), took = hits.filter((e) => e.who !== i).at(-1), gave = hits.filter((e) => e.who === i).at(-1);
    const sinceTook = took ? t - took.t : 9, sinceGave = gave ? t - gave.t : 9;
    f.root.position.set(x, 0, z); f.tilt.rotation.set(0, 0, 0); f.weapon.visible = f.trail.visible = f.aura.visible = true;
    const to = Math.atan2(other[0] - x, other[1] - z), want = won ? 0 : Math.atan2(Math.sin(to) * 0.75, Math.cos(to) * 0.55 + 0.75); // always lets the camera see the face
    f.body.rotation.set(0, want, 0);
    const speed = Math.hypot(vx, vz), run = vt * 13 + i, stride = clamp(speed / 5);
    f.legs.forEach((l, k) => { l.rotation.x = Math.sin(run + k * Math.PI) * 0.95 * stride; });
    let y = Math.abs(Math.sin(run)) * 0.13 * stride, sq = 1 + Math.sin(run * 2) * 0.035;
    if (sinceTook < 0.45) { const k = 1 - sinceTook / 0.45; sq = 1 + Math.sin(sinceTook * 38) * 0.3 * k; y += Math.sin(clamp(sinceTook / 0.4) * Math.PI) * 0.55; f.tilt.rotation.set(vz * 0.07 * k, 0, -vx * 0.07 * k); }
    else f.tilt.rotation.set(clamp(vz * 0.035, -0.25, 0.25), 0, clamp(-vx * 0.035, -0.25, 0.25));
    const wa = ang - want; f.arms.forEach((a, k) => { a.rotation.set(-1.25 + Math.sin(run + k * 3) * 0.12, 0, (k ? 1 : -1) * (0.55 + 0.45 * Math.sin(wa + k * Math.PI))); });
    f.head.rotation.set(-0.1 + Math.sin(run) * 0.05, 0, Math.sin(vt * 5 + i) * 0.06);
    f.scarf.forEach((m, k) => { m.rotation.set(Math.sin(vt * 9 + k) * 0.13, Math.sin(vt * 7 + k * 2) * 0.24, 0); });
    f.locks.forEach((m, k) => { m.rotation.set(Math.sin(vt * 8 + k) * 0.035, 0, Math.sin(vt * 7 + k * 1.7) * 0.035); });
    f.weapon.rotation.set(0, ang, 0); f.weapon.position.y = 0.82; f.blade.scale.set(len, 1.3 + len * 0.15, 1.45 + (len - 0.8) * 0.6);
    f.swoosh(ang, spin, 0.9, 0.94 + len);
    f.aura.scale.setScalar(1 + 0.08 * Math.sin(vt * 9)); f.aura.material.opacity = 0.55;
    if (f.flag) { const p = f.flag.geometry.attributes.position, o = f.flag.userData.rest; for (let k = 0; k < p.count; k++) { const u = o[k * 3]; p.setZ(k, Math.sin(u * 4.5 - vt * 11) * 0.11 * u); p.setY(k, o[k * 3 + 1] + Math.sin(u * 3 - vt * 8) * 0.05 * u); } p.needsUpdate = true; f.flag.rotation.y = -f.body.rotation.y; f.flag.visible = f.pole.visible = !lost; } // a flag never goes into the lava
    let mood = sinceTook < 0.6 ? 'hurt' : sinceGave < 0.8 ? 'joy' : 'angry';
    if (t < d.start) { mood = 'angry'; f.trail.visible = false; }
    if (won) { mood = 'joy'; f.trail.visible = false; const j = Math.abs(Math.sin(age * 5.5)); y = j * 0.75; sq = 0.86 + 0.24 * j; f.arms.forEach((a, k) => a.rotation.set(-2.9, 0, (k ? 1 : -1) * 0.45)); f.weapon.position.y = 0.82 + y; f.weapon.rotation.set(0, ang + age * 7, 0.25); }
    if (lost) { // sent flying into the lava
      mood = 'hurt'; f.weapon.visible = f.trail.visible = f.aura.visible = false; const l = d.launch, a = Math.min(age, 1.5);
      f.root.position.set(x + l[0] * a * 6.5, 0, z + l[1] * a * 6.5); y = 8.5 * a - 9.2 * a * a; f.tilt.rotation.set(l[1] * a * 9, a * 4, -l[0] * a * 9); f.arms.forEach((q, k) => q.rotation.set(Math.sin(age * 30 + k * 3) * 1.5, 0, (k ? 1 : -1) * 1.8)); f.root.visible = y > -5.2;
    } else f.root.visible = true;
    f.tilt.position.y = y; f.body.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
    f.body.traverse((m) => { if (m.material?.isMeshToonMaterial) { m.material.emissive.setHex(0xffffff); m.material.emissiveIntensity = sinceTook < 0.09 ? 0.8 : m.userData.lit || 0; } });
    f.setMood(mood, mood === 'angry' && (vt + i * 0.7) % 2.3 < 0.1);
  }
  effects(t) {
    this.sparks.clear();
    const add = (geo, mat, x, y, z, k) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.setScalar(k); this.sparks.add(m); return m; };
    this.duel.events.forEach((e, n) => {
      const age = t - e.t; if (age < 0 || age > 0.85) return;
      const big = e.kind === 'hit' ? 1 : e.kind === 'clash' ? 0.6 : 0.3, color = e.kind === 'clash' ? 0xfff2b0 : this.fighters[e.who].look.glow, fade = 1 - age / 0.85;
      for (let i = 0; i < 26 * big; i++) { const a = rand(n * 31 + i) * 6.283, v = (2 + 6.5 * rand(n * 17 + i + 5)) * big + 1, up = 2 + 6 * rand(n * 13 + i + 9) * big; const m = add(this.chunk, solid(i % 3 ? color : 0xffffff, fade), e.x + Math.cos(a) * v * age, 0.9 + up * age - 9 * age * age, e.z + Math.sin(a) * v * age, (0.5 + 1.4 * rand(i)) * fade); m.rotation.set(age * 12 + i, age * 9, 0); }
      if (e.kind === 'wall') return;
      const ring = add(this.ring, solid(color, fade * 0.9), e.x, 0.08, e.z, 0.4 + ease(age / 0.5) * 2.9 * big); ring.rotation.x = -Math.PI / 2;
      if (age < 0.16) { const f = add(this.star, glow(0xffffff, 1 - age / 0.16), e.x, 1.1, e.z, (0.4 + age * 6) * big); f.lookAt(this.camera.position); }
    });
    const d = this.duel, splash = t - d.ko - 1.42; // the lava answers
    if (splash > 0 && splash < 1.2) { const l = d.launch, p = d.koAt; for (let i = 0; i < 40; i++) { const a = rand(i) * 6.283, v = 1 + 3 * rand(i + 3); add(this.chunk, solid(this.arena.flame[1 + (i % 2)], 1 - splash / 1.2), p[0] + l[0] * 9.7 + Math.cos(a) * v * splash, -5 + (5 + 7 * rand(i + 8)) * splash - 8 * splash * splash, p[1] + l[1] * 9.7 + Math.sin(a) * v * splash, 2.3); } }
  }
  hud(n, t, vt, st) {
    const c = this.ctx, d = this.duel; c.drawImage(this.renderer.domElement, 0, 0);
    const v = c.createRadialGradient(W / 2, H / 2, 620, W / 2, H / 2, 1250); v.addColorStop(0, 'rgba(10,2,20,0)'); v.addColorStop(1, 'rgba(10,2,20,.62)'); c.fillStyle = v; c.fillRect(0, 0, W, H);
    const write = (s, x, y, size, color, edge = size * 0.24, align = 'center', room = 980) => { c.font = `900 ${size}px Inter, sans-serif`; c.textAlign = align; const w = c.measureText(s).width; if (w > room) c.font = `900 ${size * room / w}px Inter, sans-serif`; c.lineJoin = 'round'; c.lineWidth = edge; c.strokeStyle = '#120c1c'; c.strokeText(s, x, y); c.fillStyle = color; c.fillText(s, x, y); };
    d.names.forEach((name, i) => {
      const hp = clamp(st[i][6] / 100), late = clamp(st[i][8] / 100), x = i ? 548 : 72, col = css(LOOKS[name].glow), hit = d.events.filter((e) => e.kind === 'hit' && e.who !== i && e.t <= t).at(-1), k = hit ? Math.max(0, 1 - (t - hit.t) / 0.35) : 0, sx = Math.sin(vt * 90) * 13 * k;
      c.save(); c.translate(sx, 0); c.fillStyle = '#120c1c'; c.beginPath(); c.roundRect(x - 8, 202, 476, 66, 26); c.fill(); c.fillStyle = '#3a2c50'; c.beginPath(); c.roundRect(x, 210, 460, 50, 20); c.fill(); c.save(); c.clip();
      const bar = (f, color) => { c.fillStyle = color; c.fillRect(i ? x : x + 460 * (1 - f), 210, 460 * f, 50); }; bar(late, '#fff'); bar(hp, hp < 0.3 ? (Math.sin(vt * 16) > 0 ? '#ff3b4e' : '#ff8a96') : col); c.fillStyle = 'rgba(255,255,255,.3)'; c.fillRect(x, 214, 460, 13); c.restore();
      write(name.toUpperCase(), i ? 1020 : 60, 184, 62, col, 15, i ? 'right' : 'left', 285); write(String(Math.max(0, Math.ceil(st[i][6]))), i ? 640 : 440, 184, 54, '#fff', 13); c.restore();
    });
    write('VS', 540, 190, 62, '#ffd23c', 17);
    d.names.forEach((name, i) => { if (!COUNTRIES[name]) return; const x = i ? 864 : 60; c.fillStyle = '#120c1c'; c.fillRect(x - 6, 282, 168, 116); c.drawImage((this.flags ||= {})[name] ||= flagPicture(name), x, 288, 156, 104); });
    for (const e of d.events) { const age = t - e.t; if (e.kind !== 'hit' || age < 0 || age > 0.8) continue; const p = new THREE.Vector3(e.x, 2.7, e.z).project(this.camera), k = Math.min(1, age / 0.1); c.globalAlpha = clamp((0.8 - age) / 0.25); write('-' + e.dmg, (p.x * 0.5 + 0.5) * W, (0.5 - p.y * 0.5) * H - ease(age) * 130, (e.dmg > 17 ? 150 : 108) * (1.5 - 0.5 * k), e.dmg > 17 ? '#ffe14d' : '#fff'); c.globalAlpha = 1; }
    const said = d.captions.filter((q) => q[0] <= vt).at(-1);
    if (said && vt - said[0] < said[2]) { const a = vt - said[0], k = 1 + 0.45 * Math.exp(-a * 15) * Math.cos(a * 30); c.save(); c.translate(540, COUNTRIES[d.names[0]] ? 470 : 420); c.scale(k, k); c.rotate(-0.025); const who = said[1].startsWith('Next') ? null : d.names.find((q) => said[1].toUpperCase().includes(q.toUpperCase())); write(said[1].toUpperCase(), 0, 0, 96, who && !said[1].includes(' or ') ? css(LOOKS[who].glow) : '#fff', 26); c.restore(); }
    const fl = d.events.filter((e) => e.kind === 'hit' && t >= e.t && t - e.t < 0.1).at(-1); if (fl) { c.fillStyle = `rgba(255,255,255,${0.32 * (1 - (t - fl.t) / 0.1)})`; c.fillRect(0, 0, W, H); }
    const left = d.start - t; if (left < 1.2 && left > -0.35) { const q = left > 0 ? String(Math.ceil(left / 0.4)) : 'FIGHT!', b = left > 0 ? 1 - (left / 0.4) % 1 : -left; write(q, 540, 1040, (left > 0 ? 330 : 250) * (1.35 - 0.35 * ease(b * 3)), left > 0 ? '#fff' : '#ffd23c', 52); }
  }
  lineup(n) { // every fighter on one picture, to check the designs
    this.fighters.forEach((f) => { f.root.visible = false; });
    Object.keys(LOOKS).slice(n === -2 ? 16 : 0, n === -2 ? 34 : 16).forEach((name, i) => { const f = new Fighter(name); f.root.position.set((i % 4 - 1.5) * 2.7, 6.5 - Math.floor(i / 4) * 3.75, 12); f.body.rotation.y = i % 2 ? 0.25 : -0.25; f.setMood(['angry', 'joy'][i % 2], false); f.weapon.rotation.set(0.9, 0.35, 0); f.weapon.position.set(0.05, 0.75, 0.5); f.blade.scale.set(1, 1.4, 1.5); f.aura.visible = f.trail.visible = false; this.scene.add(f.root); });
    this.scene.fog = null; this.scene.children.filter((m) => m.isMesh || (m.isGroup && this.braziers.includes(m))).forEach((m) => { m.visible = false; }); this.embers.visible = false; this.camera.position.set(0.35, 2.4, 37.5); this.camera.lookAt(0.35, 2.2, 12); this.renderer.render(this.scene, this.camera); this.ctx.drawImage(this.renderer.domElement, 0, 0); return this.out;
  }
  draw(n) {
    if (n < 0) return this.lineup(n);
    const d = this.duel, { t, st, cam } = d.frames[n], vt = n / d.fps;
    let shake = 0; for (const e of d.events) { const a = t - e.t; if (a >= 0 && a < 0.5 && e.kind !== 'wall') shake += (e.kind === 'hit' ? 0.03 * e.dmg / 12 : 0.012) * Math.exp(-a * 9) * 10; }
    const [cx, cz, dist, orbit, pitch] = cam;
    this.camera.position.set(cx + Math.sin(orbit) * Math.cos(pitch) * dist, 0.8 + Math.sin(pitch) * dist, cz + Math.cos(orbit) * Math.cos(pitch) * dist);
    this.camera.lookAt(cx, 0.9, cz); this.camera.position.x += Math.sin(vt * 83) * shake; this.camera.position.y += Math.cos(vt * 71) * shake;
    this.lava.uniforms.t.value = vt; this.braziers.forEach((b, i) => b.scale.set(1 + 0.1 * Math.sin(vt * 17 + i), 1 + 0.22 * Math.sin(vt * 13 + i * 2), 1));
    this.embers.children.forEach((m, i) => { const k = (vt * (0.09 + 0.12 * rand(i + 3)) + rand(i)) % 1; m.position.set((rand(i + 7) - 0.5) * 20 + Math.sin(vt + i), -4 + k * 13, (rand(i + 11) - 0.5) * 16); m.material.opacity = Math.sin(k * 3.14); m.quaternion.copy(this.camera.quaternion); });
    this.fighters.forEach((f, i) => this.pose(f, i, st, t, vt)); this.effects(t);
    this.renderer.render(this.scene, this.camera); this.hud(n, t, vt, st);
    return this.out;
  }
}
