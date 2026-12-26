// The other fourteen fighters: what each one wears and which weapon it swings. All designs are original.
import * as THREE from 'three';

const look = (skin, hair, tip, cloth, trim, boots, iris, glow) => ({ skin, hair, tip, cloth, trim, boots, iris, glow });
export const MORE = {
  Moss: look(0xc98f63, 0x35c266, 0xc5f76b, 0x6b4a2b, 0xc5f76b, 0x3a2a18, '#2fbf5b', 0x43d675),
  Volt: look(0xffcfa3, 0xffc93c, 0xfff3b0, 0x23283f, 0xffc93c, 0x11131f, '#00b8d9', 0xffd23c),
  Kicko: look(0x9c6240, 0x2b1a14, 0xff8a2b, 0xff7a1f, 0xffffff, 0x1d1d28, '#b5651d', 0xff8a2b),
  Glitz: look(0xffe0d0, 0xff6fc8, 0xffc4ea, 0xd13e9c, 0xffe27a, 0x7a1f5c, '#e0339a', 0xff6fc8),
  Sensei: look(0xefc08e, 0xf4f6ff, 0xffffff, 0xb5341f, 0xf4d58a, 0x3a2418, '#4b3621', 0xe4e9fa),
  Dusty: look(0xffcfa3, 0x8a5426, 0xe0a768, 0x3f6fa3, 0xd94f3a, 0x5a3517, '#3f8f4f', 0xd9964f),
  Rusto: look(0xaeb8d6, 0x66719a, 0xff8a2b, 0x4a5480, 0xff8a2b, 0x2b3150, '#ff2040', 0x9fabd6),
  Hexa: look(0xbfe5a8, 0x5b2bb5, 0xd2b2ff, 0x3c1f7a, 0xffc93c, 0x1f1040, '#b14cff', 0xa874ff),
  Goop: look(0xffe2c6, 0xb4f000, 0xefff9e, 0xf2f6ff, 0x58c400, 0x3a4a5a, '#58a300', 0xb4f000),
  Nibbles: look(0xe9e6f5, 0x2a2440, 0x6a5e94, 0x1f1a30, 0xe0203f, 0x120e1e, '#d6002f', 0xff3355),
  Boo: look(0xd9c9ff, 0xb29bea, 0xffffff, 0xc3b0f5, 0xff9ad5, 0x9a82d8, '#3d7bff', 0xcdb8ff),
  Zorp: look(0x35d9c2, 0x1fa895, 0xb5fff3, 0x6a1fbf, 0xb5fff3, 0x35106b, '#6a1fbf', 0x35d9c2),
  Sneak: look(0xffd9b8, 0x3547b8, 0x8fa0ff, 0x26326f, 0xff3b4e, 0x141a3d, '#2f55ff', 0x6f82ff),
  Wrappy: look(0xefe2bf, 0xcdbb8e, 0xfff8e0, 0xe3d4a8, 0x2f8f9f, 0xb8a572, '#e07b00', 0xefe2bf),
};

export function dress(name, { part, lock, toon, ball, pill, head, body, hair, L }) {
  const dome = (size = 0.79, reach = 1.12, tilt = -0.32, color = L.hair) => part(head, new THREE.SphereGeometry(size, 30, 20, 0, 7, 0, reach), color, [0, 0.02, -0.06], { rot: [tilt, 0, 0] });
  const fringe = (xs = [-0.45, -0.15, 0.17, 0.46], drop = 0.28, w = 0.17) => xs.forEach((x) => hair([[x * 0.8, 0.66, 0.36], [x * 1.05, 0.54, 0.66], [x * 1.25 + 0.05, drop, 0.79 - Math.abs(x) * 0.35]], w));
  const cone = (r, h, seg = 20) => new THREE.ConeGeometry(r, h, seg);
  const tube = (a, b, h, seg = 24) => new THREE.CylinderGeometry(a, b, h, seg);
  const donut = (r, w, arc = 6.3) => new THREE.TorusGeometry(r, w, 10, 36, arc);
  switch (name) {
    case 'Moss': dome(); fringe(); for (const s of [-1, 1]) { part(head, ball(0.33), L.hair, [s * 0.62, 0.62, -0.1]); for (let i = 0; i < 4; i++) { const a = i * 1.57 + 0.4; hair([[s * 0.62, 0.8, -0.1], [s * 0.62 + Math.cos(a) * 0.2, 1.08, -0.1 + Math.sin(a) * 0.2], [s * 0.62 + Math.cos(a) * 0.5, 1.12, -0.1 + Math.sin(a) * 0.5]], 0.13, i % 2 ? L.tip : L.hair); } } break;
    case 'Volt': dome(0.8, 1.35, -0.2); part(head, donut(0.79, 0.06), 0x23283f, [0, 0.4, 0], { rot: [1.35, 0, 0], scale: [1.02, 1, 1] }); for (const s of [-1, 1]) { part(head, tube(0.21, 0.21, 0.13), 0x23283f, [s * 0.25, 0.52, 0.62], { rot: [1.1, 0, 0] }); part(head, ball(0.16), 0x4fe0ff, [s * 0.25, 0.55, 0.68], { scale: [1, 1, 0.5], line: 0 }); part(head, pill(0.04, 0.55), 0x23283f, [s * 0.38, 1.02, -0.1], { rot: [0, 0, -s * 0.35] }); part(head, ball(0.14), 0xfff3b0, [s * 0.5, 1.4, -0.1]); } break;
    case 'Kicko': for (let i = 0; i < 26; i++) { const y = 0.12 + (i / 26) * 0.75, r = Math.sqrt(Math.max(0, 0.72 - y * y * 0.8)), a = i * 2.4; if (Math.sin(a) * r > 0.42 && y < 0.5) continue; part(head, ball(0.2), i % 4 ? L.hair : 0x46291d, [Math.cos(a) * r, y, Math.sin(a) * r - 0.08]); } part(head, donut(0.74, 0.07), L.tip, [0, 0.34, 0], { rot: [1.4, 0, 0] }); break;
    case 'Glitz': dome(); fringe([-0.42, -0.1, 0.2, 0.46]); for (const s of [-1, 1]) { hair([[s * 0.6, 0.45, -0.15], [s * 1.25, 0.5, -0.3], [s * 1.3, -0.75, -0.25]], 0.33); hair([[s * 0.62, 0.45, -0.2], [s * 1.1, 0.2, -0.4], [s * 1.0, -0.95, -0.35]], 0.24, L.tip); part(head, donut(0.17, 0.07), 0xffe27a, [s * 0.68, 0.46, -0.16], { rot: [0, 1.2 * s, 0] }); } for (let i = -2; i < 3; i++) part(head, cone(0.09, 0.34 - Math.abs(i) * 0.05, 5), 0xffe27a, [i * 0.17, 0.98 - Math.abs(i) * 0.04, 0.12]); break;
    case 'Sensei': part(head, ball(0.25), L.hair, [0, 0.92, -0.12]); part(head, donut(0.17, 0.06), 0xb5341f, [0, 0.76, -0.1], { rot: [1.5, 0, 0] }); for (const s of [-1, 1]) { hair([[s * 0.7, 0.2, -0.1], [s * 0.86, -0.1, -0.15], [s * 0.78, -0.6, -0.2]], 0.17); hair([[0, -0.2, 0.72], [s * 0.28, -0.22, 0.76], [s * 0.6, -0.55, 0.62]], 0.09); } for (const x of [-0.2, 0, 0.2]) hair([[x, -0.5, 0.52], [x * 0.9, -0.85, 0.62], [x * 0.2, -1.3, 0.55]], 0.19); break;
    case 'Dusty': dome(0.77, 1.35, -0.3); part(head, tube(1.15, 1.15, 0.08, 40), 0xb9783f, [0, 0.52, 0], { rot: [-0.08, 0, 0], scale: [1.08, 1, 0.9] }); part(head, tube(0.5, 0.66, 0.62), 0xb9783f, [0, 0.84, 0]); part(head, donut(0.63, 0.06), 0xd94f3a, [0, 0.62, 0], { rot: [1.57, 0, 0] }); part(head, new THREE.CylinderGeometry(0.15, 0.15, 0.06, 5), 0xffe27a, [0, 0.72, 0.62], { rot: [1.5, 0, 0] }); break;
    case 'Rusto': part(head, new THREE.SphereGeometry(0.8, 30, 20, 0, 7, 0, 1.05), L.hair, [0, 0.03, -0.03]); part(head, donut(0.74, 0.07), 0x454f78, [0, 0.4, 0], { rot: [1.57, 0, 0] }); for (const s of [-1, 1]) { part(head, tube(0.24, 0.24, 0.2), 0x454f78, [s * 0.77, 0, 0], { rot: [0, 0, 1.57] }); part(head, ball(0.11), 0xff2040, [s * 0.9, 0, 0]); part(head, cone(0.15, 0.6, 8), L.tip, [s * 0.5, 0.95, 0], { rot: [0, 0, -s * 0.45] }); } part(head, tube(0.12, 0.15, 0.4, 10), 0x454f78, [0, 0.95, -0.05]); part(head, ball(0.13), 0xff2040, [0, 1.2, -0.05]); break;
    case 'Hexa': dome(); fringe([-0.44, 0.44], 0.2); for (const s of [-1, 1]) hair([[s * 0.6, 0.3, -0.05], [s * 0.88, -0.3, 0], [s * 0.9, -1.1, -0.1]], 0.27); part(head, tube(1.12, 1.12, 0.08, 40), 0x3c1f7a, [0, 0.56, 0], { rot: [-0.12, 0, 0] }); part(head, lock([[0, 0.5, 0], [0, 1.2, -0.05], [0.4, 1.85, -0.2]], 0.62), 0x3c1f7a); part(head, donut(0.58, 0.07), 0xffc93c, [0, 0.66, 0], { rot: [1.5, 0, 0] }); break;
    case 'Goop': for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.283; if (Math.sin(a) > 0.75) continue; hair([[Math.cos(a) * 0.5, 0.35, Math.sin(a) * 0.5 - 0.1], [Math.cos(a) * 0.95, 0.65, Math.sin(a) * 0.7 - 0.15], [Math.cos(a) * 1.35, 0.95, Math.sin(a) * 0.95 - 0.2]], 0.24, i % 3 ? L.hair : L.tip); } for (const x of [-0.35, 0, 0.35]) hair([[x * 0.8, 0.55, 0.1], [x, 1, 0.05], [x * 1.7, 1.45, -0.1]], 0.27); part(head, donut(0.27, 0.05), 0xffc93c, [0.29, -0.02, 0.76], { rot: [0, 0.35, 0] }); break;
    case 'Nibbles': dome(0.8, 1.2, -0.42); part(head, lock([[0, 0.72, 0.36], [0, 0.6, 0.66], [0, 0.26, 0.78]], 0.19), L.hair); for (const s of [-1, 1]) { hair([[s * 0.45, 0.6, 0.2], [s * 0.72, 0.8, 0], [s * 0.95, 0.95, -0.35]], 0.2); part(head, cone(0.17, 0.5, 8), L.skin, [s * 0.82, 0.08, -0.05], { rot: [0, 0, -s * 1.15] }); part(body, lock([[s * 0.15, 1.02, -0.1], [s * 0.42, 1.2, 0.02], [s * 0.72, 1.62, 0.05]], 0.2), L.trim); } part(body, cone(0.72, 1.05, 24), 0x7a1025, [0, 0.62, -0.34], { scale: [1, 1, 0.4], rot: [0.12, 0, 0] }); break;
    case 'Boo': for (const s of [-1, 1]) { part(head, cone(0.27, 0.55, 4), L.skin, [s * 0.46, 0.8, 0], { rot: [0, 0.6, -s * 0.25] }); part(head, cone(0.15, 0.32, 4), 0xff9ad5, [s * 0.46, 0.79, 0.12], { rot: [0, 0.6, -s * 0.25], line: 0 }); for (const y of [-0.08, -0.24]) part(head, pill(0.018, 0.4), 0x6a55a8, [s * 0.78, y, 0.42], { rot: [0, s * 0.5, 1.57 + s * y * 1.2], line: 0 }); } hair([[0, 0.7, 0.2], [0.1, 0.95, 0.25], [0.32, 1.05, 0.2]], 0.13, L.tip); part(body, lock([[0, 0.5, -0.3], [0.35, 0.6, -0.8], [0.2, 1.3, -1]], 0.18), L.skin); break;
    case 'Zorp': part(head, ball(0.62), L.skin, [0, 0.36, -0.1], { scale: [1.12, 0.9, 1] }); for (const s of [-1, 1]) { part(head, lock([[s * 0.3, 0.7, 0], [s * 0.42, 1.1, 0], [s * 0.6, 1.4, 0.05]], 0.1), L.hair); part(head, ball(0.2), 0xffffff, [s * 0.6, 1.45, 0.05]); part(head, ball(0.1), 0x6a1fbf, [s * 0.6, 1.47, 0.18], { line: 0 }); } for (const [x, y, r] of [[0.3, 0.72, 0.1], [-0.2, 0.8, 0.13], [0.02, 0.66, 0.07]]) part(head, ball(r), L.hair, [x, y, 0.3], { line: 0 }); break;
    case 'Sneak': part(head, new THREE.SphereGeometry(0.8, 30, 20, 0, 7, 0, 1.12), L.hair, [0, 0.02, -0.02]); part(head, new THREE.SphereGeometry(0.79, 30, 12, 0, 7, 1.95, 1.2), L.hair, [0, 0, 0]); part(head, new THREE.SphereGeometry(0.8, 24, 16, 3.5, 2.4, 0.9, 1.5), L.hair, [0, 0, -0.02]); part(head, donut(0.78, 0.07), L.trim, [0, 0.4, 0], { rot: [1.45, 0, 0] }); part(head, new THREE.BoxGeometry(0.46, 0.2, 0.06), 0xd6dcf5, [0, 0.45, 0.76], { rot: [-0.3, 0, 0] }); for (const k of [0, 1]) part(head, lock([[0, 0.4, -0.75], [0.25 + k * 0.2, 0.35, -1.1], [0.5 + k * 0.4, 0.1 - k * 0.25, -1.4]], 0.12), L.trim); break;
    case 'Wrappy': for (const [y, tilt, z] of [[0.62, 1.4, 0], [0.45, 1.75, 0], [-0.42, 1.5, 0.1], [-0.55, 1.7, -0.1]]) part(head, donut(Math.sqrt(0.55 - y * y * 0.88) + 0.02, 0.09), L.hair, [0, y, 0], { rot: [tilt, z, 0] }); part(head, ball(0.5), L.tip, [0, 0.36, -0.06], { scale: [1.05, 0.95, 1] }); part(head, lock([[0.4, 0.6, 0.1], [0.9, 0.85, -0.1], [1.3, 0.5, -0.2]], 0.12), L.tip); for (const y of [0.55, 0.92]) part(body, donut(y < 0.7 ? 0.41 : 0.29, 0.05), L.hair, [0, y, 0], { rot: [1.45, 0.1, 0] }); break;
  }
}

export function arm(name, { part, lock, ball, blade, L }) {
  const rod = (len, r, color, x = len / 2) => part(blade, new THREE.CylinderGeometry(r, r, len, 10), color, [x, 0.03, 0], { rot: [0, 0, Math.PI / 2] });
  const flat = (points, color, depth = 0.07) => { const e = new THREE.ExtrudeGeometry(new THREE.Shape(points.map((p) => new THREE.Vector2(...p))), { depth, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1 }); e.rotateX(-Math.PI / 2); return part(blade, e, color); };
  const ring = (r, w, x, color) => part(blade, new THREE.TorusGeometry(r, w, 10, 30), color, [x, 0.05, 0], { rot: [1.57, 0, 0] });
  const star = (n, a, b, x) => [...Array(n * 2).keys()].map((i) => { const q = (i / (n * 2)) * 6.283, r = i % 2 ? b : a; return [x + Math.cos(q) * r, Math.sin(q) * r]; });
  switch (name) {
    case 'Moss': part(blade, new THREE.CylinderGeometry(0.21, 0.07, 0.95, 10), 0x8a5a30, [0.5, 0.03, 0], { rot: [0, 0, -Math.PI / 2] }); for (const [x, z] of [[0.6, 0.17], [0.8, -0.18], [0.9, 0.12]]) part(blade, ball(0.1), L.glow, [x, 0.12, z]); break;
    case 'Volt': flat([[0, -0.05], [0.42, -0.24], [0.4, -0.06], [0.72, -0.18], [1, 0.05], [0.58, 0.22], [0.6, 0.06], [0.2, 0.2], [0.24, 0.06], [0, 0.07]], 0xffd23c); break;
    case 'Kicko': rod(0.62, 0.035, 0xd6dcf5); part(blade, new THREE.IcosahedronGeometry(0.24, 1), 0xffffff, [0.78, 0.03, 0]); part(blade, new THREE.IcosahedronGeometry(0.245, 0), 0x22222e, [0.78, 0.03, 0], { line: 0, scale: [0.94, 0.94, 0.94] }); break;
    case 'Glitz': rod(0.65, 0.05, 0xffffff); flat(star(5, 0.27, 0.12, 0.76), 0xffe27a, 0.1); break;
    case 'Sensei': rod(1, 0.06, 0x9a6232); ring(0.075, 0.035, 0.95, 0xffc93c); ring(0.075, 0.035, 0.3, 0xffc93c); break;
    case 'Dusty': rod(0.5, 0.035, 0xe0a768); ring(0.24, 0.045, 0.76, 0xf0c890); break;
    case 'Rusto': rod(0.55, 0.07, 0x454f78); flat(star(12, 0.3, 0.21, 0.72), 0xe4e9fa); part(blade, ball(0.09), 0xff2040, [0.72, 0.1, 0]); break;
    case 'Hexa': rod(0.7, 0.045, 0x8a5426); part(blade, ball(0.21), 0xc06bff, [0.8, 0.05, 0]); ring(0.27, 0.025, 0.8, 0xffc93c); break;
    case 'Goop': rod(0.5, 0.06, 0xd6e6f5); part(blade, ball(0.22), 0x9be800, [0.68, 0.04, 0]); part(blade, new THREE.ConeGeometry(0.06, 0.26, 8), 0xe4e9fa, [0.92, 0.04, 0], { rot: [0, 0, -1.57] }); break;
    case 'Nibbles': rod(0.9, 0.045, 0x3a3052); flat([[0.72, 0.02], [1, 0.05], [0.96, -0.2], [0.72, -0.42], [0.38, -0.52], [0.66, -0.3], [0.78, -0.12]], 0xff4d68); break;
    case 'Boo': rod(0.85, 0.035, 0xffffff); for (const [x, h] of [[0.35, 0.34], [0.5, 0.42], [0.65, 0.34]]) part(blade, new THREE.CapsuleGeometry(0.03, h, 4, 8), 0xffffff, [x, 0.03, 0], { rot: [1.57, 0, 0] }); flat([[0.72, -0.17], [1, 0], [0.72, 0.17]], 0xffffff); flat([[0, -0.16], [0.18, 0], [0, 0.16]], 0xffffff); break;
    case 'Zorp': rod(0.6, 0.07, 0x6a1fbf); for (const s of [-1, 1]) part(blade, lock([[0.55, 0.03, 0], [0.7, 0.03, s * 0.24], [1, 0.03, s * 0.12]], 0.08), 0x35d9c2); part(blade, ball(0.12), 0xf4ff6b, [0.78, 0.04, 0]); break;
    case 'Sneak': part(blade, new THREE.CylinderGeometry(0.12, 0.12, 0.05, 6), 0xffc93c, [0.04, 0.03, 0], { rot: [0, 0, 1.57] }); flat([[0.05, -0.07], [0.8, -0.09], [1, 0.05], [0.8, 0.06], [0.05, 0.07]], 0xdfe6ff); break;
    case 'Wrappy': flat([[0, -0.06], [0.35, -0.06], [0.5, -0.25], [0.78, -0.27], [1, 0.02], [0.8, -0.06], [0.58, -0.02], [0.42, 0.1], [0, 0.07]], 0xffc93c); break;
  }
}

// floor: hue, saturation, brightness; sea: bright line, middle, dark
export const ARENAS = {
  lava: { floor: [252, 22, 30], trim: '#ffb347', stone: 0x857bb0, wall: 0x4b4270, sky: 0x24102e, fog: 0x3a1430, sea: [[1, 0.72, 0.18], [0.62, 0.09, 0.05], [0.2, 0.03, 0.07]], flame: [0xff4a12, 0xff9a1f, 0xfff0a0], spark: 0xff8a2b, under: 0xff6a3c },
  ice: { floor: [204, 34, 38], trim: '#d8fbff', stone: 0xa9d8f0, wall: 0x3f6f96, sky: 0x0b1f3a, fog: 0x123a5c, sea: [[0.85, 0.98, 1], [0.12, 0.45, 0.72], [0.03, 0.14, 0.32]], flame: [0x2a86ff, 0x5cd0ff, 0xf0ffff], spark: 0xd8fbff, under: 0x3aa0ff },
  swamp: { floor: [96, 18, 27], trim: '#d6ff4d', stone: 0x7f9a5a, wall: 0x3f5232, sky: 0x0e1f14, fog: 0x1c3a1e, sea: [[0.8, 1, 0.2], [0.18, 0.45, 0.08], [0.04, 0.14, 0.06]], flame: [0x3fae1f, 0x9be800, 0xf4ffb0], spark: 0xb4f000, under: 0x7bd62a },
  neon: { floor: [246, 40, 21], trim: '#ff4fd8', stone: 0x5a48c0, wall: 0x2a1f66, sky: 0x0c0824, fog: 0x22104a, sea: [[0.2, 0.95, 1], [0.3, 0.08, 0.6], [0.06, 0.03, 0.2]], flame: [0xff2fb0, 0xff7ae0, 0xffffff], spark: 0x4fe8ff, under: 0xc04fff },
};
