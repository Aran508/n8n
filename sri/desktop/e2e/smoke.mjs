// Phase 1 end-to-end smoke test. Run: npm run dev (port 1420) then `node e2e/smoke.mjs`.
// Uses the system Playwright; set SRI_URL to override the address.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolve Playwright from the project or a global install (CommonJS resolution honours NODE_PATH).
const { chromium } = createRequire(import.meta.url)('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const url = process.env.SRI_URL ?? 'http://localhost:1420/';
const shots = process.env.SRI_SHOTS ?? join(here, 'screenshots');
mkdirSync(shots, { recursive: true });
const fx = (n) => join(here, 'fixtures', n);

const fail = (m) => {
  console.error('FAIL:', m);
  process.exitCode = 1;
};
const ok = (m) => console.log('ok -', m);

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: Number(process.env.SRI_DPR ?? 1), acceptDownloads: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

await page.goto(url);
await page.waitForSelector('.hero');
await page.screenshot({ path: join(shots, '01-dashboard-empty.png') });
ok('dashboard renders');

// Import two WAVs (48 kHz -> bit-exact path) into a new project.
await page.setInputFiles('#sri-file-input', [fx('vocal-a4.wav'), fx('violin-e5.wav')]);
await page.waitForFunction(() => document.querySelectorAll('.track-head').length === 2, null, { timeout: 15000 });
ok('imported 2 files -> 2 tracks');

// Waveform must come from real samples: violin has 1 s of silence then signal.
const lanePixels = await page.evaluate(() => {
  const c = document.querySelectorAll('canvas.lane')[1];
  const g = c.getContext('2d');
  const dpr = window.devicePixelRatio;
  const zoom = 60; // px/s default
  const col = (sec) => {
    const x = Math.round((sec * zoom + 5) * dpr);
    const d = g.getImageData(x, 0, 1, c.height).data;
    let lit = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) lit++;
    return lit;
  };
  return { silent: col(0.5), loud: col(2.5) };
});
if (lanePixels.loud > lanePixels.silent * 2) ok(`waveform reflects audio (silent=${lanePixels.silent}px, loud=${lanePixels.loud}px)`);
else fail(`waveform does not reflect audio ${JSON.stringify(lanePixels)}`);

// Select violin clip and drag it +2 s (120 px at 60 px/s).
const lane = page.locator('canvas.lane').nth(1);
const box = await lane.boundingBox();
await page.mouse.move(box.x + 100, box.y + 50);
await page.mouse.down();
await page.mouse.move(box.x + 160, box.y + 50, { steps: 4 });
await page.mouse.move(box.x + 220, box.y + 50, { steps: 4 });
await page.mouse.up();
const status1 = await page.locator('.statusbar').innerText();
if (/start 00:02\.0/.test(status1)) ok('drag moved violin clip to ~2.0 s');
else fail('drag did not move clip: ' + status1);
const vocalStatus = await page.evaluate(() => 0);
void vocalStatus;

// Split the vocal clip at 3 s.
const lane0 = page.locator('canvas.lane').nth(0);
const b0 = await lane0.boundingBox();
await page.mouse.click(b0.x + 30, b0.y + 50); // select vocal
await page.locator('canvas.ruler').click({ position: { x: 180, y: 10 } }); // playhead 3.0 s
await page.mouse.click(b0.x + 30, b0.y + 50); // reselect (ruler click keeps selection, but be explicit)
await page.locator('canvas.ruler').click({ position: { x: 180, y: 10 } });
await page.keyboard.press('s');
const status2 = await page.locator('.statusbar').innerText();
if (/start 00:03\.000/.test(status2) && /source offset 00:03\.000/.test(status2)) ok('split at playhead created right half at 3.000 s');
else fail('split failed: ' + status2);

// Undo split, redo split.
await page.keyboard.press('Control+z');
await page.keyboard.press('Control+Shift+z');
ok('undo/redo executed without error');
await page.screenshot({ path: join(shots, '02-studio.png') });

// Export 24-bit WAV and check the header.
await page.getByRole('button', { name: /Export/ }).first().click();
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export WAV' }).click()]);
const path = await dl.path();
const buf = readFileSync(path);
const tag = buf.toString('ascii', 0, 4) + buf.toString('ascii', 8, 12);
const rate = buf.readUInt32LE(24);
const bits = buf.readUInt16LE(34);
const frames = buf.readUInt32LE(40) / (2 * 3);
if (tag === 'RIFFWAVE' && rate === 48000 && bits === 24 && Math.abs(frames - 6 * 48000) < 2) ok(`exported WAV ${rate} Hz ${bits}-bit ${frames} frames`);
else fail(`bad export header ${tag} ${rate} ${bits} ${frames}`);

// 44.1 kHz file into a 48 kHz project -> resample note is shown.
await page.setInputFiles('#sri-file-input', [fx('bass-44k.wav')]);
await page.waitForFunction(() => document.querySelectorAll('.track-head').length === 3, null, { timeout: 15000 });
const toastText = await page.locator('.toasts').innerText();
if (/Resampled 44100 Hz/.test(toastText)) ok('resampling is reported to the user');
else fail('no resampling notice: ' + toastText);

// Reload -> project persists and reopens with waveforms.
await page.waitForTimeout(900); // autosave debounce
await page.reload();
await page.waitForSelector('.hero');
await page.screenshot({ path: join(shots, '03-dashboard-with-project.png') });
await page.locator('.quick').first().click();
await page.waitForFunction(() => document.querySelectorAll('.track-head').length === 3, null, { timeout: 15000 });
await page.waitForFunction(() => document.querySelectorAll('.toast.job').length === 0, null, { timeout: 15000 });
ok('project reopened after reload with 3 tracks');
const clipsAfter = await page.evaluate(async () => {
  const req = indexedDB.open('sri');
  const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
  const all = await new Promise((r) => {
    const q = db.transaction('projects').objectStore('projects').getAll();
    q.onsuccess = () => r(q.result);
  });
  return all[0].tracks.map((t) => t.clips.length);
});
if (JSON.stringify(clipsAfter) === '[2,1,1]') ok('persisted edits: clip counts per track ' + JSON.stringify(clipsAfter));
else fail('persisted clip counts wrong: ' + JSON.stringify(clipsAfter));

// Play for a moment; playhead must advance.
await page.keyboard.press('Home');
await page.keyboard.press(' ');
await page.waitForTimeout(700);
await page.keyboard.press(' ');
const t = await page.locator('.clock').innerText();
if (!/^00:00\.000/.test(t)) ok('playback advanced playhead to ' + t.split('\n')[0]);
else fail('playhead did not move');
await page.screenshot({ path: join(shots, '04-studio-reopened.png') });

if (errors.length) fail('console errors: ' + errors.join(' | '));
await browser.close();
console.log(process.exitCode ? 'SMOKE FAILED' : 'SMOKE PASSED');
