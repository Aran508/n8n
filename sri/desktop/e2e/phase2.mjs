// Phase 2 end-to-end test: demo session, range selection, range delete, multi-select move,
// fades, markers, loop playback, track reorder, v1→v2 migration of stored projects.
// Run: npm run dev (port 1420) then `node e2e/phase2.mjs`.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const url = process.env.SRI_URL ?? 'http://localhost:1420/';
const shots = process.env.SRI_SHOTS ?? join(here, 'screenshots');
mkdirSync(shots, { recursive: true });

const fail = (m) => {
  console.error('FAIL:', m);
  process.exitCode = 1;
};
const ok = (m) => console.log('ok -', m);
const check = (cond, m, detail = '') => (cond ? ok(m) : fail(`${m} ${detail}`));

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: Number(process.env.SRI_DPR ?? 1) });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

const project = () =>
  page.evaluate(async () => {
    const req = indexedDB.open('sri');
    const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    const all = await new Promise((r) => {
      const q = db.transaction('projects').objectStore('projects').getAll();
      q.onsuccess = () => r(q.result);
    });
    return all.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))[0];
  });
const settle = () => page.waitForTimeout(800); // autosave debounce

await page.goto(url);
await page.waitForSelector('.hero');

// --- v1 migration: plant a Phase-1 style project and make sure it lists and opens.
await page.evaluate(async () => {
  const req = indexedDB.open('sri', 1);
  req.onupgradeneeded = () => {
    const db = req.result;
    for (const s of ['projects', 'assets', 'exports']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
  };
  const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
  await new Promise((r) => {
    const t = db.transaction('projects', 'readwrite');
    t.objectStore('projects').put({ manifestVersion: 1, id: 'prj_legacy', name: 'Legacy v1 project', createdAt: '2026-01-01T00:00:00.000Z', modifiedAt: '2026-01-01T00:00:00.000Z', sampleRate: 48000, tempo: 120, timeSignature: [4, 4], assets: [], tracks: [], markers: [] });
    t.oncomplete = r;
  });
});
await page.reload();
await page.waitForSelector('.hero');
await page.locator('.rail-btn[aria-label="Projects"]').click();
check(await page.getByText('Legacy v1 project').isVisible(), 'v1 project from Phase 1 is listed after migration');

// --- demo session
await page.locator('.rail-btn[aria-label="Home"]').click();
await page.getByRole('button', { name: /Try the demo/ }).click();
await page.waitForFunction(() => document.querySelectorAll('.track-head').length === 4, null, { timeout: 20000 });
await page.waitForFunction(() => document.querySelectorAll('.toast.job').length === 0);
check(true, 'demo session loads 4 synthesized stems');
await settle();
let p = await project();
check(p.manifestVersion === 4 && p.markers.length === 2 && p.tempo === 112, 'demo project saved as manifest v4 with tempo + markers', JSON.stringify({ v: p.manifestVersion, m: p.markers.length, t: p.tempo }));

// Fit the song to the window to get a predictable scale.
await page.getByRole('button', { name: 'Fit' }).click();
await page.waitForTimeout(200);
const lanes = page.locator('canvas.lane');
const lb = [await lanes.nth(0).boundingBox(), await lanes.nth(1).boundingBox()];
const totalFrames = Math.max(...p.tracks.map((t) => t.clips[0].length));

// --- range selection across two tracks, then delete its content
const xAt = (frac) => lb[0].x + 20 + frac * (lb[0].width - 40);
// The demo fills every lane from 0:00, so start the range drag on an added empty track.
await page.getByRole('button', { name: '+ Track' }).click();
const l5 = await lanes.nth(4).boundingBox();
await page.mouse.move(xAt(0.25), l5.y + l5.height / 2);
await page.mouse.down();
await page.mouse.move(xAt(0.4), lb[0].y + 10, { steps: 6 });
await page.mouse.move(xAt(0.5), lb[0].y + 10, { steps: 6 });
await page.mouse.up();
const insp = await page.locator('.inspector').innerText();
check(/Range/.test(insp) && /5 tracks/.test(insp), 'range selection spans tracks', insp.replace(/\n/g, ' '));
await page.screenshot({ path: join(shots, '10-range.png') });
await page.keyboard.press('Delete');
await settle();
p = await project();
const drumClips = p.tracks[0].clips.map((c) => [c.start, c.length]).sort((a, b) => a[0] - b[0]);
check(drumClips.length === 2 && drumClips[0][0] === 0 && drumClips[1][0] + drumClips[1][1] === totalFrames, 'delete range left a gap without moving later audio', JSON.stringify(drumClips));
await page.keyboard.press('Control+z');
await settle();
p = await project();
check(p.tracks[0].clips.length === 1, 'undo restored the deleted range');

// --- multi-select (click + shift-click) and move together
await page.mouse.click(xAt(0.1), lb[0].y + 40);
await page.keyboard.down('Shift'); // mouse.click() has no modifiers option
await page.mouse.click(xAt(0.1), lb[1].y + 40);
await page.keyboard.up('Shift');
const sel = await page.locator('.inspector').innerText();
check(/2 clips selected/.test(sel), 'shift-click builds a multi-selection');
await page.mouse.move(xAt(0.1), lb[1].y + 40);
await page.mouse.down();
await page.mouse.move(xAt(0.2), lb[1].y + 40, { steps: 8 });
await page.mouse.up();
await settle();
p = await project();
const s0 = p.tracks[0].clips[0].start;
const s1 = p.tracks[1].clips[0].start;
check(s0 > 0 && s0 === s1 && p.tracks[2].clips[0].start === 0, 'group drag moved both selected clips by the same amount only', JSON.stringify([s0, s1]));
await page.keyboard.press('Control+z');

// --- fades via inspector
await page.mouse.click(xAt(0.3), lb[1].y + 40);
await page.locator('.insp-num input').first().fill('250');
await page.locator('.insp-num input').first().blur();
await settle();
p = await project();
check(p.tracks[1].clips[0].fadeIn === 12000, 'fade-in of 250 ms stored as 12000 frames', String(p.tracks[1].clips[0].fadeIn));

// --- markers
await page.keyboard.press('Escape');
await page.locator('canvas.ruler').click({ position: { x: 300, y: 10 } });
await page.keyboard.press('m');
await settle();
p = await project();
check(p.markers.length === 3, 'M adds a marker at the playhead');

// --- track reorder
await page.locator('.track-head').nth(0).getByTitle('Move track down').click();
await settle();
p = await project();
check(p.tracks[0].name === 'Demo Bass' && p.tracks[1].name === 'Demo Drums', 'track moved down', p.tracks.map((t) => t.name).join(','));

// --- loop playback: loop the first 0.5 s and make sure the playhead wraps
await page.locator('canvas.ruler').click({ position: { x: 2, y: 10 } });
const rb = await page.locator('canvas.ruler').boundingBox();
await page.keyboard.down('Shift');
await page.mouse.move(rb.x + 2, rb.y + 10);
await page.mouse.down();
await page.mouse.move(rb.x + 40, rb.y + 10, { steps: 5 });
await page.mouse.up();
await page.keyboard.up('Shift');
await settle();
p = await project();
check(p.loop && p.loop.enabled && p.loop.end > p.loop.start, 'Shift+drag on ruler set an enabled loop', JSON.stringify(p.loop));
const loopEndSec = p.loop.end / 48000;
await page.keyboard.press('Home');
await page.keyboard.press(' ');
const samples = [];
for (let i = 0; i < 12; i++) {
  await page.waitForTimeout(150);
  samples.push(await page.evaluate(() => document.querySelector('.clock').childNodes[0].textContent));
}
await page.keyboard.press(' ');
const secs = samples.map((t) => {
  const [m, s] = t.split(':');
  return Number(m) * 60 + Number(s);
});
const wrapped = secs.some((v, i) => i > 0 && v < secs[i - 1]);
check(wrapped && Math.max(...secs) <= loopEndSec + 0.05, `playhead wraps inside the loop (≤ ${loopEndSec.toFixed(2)} s)`, secs.join(','));

await page.screenshot({ path: join(shots, '11-studio-phase2.png') });
check(errors.length === 0, 'no console errors', errors.join(' | '));
await browser.close();
console.log(process.exitCode ? 'PHASE 2 E2E FAILED' : 'PHASE 2 E2E PASSED');
