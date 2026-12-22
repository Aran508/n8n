// Instruments + copy/paste end-to-end test: built-in instruments, beat grid, piano roll,
// pattern audio in the mix and export, reopen, undo, right-click menu, paste placement.
// Run: npm run dev (port 1420) then `node e2e/instruments.mjs`.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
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
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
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
const settle = () => page.waitForTimeout(900);
const clipsOf = (p, i) => p.tracks[i].clips.map((c) => [c.start, c.length]).sort((a, b) => a[0] - b[0]);

await page.goto(url);
await page.waitForSelector('.hero');

// 1. Instruments page lists every instrument; "Hear it" plays without errors.
await page.locator('.rail-btn[aria-label="Instruments"]').click();
const cards = await page.locator('.inst-card').count();
check(cards === 13, 'Instruments page lists 13 instruments', String(cards));
await page.getByTestId('hear-epiano').click();
await page.waitForTimeout(300);

// 2. Add a drum starter pattern: new project, track, clip, editor opens with its notes.
await page.getByTestId('preset-four-floor').click();
await page.waitForSelector('[data-testid=pattern-editor]');
check((await page.locator('.pe-note').count()) === 11, 'four-on-the-floor preset shows 11 hits in the beat grid');
await settle();
let p = await project();
check(p.manifestVersion === 4 && p.patterns.length === 1 && p.tracks.length === 1, 'project saved as manifest v4 with one pattern track');
const sr = p.sampleRate;
const barFrames = Math.round((60 / p.tempo) * 4 * sr);
check(p.tracks[0].clips[0].length === barFrames, 'pattern clip is exactly one bar long', `${p.tracks[0].clips[0].length} vs ${barFrames}`);

// 3. Beat grid: click an empty cell adds a hit, click again removes it; drag paints.
const grid = page.getByTestId('pe-grid');
const gb = await grid.boundingBox();
const cell = (step, row, cw = 30, rh = 22) => ({ x: gb.x + step * cw + cw / 2, y: gb.y + row * rh + rh / 2 });
const before = (await project()).patterns[0].notes.length;
let c = cell(1, 0); // kick row (top), step 2
await page.mouse.click(c.x, c.y);
await settle();
check((await project()).patterns[0].notes.length === before + 1, 'clicking a grid cell adds a hit');
await page.mouse.click(c.x, c.y);
await settle();
check((await project()).patterns[0].notes.length === before, 'clicking it again removes the hit');
const a1 = cell(0, 6);
const a2 = cell(7, 6); // shaker row, paint 8 steps
await page.mouse.move(a1.x, a1.y);
await page.mouse.down();
await page.mouse.move(a2.x, a2.y, { steps: 12 });
await page.mouse.up();
await settle();
p = await project();
check(p.patterns[0].notes.filter((n) => n.pitch === 70).length === 8, 'dragging paints 8 shaker hits in one stroke');
await page.keyboard.press('Control+z');
await settle();
check((await project()).patterns[0].notes.filter((n) => n.pitch === 70).length === 0, 'one undo removes the whole painted stroke');

// 4. Loop preview plays and shows a moving step cursor.
await page.getByTestId('pe-play').click();
await page.waitForTimeout(700);
check((await page.locator('.pe-cursor').count()) === 1, 'Play loop shows the step cursor');
await page.getByTestId('pe-play').click();

// 5. Piano roll: add a bass track from the Studio menu, draw a long note and a chord.
await page.getByTestId('add-instrument').click();
await page.getByTestId('menu-add-synth-bass').click();
await page.waitForSelector('.pe-grid.roll');
const roll = await page.getByTestId('pe-grid').boundingBox();
const keyY = async (name) => {
  const k = page.locator('.pe-key', { hasText: new RegExp(`^${name}$`) }).first();
  const b = await k.boundingBox();
  return b.y + b.height / 2;
};
const yA2 = await keyY('A2');
const x0 = roll.x + 0 * 22 + 5;
const x4 = roll.x + 6 * 22 - 3;
await page.mouse.move(x0, yA2);
await page.mouse.down();
await page.mouse.move(x4, yA2, { steps: 8 });
await page.mouse.up();
await settle();
p = await project();
let bass = p.patterns.find((x) => x.instrument === 'synth-bass');
check(bass.notes.length === 1 && bass.notes[0].pitch === 45 && bass.notes[0].length === 6, 'drawing in the piano roll adds an A2 note 6 steps long', JSON.stringify(bass.notes));
await page.getByTestId('pe-chord').selectOption('power');
const yE2 = await keyY('E2');
await page.mouse.click(roll.x + 8 * 22 + 8, yE2);
await settle();
bass = (await project()).patterns.find((x) => x.instrument === 'synth-bass');
check(bass.notes.filter((n) => n.step === 8).map((n) => n.pitch).sort().join() === '40,47,52', 'power-chord tool adds E2, B2, E3 with one click', JSON.stringify(bass.notes));
await page.screenshot({ path: join(shots, 'instruments-roll.png') });

// 6. Changing the tempo re-renders the pattern and resizes its whole clip.
const tempo = page.locator('label[title="Tempo (BPM)"] input');
await tempo.fill('60');
await tempo.blur();
await settle();
p = await project();
check(p.tempo === 60 && p.tracks[0].clips[0].length === barFrames * 2, 'halving the tempo doubles the pattern clip', `${p.tempo} ${p.tracks[0].clips[0].length}`);

// 7. Copy / paste: select the drum clip, Ctrl+C, Ctrl+V lands right after it (not on top).
await page.getByRole('button', { name: 'Close note editor' }).click();
const lane0 = page.locator('canvas.lane').first();
const lb = await lane0.boundingBox();
await page.mouse.click(lb.x + 15, lb.y + lb.height / 2);
await page.keyboard.press('Control+c');
await page.keyboard.press('Control+v');
await settle();
p = await project();
const L = p.tracks[0].clips[0].length;
check(JSON.stringify(clipsOf(p, 0)) === JSON.stringify([[0, L], [L, L]]), 'Ctrl+V pastes right after the original, not on top of it', JSON.stringify(clipsOf(p, 0)));
await page.keyboard.press('Control+v');
await settle();
p = await project();
check(JSON.stringify(clipsOf(p, 0)) === JSON.stringify([[0, L], [L, L], [2 * L, L]]), 'pressing Ctrl+V again lays the next copy end to end');
await page.getByRole('button', { name: 'Paste', exact: true }).click();
await settle();
check((await project()).tracks[0].clips.length === 4, 'the toolbar Paste button pastes too');

// 8. Right-click menu: Paste here at the mouse position on another track.
const lane1 = page.locator('canvas.lane').nth(1);
const l1 = await lane1.boundingBox();
const zoom = await page.evaluate(() => 60); // default px/s
const atX = l1.x + 400;
await page.mouse.click(atX, l1.y + l1.height / 2, { button: 'right' });
await page.waitForSelector('.ctx-menu');
await page.screenshot({ path: join(shots, 'instruments-menu.png') });
await page.getByTestId('menu-paste').click();
await settle();
p = await project();
const pasted = p.tracks[1].clips.filter((x) => x.assetId === p.tracks[0].clips[0].assetId);
const mouse = Math.round((400 / zoom) * sr);
// the bass clip already occupies that spot, so the paste goes to the next free spot after it
const blocker = p.tracks[1].clips.find((x) => x.assetId !== pasted[0]?.assetId && x.start <= mouse + L && x.start + x.length > mouse);
const want = blocker ? blocker.start + blocker.length : mouse;
check(pasted.length === 1 && Math.abs(pasted[0].start - want) < sr * 0.05, 'right-click "Paste here" pastes at the mouse, or the next free spot on that track', `${pasted[0]?.start} vs ~${want}`);
await page.mouse.click(lb.x + 15, lb.y + lb.height / 2, { button: 'right' });
await page.getByTestId('menu-repeat').click();
await settle();
check((await project()).tracks[0].clips.length === 7, 'right-click "Repeat 3 more times" adds 3 copies');
await page.mouse.click(lb.x + 15, lb.y + lb.height / 2, { button: 'right' });
await page.getByTestId('menu-edit-pattern').click();
check(await page.getByTestId('pattern-editor').isVisible(), 'right-click "Edit notes…" opens the note editor');

// 9. Export the mix: the drum pattern is really in the audio.
await page.getByRole('button', { name: /Export/ }).first().click();
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export WAV' }).click()]);
const wav = readFileSync(await dl.path());
let peak = 0;
const data = wav.indexOf('data') + 8;
const bps = wav.readUInt16LE(34) / 8;
for (let i = data; i + bps <= wav.length; i += bps * 50) {
  const v = bps === 3 ? (wav.readIntLE(i, 3) / 8388608) : wav.readInt16LE(i) / 32768;
  peak = Math.max(peak, Math.abs(v));
}
check(peak > 0.1 && peak < 1, 'exported mix contains the instruments (peak in range)', String(peak));

// 10. Reload: notes and clips come back, and the audio is rendered again (no stored bytes).
const saved = await project();
await page.reload();
await page.waitForSelector('.hero');
await page.locator('.rail-btn[aria-label="Projects"]').click();
await page.getByText(saved.name).first().click();
await page.waitForSelector('canvas.lane');
await settle();
const back = await project();
check(JSON.stringify(back.patterns) === JSON.stringify(saved.patterns) && back.tracks.length === saved.tracks.length, 'reopened project has the same patterns and tracks');
const offline = await page.locator('text=offline').count();
check(offline === 0, 'pattern tracks reopen without "offline" media');

// 11. Short windows (laptops): the Studio, its bottom panel and the note editor stay inside the window.
for (const [w, h] of [[1340, 640], [1024, 600]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(300);
  const l0 = await page.locator('canvas.lane').first().boundingBox();
  await page.mouse.click(l0.x + 15, l0.y + l0.height / 2, { button: 'right' });
  await page.getByTestId('menu-edit-pattern').click();
  await page.waitForSelector('[data-testid=pattern-editor]');
  const fit = await page.evaluate(() => {
    const b = (q) => document.querySelector(q)?.getBoundingClientRect().bottom ?? 0;
    return { win: innerHeight, shell: b('.shell'), editor: b('.pattern-editor'), rail: b('.rail') };
  });
  const lanes = await page.evaluate(() => document.querySelector('.tl-scroll')?.getBoundingClientRect().height ?? 0);
  check(fit.editor > 0 && fit.shell <= fit.win && fit.editor <= fit.win && fit.rail <= fit.win, `at ${w}×${h} nothing is cut off at the bottom`, JSON.stringify(fit));
  check(lanes >= 90, `at ${w}×${h} the timeline keeps room above the note editor`, String(lanes));
  await page.getByRole('button', { name: 'Close note editor' }).click();
}
const l0 = await page.locator('canvas.lane').first().boundingBox();
await page.mouse.click(l0.x + 15, l0.y + l0.height / 2);
const insp = await page.evaluate(() => [document.querySelector('.inspector')?.getBoundingClientRect().bottom, innerHeight]);
check(insp[0] && insp[0] <= insp[1], 'the clip panel (gain, fades, Separate stems) is fully visible in a short window', JSON.stringify(insp));

check(errors.length === 0, 'no console errors', errors.join('\n'));
await page.screenshot({ path: join(shots, 'instruments-final.png') });
await browser.close();
console.log(process.exitCode ? 'FAILED' : 'PASSED');
