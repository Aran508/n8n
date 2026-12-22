// Project tabs + copy/paste between projects + microphone recording, end to end.
// Chromium's fake microphone (a steady beep) stands in for a real mic.
// Run: npm run dev (port 1420) then `node e2e/tabs-record.mjs`.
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

const browser = await chromium.launch({
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['microphone'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

const projects = () =>
  page.evaluate(async () => {
    const req = indexedDB.open('sri');
    const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    return new Promise((r) => {
      const q = db.transaction('projects').objectStore('projects').getAll();
      q.onsuccess = () => r(q.result);
    });
  });
const byName = async (n) => (await projects()).find((p) => p.name === n);
const settle = () => page.waitForTimeout(900);

await page.goto(url);
await page.waitForSelector('.hero');

// 1. The song project (demo session stands in for an imported, separated song).
await page.getByText('Open the demo session').first().click();
await page.waitForFunction(() => document.querySelectorAll('.track-head').length === 4, null, { timeout: 30000 });
await settle();
check((await page.getByTestId('project-tab').count()) === 1, 'opening a project adds a tab');
const song = (await projects()).find((p) => p.name.startsWith('Demo session'));

// 2. Copy two stems (bass + lead) from the song.
const lanes = page.locator('canvas.lane');
const bassBox = await lanes.nth(1).boundingBox();
const leadBox = await lanes.nth(3).boundingBox();
await page.mouse.click(bassBox.x + 30, bassBox.y + bassBox.height / 2);
await page.keyboard.down('Shift');
await page.mouse.click(leadBox.x + 600, leadBox.y + leadBox.height / 2);
await page.keyboard.up('Shift');
await page.keyboard.press('Control+c');
check(/2 clips from “Demo session/.test(await page.getByTestId('clipboard-info').innerText()), 'the tab bar shows what is on the clipboard');

// 3. New project in a new tab, paste there.
await page.getByRole('button', { name: 'New project tab' }).click();
await page.locator('.modal input, dialog input, form input').first().fill('My new song');
await page.locator('form button[type=submit]').click();
await page.waitForFunction(() => document.querySelectorAll('[data-testid=project-tab]').length === 2);
check((await page.locator('.proj-tab.active .pt-name').innerText()) === 'My new song', 'the new project opens in a second, active tab');
await page.keyboard.press('Control+v');
await settle();
let mine = await byName('My new song');
const songBass = song.tracks.find((t) => t.name === 'Demo Bass');
const songLead = song.tracks.find((t) => t.name === 'Demo Lead');
check(mine.tracks.length === 2 && mine.tracks[0].name === 'Demo Bass' && mine.tracks[1].name === 'Demo Lead', 'pasting into the new project creates tracks named after the source tracks', JSON.stringify(mine.tracks.map((t) => t.name)));
check(mine.tracks[0].clips[0].assetId === songBass.clips[0].assetId && mine.tracks[1].clips[0].assetId === songLead.clips[0].assetId, 'the pasted clips use the same stored audio (nothing re-imported)');
check(mine.assets.length === 2, 'only the assets the clips need are brought along', String(mine.assets.length));
const peaksOk = await page.evaluate(() => [...document.querySelectorAll('canvas.lane')].length === 2);
check(peaksOk, 'both pasted tracks are drawn');

// 4. Switch back to the song tab: it is unchanged; then back again: the paste is still there.
await page.getByTestId('project-tab').first().click();
await page.waitForFunction(() => document.querySelectorAll('.track-head').length === 4);
await settle();
const songAfter = (await projects()).find((p) => p.id === song.id);
check(JSON.stringify(songAfter.tracks) === JSON.stringify(song.tracks), 'the song project is unchanged by copying out of it');
await page.getByTestId('project-tab').nth(1).click();
await page.waitForFunction(() => document.querySelectorAll('.track-head').length === 2);
check((await page.locator('text=offline').count()) === 0, 'reopening the new project finds all pasted audio (shared by id)');

// 5. Record from the (fake) microphone while the pasted bass plays.
await page.locator('canvas.lane').first().click({ position: { x: 5, y: 30 } }); // playhead near 0
await page.keyboard.press('Home');
await page.getByTestId('record').click();
await page.waitForSelector('[data-testid=rec-info]');
await page.waitForTimeout(2500);
const meterWidth = await page.locator('.rec-meter b').evaluate((b) => parseFloat(b.style.width));
check(meterWidth > 1, 'the input meter moves while recording', String(meterWidth));
check(await page.evaluate(() => document.querySelector('.play-btn') !== null), 'transport stays available');
await page.getByTestId('record').click();
await page.waitForSelector('[data-testid=rec-info]', { state: 'detached' });
await settle();
mine = await byName('My new song');
const take = mine.tracks.find((t) => t.name === 'Vocal take 1');
const sr = mine.sampleRate;
check(!!take && take.clips.length === 1, 'stopping creates a "Vocal take 1" track with the recording');
const len = take?.clips[0].length ?? 0;
check(len > sr * 2 && len < sr * 4, 'the take is about as long as the recording (2–4 s)', String(len / sr));
check((take?.clips[0].start ?? 99) < sr * 0.5, 'the take starts at the playhead (latency-compensated)', String((take?.clips[0].start ?? 0) / sr));
const stored = await page.evaluate(async (id) => {
  const req = indexedDB.open('sri');
  const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
  const a = await new Promise((r) => {
    const q = db.transaction('assets').objectStore('assets').get(id);
    q.onsuccess = () => r(q.result);
  });
  if (!a) return null;
  const v = new DataView(a.bytes.buffer ?? a.bytes);
  const fmt = v.getUint16(20, true);
  const bits = v.getUint16(34, true);
  let peak = 0;
  for (let i = 44; i + 4 <= v.byteLength; i += 4 * 64) peak = Math.max(peak, Math.abs(v.getFloat32(i, true)));
  return { fmt, bits, peak };
}, take?.clips[0].assetId);
check(stored && stored.fmt === 3 && stored.bits === 32, 'the take is stored losslessly as 32-bit float WAV', JSON.stringify(stored));
check(stored && stored.peak > 0.01, 'the stored take contains the microphone signal', JSON.stringify(stored));
await page.screenshot({ path: join(shots, 'tabs-record.png') });

// 6. Undo removes the take; the R key records too.
await page.keyboard.press('Control+z');
await settle();
check(!(await byName('My new song')).tracks.some((t) => t.name === 'Vocal take 1'), 'one undo removes the take');
await page.keyboard.press('r');
await page.waitForSelector('[data-testid=rec-info]');
await page.waitForTimeout(800);
await page.keyboard.press('r');
await page.waitForSelector('[data-testid=rec-info]', { state: 'detached' });
await settle();
check((await byName('My new song')).tracks.some((t) => t.name === 'Vocal take 1'), 'R starts and stops a take');

// 6b. Allowing the mic in the claude.ai viewer reloads the page: SRI comes back to the same project.
const mineId = (await byName('My new song')).id;
await page.evaluate((id) => localStorage.setItem('sri.micResume', id), mineId);
await page.reload();
await page.waitForFunction(() => document.querySelectorAll('.track-head').length >= 3, null, { timeout: 20000 });
check((await page.locator('.proj-tab.active .pt-name').innerText()) === 'My new song', 'after the microphone-permission reload, the same project is back in the Studio');
check((await page.getByTestId('project-tab').count()) === 2, 'the tabs survive the reload');

// 7. Closing a tab keeps the project in the library.
await page.getByRole('button', { name: /Close tab Demo session/ }).click();
await page.waitForTimeout(300);
check((await page.getByTestId('project-tab').count()) === 1, 'closing a tab removes only the tab');
check(!!(await projects()).find((p) => p.id === song.id), 'the closed project is still in the library');

check(errors.length === 0, 'no console errors', errors.join('\n'));
await browser.close();
console.log(process.exitCode ? 'FAILED' : 'PASSED');
