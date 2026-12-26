// Flags drawn by code, and the friendly mascots that carry them.
export const COUNTRIES = { // main colour, second colour, colour for the health bar
  India: [0xff9933, 0x138808, 0xff9933], USA: [0x3c3b6e, 0xb22234, 0x5b8cff], Brazil: [0x009c3b, 0xffdf00, 0x2ee06a], Argentina: [0x74acdf, 0xffffff, 0x7cc4ff], Japan: [0xf4f4f8, 0xbc002d, 0xff5a78],
  France: [0x1a3fa8, 0xef4135, 0x5f86ff], Italy: [0x009246, 0xce2b37, 0x35d07f], Ireland: [0x169b62, 0xff883e, 0x35d58c], Spain: [0xc60b1e, 0xffc400, 0xffc93c], Netherlands: [0xff7a1a, 0x21468b, 0xff8a2b],
  Sweden: [0x006aa7, 0xfecc00, 0xffd83c], Denmark: [0xc8102e, 0xffffff, 0xff4d62], Nigeria: [0x008751, 0xffffff, 0x2fd08a], Jamaica: [0x009b3a, 0xfed100, 0xffd83c], Germany: [0x22222a, 0xffce00, 0xffd23c],
  Indonesia: [0xce1126, 0xffffff, 0xff5566], Colombia: [0xfcd116, 0x003893, 0xffdc3c], Finland: [0xf4f6ff, 0x003580, 0x8fb4ff],
};
const bars = (c, w, h, list, upright, parts = list.map(() => 1)) => { const sum = parts.reduce((a, b) => a + b); let at = 0; list.forEach((color, i) => { const k = parts[i] / sum; c.fillStyle = color; upright ? c.fillRect(at * w, 0, k * w + 1, h) : c.fillRect(0, at * h, w, k * h + 1); at += k; }); };
const disc = (c, x, y, r, color) => { c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); };
const cross = (c, w, h, back, color) => { c.fillStyle = back; c.fillRect(0, 0, w, h); c.fillStyle = color; c.fillRect(w * 0.3, 0, w * 0.13, h); c.fillRect(0, h * 0.405, w, h * 0.19); };
const star = (c, x, y, r) => { c.beginPath(); for (let i = 0; i < 10; i++) { const a = i * 0.6283 - 1.5708, k = i % 2 ? r * 0.4 : r; c.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k); } c.fill(); };
export function flag(c, name, w, h) {
  switch (name) {
    case 'India': bars(c, w, h, ['#ff9933', '#ffffff', '#138808']); c.strokeStyle = '#000080'; c.lineWidth = h * 0.018; c.beginPath(); c.arc(w / 2, h / 2, h * 0.14, 0, 7); c.stroke(); c.lineWidth = h * 0.007; for (let i = 0; i < 24; i++) { const a = i * 0.2618; c.beginPath(); c.moveTo(w / 2, h / 2); c.lineTo(w / 2 + Math.cos(a) * h * 0.14, h / 2 + Math.sin(a) * h * 0.14); c.stroke(); } disc(c, w / 2, h / 2, h * 0.028, '#000080'); break;
    case 'USA': bars(c, w, h, [...Array(13).keys()].map((i) => (i % 2 ? '#ffffff' : '#b22234'))); c.fillStyle = '#3c3b6e'; c.fillRect(0, 0, w * 0.4, (h * 7) / 13); c.fillStyle = '#fff'; for (let r = 0; r < 9; r++) for (let i = 0; i < (r % 2 ? 5 : 6); i++) star(c, w * 0.4 * ((i * 2 + (r % 2 ? 2 : 1)) / 12), ((h * 7) / 13) * ((r + 1) / 10), h * 0.026); break;
    case 'Brazil': c.fillStyle = '#009c3b'; c.fillRect(0, 0, w, h); c.fillStyle = '#ffdf00'; c.beginPath(); c.moveTo(w * 0.085, h / 2); c.lineTo(w / 2, h * 0.12); c.lineTo(w * 0.915, h / 2); c.lineTo(w / 2, h * 0.88); c.fill(); disc(c, w / 2, h / 2, h * 0.24, '#002776'); c.save(); c.beginPath(); c.arc(w / 2, h / 2, h * 0.24, 0, 7); c.clip(); c.strokeStyle = '#fff'; c.lineWidth = h * 0.045; c.beginPath(); c.arc(w * 0.42, h * 1.08, h * 0.63, 0, 7); c.stroke(); c.restore(); break;
    case 'Argentina': bars(c, w, h, ['#74acdf', '#ffffff', '#74acdf']); c.strokeStyle = '#f6b40e'; c.lineWidth = h * 0.014; for (let i = 0; i < 16; i++) { const a = i * 0.3927; c.beginPath(); c.moveTo(w / 2, h / 2); c.lineTo(w / 2 + Math.cos(a) * h * 0.135, h / 2 + Math.sin(a) * h * 0.135); c.stroke(); } disc(c, w / 2, h / 2, h * 0.07, '#f6b40e'); break;
    case 'Japan': c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); disc(c, w / 2, h / 2, h * 0.3, '#bc002d'); break;
    case 'France': bars(c, w, h, ['#0055a4', '#ffffff', '#ef4135'], true); break;
    case 'Italy': bars(c, w, h, ['#009246', '#ffffff', '#ce2b37'], true); break;
    case 'Ireland': bars(c, w, h, ['#169b62', '#ffffff', '#ff883e'], true); break;
    case 'Nigeria': bars(c, w, h, ['#008751', '#ffffff', '#008751'], true); break;
    case 'Spain': bars(c, w, h, ['#c60b1e', '#ffc400', '#c60b1e'], false, [1, 2, 1]); break;
    case 'Netherlands': bars(c, w, h, ['#ae1c28', '#ffffff', '#21468b']); break;
    case 'Germany': bars(c, w, h, ['#000000', '#dd0000', '#ffce00']); break;
    case 'Indonesia': bars(c, w, h, ['#ce1126', '#ffffff']); break;
    case 'Colombia': bars(c, w, h, ['#fcd116', '#003893', '#ce1126'], false, [2, 1, 1]); break;
    case 'Sweden': cross(c, w, h, '#006aa7', '#fecc00'); break;
    case 'Denmark': cross(c, w, h, '#c8102e', '#ffffff'); break;
    case 'Finland': cross(c, w, h, '#ffffff', '#003580'); break;
    case 'Jamaica': c.fillStyle = '#009b3a'; c.fillRect(0, 0, w, h); c.fillStyle = '#000'; for (const x of [0, w]) { c.beginPath(); c.moveTo(x, 0); c.lineTo(w / 2, h / 2); c.lineTo(x, h); c.fill(); } c.strokeStyle = '#fed100'; c.lineWidth = h * 0.17; c.beginPath(); c.moveTo(0, 0); c.lineTo(w, h); c.moveTo(w, 0); c.lineTo(0, h); c.stroke(); break;
  }
}
