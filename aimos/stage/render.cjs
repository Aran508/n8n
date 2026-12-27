// node render.cjs duel.json|story.json out-folder [frame ...]   Without frame numbers it draws the whole video, silent.
const fs = require('fs'), http = require('http'), path = require('path'), { spawn } = require('child_process'), { chromium } = require('playwright');
const [, , file, out, ...stills] = process.argv, WORKERS = Number(process.env.AIMOS_STAGE_WORKERS || 4);
const html = `<!doctype html><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js"}}</script><script type="module">
const data = await (await fetch('/duel.json')).json(), { Stage } = await import(data.shots ? '/story.js' : '/stage.js'); await document.fonts.load('900 40px Inter'); const s = new Stage(data);
window.shot = async (n) => { const b = await new Promise((r) => s.draw(n).toBlob(r, 'image/jpeg', 0.93)); await fetch('/frame/' + n, { method: 'POST', body: b }); }; window.ready = true;</script>`;
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const waiting = new Map();
  const server = http.createServer((q, r) => {
    if (q.method === 'POST') { const parts = []; q.on('data', (b) => parts.push(b)); q.on('end', () => { waiting.get(Number(q.url.split('/').pop()))(Buffer.concat(parts)); r.end(); }); return; }
    if (q.url === '/') { r.setHeader('content-type', 'text/html'); return r.end(html); }
    const f = q.url === '/duel.json' ? path.resolve(file) : path.join(__dirname, path.normalize(q.url)); if (q.url !== '/duel.json' && !f.startsWith(__dirname)) return r.writeHead(404).end();
    if (!fs.existsSync(f)) return r.writeHead(404).end();
    r.setHeader('content-type', f.endsWith('json') ? 'application/json' : 'text/javascript'); fs.createReadStream(f).pipe(r);
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const duel = JSON.parse(fs.readFileSync(file)), total = duel.shots ? duel.total : duel.frames.length, start = Date.now();
  const work = async (list, k) => {
    const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), page = await browser.newPage();
    page.on('pageerror', (e) => { console.error(String(e)); process.exit(1); }); page.on('console', (m) => m.type() === 'error' && console.error(m.text()));
    await page.goto(`http://127.0.0.1:${server.address().port}/`); await page.waitForFunction('window.ready', null, { timeout: 60000 });
    let enc, done; const piece = path.join(out, `piece${k}.mp4`);
    if (!stills.length) { enc = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', String(duel.fps), '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-threads', '1', '-pix_fmt', 'yuv420p', piece], { stdio: ['pipe', 'inherit', 'inherit'] }); done = new Promise((r, j) => enc.on('close', (c) => (c ? j(new Error('ffmpeg failed')) : r()))); }
    for (const n of list) { const got = new Promise((r) => waiting.set(n, r)); await page.evaluate((m) => window.shot(m), n); const b = await got; waiting.delete(n); if (enc) { if (!enc.stdin.write(b)) await new Promise((r) => enc.stdin.once('drain', r)); } else fs.writeFileSync(path.join(out, `still${n}.jpg`), b); }
    if (enc) { enc.stdin.end(); await done; } await browser.close(); return piece;
  };
  if (stills.length) await work(stills.map(Number), 0);
  else { const all = [...Array(total).keys()], pieces = await Promise.all([...Array(WORKERS).keys()].map((k) => work(all.slice(Math.floor(total * k / WORKERS), Math.floor(total * (k + 1) / WORKERS)), k))); fs.writeFileSync(path.join(out, 'pieces.txt'), pieces.map((p) => `file '${path.basename(p)}'\n`).join('')); }
  console.log(`${stills.length || total} frames in ${((Date.now() - start) / 1000).toFixed(0)} s`); server.close();
})().catch((e) => { console.error(e); process.exit(1); });
