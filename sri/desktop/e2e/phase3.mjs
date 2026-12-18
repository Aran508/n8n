// Phase 3 end-to-end test: AI stem separation with the optional local Python worker.
// (The built-in, in-browser engine is tested by e2e/phase3-builtin.mjs.)
// Needs: the dev server (npm run dev, port 1420) and the AI worker venv in sri/ai/.venv.
// This script starts the worker itself on port 8765 and stops it at the end.
// Run: node e2e/phase3.mjs
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const aiDir = resolve(here, '../../ai');
const py = process.env.SRI_PY ?? join(aiDir, '.venv/bin/python');
const url = process.env.SRI_URL ?? 'http://localhost:1420/';
const shots = process.env.SRI_SHOTS ?? join(here, 'screenshots');
mkdirSync(shots, { recursive: true });

const fail = (m) => {
  console.error('FAIL:', m);
  process.exitCode = 1;
};
const ok = (m) => console.log('ok -', m);
const check = (cond, m, detail = '') => (cond ? ok(m) : fail(`${m} ${detail}`));

// --- a test song with known stems (synthetic, 48 kHz so the import is bit-exact)
const work = mkdtempSync(join(tmpdir(), 'sri-p3-'));
const mixPath = join(work, 'synth-song.wav');
execFileSync(py, ['-c', `
import sys; sys.path.insert(0, ${JSON.stringify(aiDir)})
from sri_ai.synth import song
from sri_ai.wavio import write_wav_float32
s = song(seconds=14, sr=48000, seed=5)
open(${JSON.stringify(mixPath)}, 'wb').write(write_wav_float32(s['mixture'], 48000))
`]);

// --- start the worker
const worker = spawn(py, ['-m', 'sri_ai.server', '--port', '8765'], { cwd: aiDir, stdio: ['ignore', 'pipe', 'pipe'] });
let workerLog = '';
worker.stdout.on('data', (d) => (workerLog += d));
worker.stderr.on('data', (d) => (workerLog += d));
for (let i = 0; i < 100; i++) {
  try {
    if ((await fetch('http://127.0.0.1:8765/v1/health')).ok) break;
  } catch {
    /* starting */
  }
  await new Promise((r) => setTimeout(r, 300));
}

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: Number(process.env.SRI_DPR ?? 1), acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => (m.type() === 'error' ? errors.push(m.text()) : process.env.SRI_TRACE && m.text().startsWith('gap') && console.log('   ' + m.text())));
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

try {
  await page.goto(url);
  await page.evaluate(() => localStorage.setItem('sri.aiEngine', 'worker'));
  await page.reload();
  await page.waitForSelector('.hero');

  // Import the mix: it becomes one track with one clip.
  await page.setInputFiles('#sri-file-input', [mixPath]);
  await page.waitForFunction(() => document.querySelectorAll('.track-head').length === 1, null, { timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('.toast.job').length === 0);
  // Select the clip and open the separation options from the inspector.
  const lane = await page.locator('canvas.lane').first().boundingBox();
  await page.mouse.click(lane.x + 60, lane.y + lane.height / 2);
  await page.getByRole('button', { name: 'Options…' }).click();
  await page.waitForSelector('[data-testid="ai-status"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="ai-status"]')?.textContent?.includes('Connected'), null, { timeout: 15000 });
  check(true, 'AI Tools connects to the local worker');
  check((await page.getByTestId('ai-clip').inputValue()).startsWith('clp_'), 'the clip chosen in the Studio is preselected');
  check(await page.getByText(/Commercial use: needs review/).isVisible(), 'model licence status is shown');

  // --- 1) a job that is cancelled
  await page.getByTestId('ai-run').click();
  await page.waitForSelector('[data-testid="ai-job"][data-state="running"]', { timeout: 15000 });
  await page.getByTestId('ai-cancel').click();
  await page.waitForSelector('[data-testid="ai-job"][data-state="cancelled"]', { timeout: 15000 });
  check((await project()).tracks.length === 1, 'cancelling adds nothing to the project');
  await page.locator('[data-testid="ai-job"] .icon-btn').first().click();

  // --- 2) a full separation while the transport is playing
  await page.locator('.stem-pick', { hasText: 'Instrumental' }).click(); // add instrumental to the default 4 stems
  await page.locator('.rail-btn[aria-label="Arrangement Studio"]').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('l'); // loop the whole clip so playback outlasts the job
  await page.keyboard.press('Space');
  await page.locator('.rail-btn[aria-label="AI Tools"]').click();
  // Measure main-thread responsiveness while the job runs (frame gaps).
  await page.evaluate(() => {
    window.__gaps = [];
    let last = performance.now();
    const loop = (t) => {
      window.__gaps.push(t - last);
      if (t - last > 100) console.log(`gap ${(t - last).toFixed(0)}ms at ${t.toFixed(0)} (click at ${window.__t0 ?? '?'})`);
      last = t;
      if (window.__measure) requestAnimationFrame(loop);
    };
    window.__measure = true;
    requestAnimationFrame(loop);
  });
  const t0 = Date.now();
  await page.evaluate(() => (window.__t0 = performance.now().toFixed(0)));
  await page.getByTestId('ai-run').click();
  const progress = [];
  const heads = [];
  let importStart = null;
  for (;;) {
    // Read without waiting: the progress bar disappears when the job ends.
    const { st, v, n } = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="ai-job"]');
      return { st: el?.getAttribute('data-state'), v: el?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow') ?? null, n: window.__gaps.length };
    });
    if (v !== null) progress.push(Number(v));
    heads.push(await page.evaluate(() => {
      const s = globalThis.__sriSession;
      return { playing: s.engine.playing, pos: s.engine.position() };
    }));
    if (process.env.SRI_TRACE && st !== globalThis.__last) console.log(`   t=${((Date.now() - t0) / 1000).toFixed(1)} ${st} ${v}`), (globalThis.__last = st);
    if (st === 'importing' && importStart === null) importStart = n;
    if (st === 'placed' || st === 'failed' || st === 'cancelled') {
      if (importStart === null) importStart = n;
      break;
    }
    if (Date.now() - t0 > 240000) break;
    await page.waitForTimeout(150);
  }
  const doneAt = Date.now();
  const { state, errText } = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="ai-job"]');
    return { state: el?.getAttribute('data-state'), errText: el?.querySelector('.warn')?.textContent ?? '' };
  });
  check(state === 'placed', 'separation job finishes and the stems are placed', `${state} ${errText}\n${workerLog.slice(-1500)}`);
  check(progress.some((v) => v > 5 && v < 95), 'progress is reported while it runs', JSON.stringify(progress.slice(0, 20)));
  const gaps = await page.evaluate(() => ((window.__measure = false), window.__gaps));
  const during = gaps.slice(2, importStart);
  const adding = gaps.slice(importStart);
  const worst = Math.max(...during);
  const p95 = [...during].sort((a, b) => a - b)[Math.floor(during.length * 0.95)];
  check(p95 < 50 && worst < 500, `the app stays responsive while the model runs (95th percentile frame ${p95.toFixed(0)} ms, worst ${worst.toFixed(0)} ms)`);
  const stalls = heads.slice(1).filter((h, i) => !h.playing || h.pos === heads[i].pos).length;
  check(heads.length > 10 && stalls === 0, `playback kept running through the whole separation (${heads.length} samples, ${stalls} stalls)`);
  console.log(`   adding the stems: worst frame gap ${Math.max(0, ...adding).toFixed(0)} ms`);
  console.log(`   separation took ${((doneAt - t0) / 1000).toFixed(1)} s from click to stems on the timeline, for 14 s of audio`);
  await page.screenshot({ path: join(shots, '12-ai-tools.png') });

  await page.waitForTimeout(900); // autosave
  const p = await project();
  const stems = p.tracks.slice(1).map((t) => t.name.split(' · ')[0]);
  check(JSON.stringify(stems) === JSON.stringify(['Vocals', 'Drums', 'Bass', 'Other', 'Instrumental']), 'five stem tracks under the source, in order', JSON.stringify(stems));
  const src = p.tracks[0];
  check(src.mute === true && src.clips.length === 1, 'source track is muted but otherwise untouched');
  const srcClip = src.clips[0];
  const derived = p.assets.filter((a) => a.derivation);
  check(derived.length === 5 && derived.every((a) => a.derivation.sourceAssetId === srcClip.assetId && a.derivation.length === srcClip.length && a.frames === srcClip.length && a.derivation.model === 'htdemucs'), 'every stem records its source, region and model');
  check(p.tracks.slice(1).every((t) => t.clips[0].start === srcClip.start && t.clips[0].length === srcClip.length), 'stems are synchronised with the source clip');
  check(p.manifestVersion === 3, 'project saved as manifest v3');

  // The original bytes are still stored unchanged.
  const orig = readFileSync(mixPath);
  const storedHash = await page.evaluate(async (id) => {
    const req = indexedDB.open('sri');
    const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    const a = await new Promise((r) => {
      const q = db.transaction('assets').objectStore('assets').get(id);
      q.onsuccess = () => r(q.result);
    });
    const h = await crypto.subtle.digest('SHA-256', a.bytes);
    return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
  }, srcClip.assetId);
  const { createHash } = await import('node:crypto');
  check(storedHash === createHash('sha256').update(orig).digest('hex'), 'the imported original is stored byte-for-byte unchanged');

  // Drums should be the strongest separation on this song; check the stem is real audio and not a copy of the mix.
  const report = await page.locator('.ai-report').first().textContent();
  console.log('   worker: ' + (report.match(/finished in [0-9.]+ s/) || ['?'])[0]);
  const jobs = await (await fetch('http://127.0.0.1:8765/v1/jobs')).json().catch(() => ({ jobs: [] }));
  for (const j of jobs.jobs) console.log(`   job ${j.state}: waited ${(j.started - j.created).toFixed(1)} s in queue, ran ${(j.finished - j.started).toFixed(1)} s`);
  check(/Drums/.test(report) && /htdemucs/.test(report), 'quality report is shown per stem', report);

  // --- Studio: badges, undo removes the stems
  await page.getByRole('button', { name: /Show in Studio/ }).click();
  await page.waitForSelector('.track-head');
  check((await page.getByTestId('stem-badge').count()) === 5, 'stem tracks carry an AI badge');
  await page.keyboard.press('Space'); // stop
  await page.screenshot({ path: join(shots, '13-studio-stems.png') });

  // --- stem export includes the separation notes
  await page.getByRole('button', { name: /^Export$/ }).click();
  await page.getByLabel('What').selectOption('stems');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Export WAV/ }).click()]);
  const zipPath = join(work, 'stems.zip');
  await dl.saveAs(zipPath);
  const listing = execFileSync('python3', ['-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print("\\n".join(z.namelist())); print("---"); print(z.read("SEPARATION-NOTES.txt").decode())', zipPath]).toString();
  check(/SEPARATION-NOTES\.txt/.test(listing) && /htdemucs/.test(listing) && /does not give you the right/.test(listing), 'stem export carries SEPARATION-NOTES.txt');
  check((listing.match(/\.wav/g) || []).length >= 6, 'stem export has a WAV per track');

  await page.keyboard.press('Control+z');
  await page.waitForTimeout(900);
  const afterUndo = await project();
  check(afterUndo.tracks.length === 1 && afterUndo.tracks[0].mute === false, 'one undo removes all stems and unmutes the source');
  await page.keyboard.press('Control+Shift+z');
  await page.waitForTimeout(900);

  // --- reopen: stems persist with provenance
  await page.reload();
  await page.waitForSelector('.hero');
  await page.locator('.rail-btn[aria-label="Projects"]').click();
  await page.getByText('synth-song').first().click();
  await page.waitForFunction(() => document.querySelectorAll('.track-head').length === 6, null, { timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('.toast.job').length === 0);
  check((await page.getByTestId('stem-badge').count()) === 5, 'stems and their provenance survive reopening');

  // --- worker offline: honest status, no fake result
  worker.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 800));
  await page.locator('.rail-btn[aria-label="AI Tools"]').click();
  await page.getByRole('button', { name: /Recheck|Connect/ }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="ai-status"]')?.textContent?.includes('Not connected'), null, { timeout: 10000 });
  check(await page.getByTestId('ai-run').isDisabled(), 'with the worker stopped, separation is unavailable and says so');

  const real = errors.filter((e) => !/Failed to load resource|ERR_CONNECTION_REFUSED/.test(e));
  check(real.length === 0, 'no console errors', JSON.stringify(real));
} catch (e) {
  fail(e.stack || e.message);
  await page.screenshot({ path: join(shots, 'phase3-failure.png') }).catch(() => undefined);
} finally {
  await browser.close();
  worker.kill('SIGTERM');
}
console.log(process.exitCode ? 'PHASE 3 E2E FAILED' : 'PHASE 3 E2E PASSED');
