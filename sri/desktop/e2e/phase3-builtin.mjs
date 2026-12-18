// Phase 3 end-to-end test: the built-in engine (HTDemucs in the browser, ONNX Runtime Web).
// One press of "Separate stems" in the Studio, no worker, no install.
// Needs: the dev server (npm run dev, port 1420) with public/models/htdemucs in place,
// and the AI venv in sri/ai/.venv, which computes the PyTorch reference to compare against.
// Run: node e2e/phase3-builtin.mjs
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const aiDir = resolve(here, '../../ai');
const py = process.env.SRI_PY ?? join(aiDir, '.venv/bin/python');
const url = process.env.SRI_URL ?? 'http://localhost:1420/';
const shots = process.env.SRI_SHOTS ?? join(here, 'screenshots');
const SECONDS = Number(process.env.SRI_SECONDS ?? 20);
mkdirSync(shots, { recursive: true });

const fail = (m) => {
  console.error('FAIL:', m);
  process.exitCode = 1;
};
const ok = (m) => console.log('ok -', m);
const check = (cond, m, detail = '') => (cond ? ok(m) : fail(`${m} ${detail}`));

// A synthetic song at 48 kHz: exercises resampling both ways and four overlapping segments.
const work = mkdtempSync(join(tmpdir(), 'sri-p3b-'));
const mixPath = join(work, 'builtin-song.wav');
execFileSync(py, ['-c', `
import sys; sys.path.insert(0, ${JSON.stringify(aiDir)})
from sri_ai.synth import song
from sri_ai.wavio import write_wav_float32
s = song(seconds=${SECONDS}, sr=48000, seed=11)
open(${JSON.stringify(mixPath)}, 'wb').write(write_wav_float32(s['mixture'], 48000))
`]);

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: Number(process.env.SRI_DPR ?? 1) });
const page = await ctx.newPage();
const errors = [];
const offsite = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('request', (r) => {
  const h = new URL(r.url()).hostname;
  if (!['localhost', '127.0.0.1'].includes(h) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) offsite.push(r.url());
});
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
const jobState = () =>
  page.evaluate(() => {
    const j = globalThis.__sriSession.state.aiJobs[0];
    return j ? { state: j.state, progress: j.progress, stage: j.stage, error: j.error ?? '', report: j.report ?? null } : null;
  });

try {
  await page.goto(url);
  await page.evaluate(() => localStorage.removeItem('sri.aiEngine')); // the default engine
  await page.reload();
  await page.waitForSelector('.hero');
  await page.setInputFiles('#sri-file-input', [mixPath]);
  await page.waitForFunction(() => document.querySelectorAll('.track-head').length === 1, null, { timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('.toast.job').length === 0);
  const lane = await page.locator('canvas.lane').first().boundingBox();
  await page.mouse.click(lane.x + 60, lane.y + lane.height / 2);

  // --- 1) one press starts it; Cancel adds nothing
  await page.getByTestId('separate-clip').click();
  await page.waitForSelector('[data-testid="separate-progress"]', { timeout: 10000 });
  check(true, 'one press of "Separate stems" starts the built-in engine in the Studio');
  await page.waitForFunction(() => globalThis.__sriSession.state.aiJobs[0]?.stage?.startsWith('Separating'), null, { timeout: 120000 });
  await page.locator('[data-testid="separate-progress"] button', { hasText: 'Cancel' }).click();
  await page.waitForFunction(() => globalThis.__sriSession.state.aiJobs[0]?.state === 'cancelled', null, { timeout: 15000 });
  await page.waitForTimeout(900);
  check((await project()).tracks.length === 1, 'cancelling adds nothing to the project');

  // --- 2) the full run, while playing
  await page.keyboard.press('Control+a');
  await page.keyboard.press('l');
  await page.keyboard.press('Space');
  await page.evaluate(() => {
    window.__gaps = [];
    let last = performance.now();
    const loop = (t) => {
      window.__gaps.push(t - last);
      last = t;
      if (window.__measure) requestAnimationFrame(loop);
    };
    window.__measure = true;
    requestAnimationFrame(loop);
  });
  const t0 = Date.now();
  await page.getByTestId('separate-clip').click();
  const heads = [];
  const progress = [];
  let st;
  let importStart = null;
  for (;;) {
    st = await jobState();
    if (st) progress.push(Math.round(st.progress * 100));
    heads.push(await page.evaluate(() => ({ playing: globalThis.__sriSession.engine.playing, pos: globalThis.__sriSession.engine.position(), n: window.__gaps.length })));
    if (st?.state === 'importing' && importStart === null) importStart = heads.at(-1).n;
    if (st && ['placed', 'failed', 'cancelled'].includes(st.state)) break;
    if (Date.now() - t0 > 600000) break;
    await page.waitForTimeout(250);
  }
  const took = (Date.now() - t0) / 1000;
  check(st?.state === 'placed', 'built-in separation finishes and the stems are placed', JSON.stringify(st));
  check(progress.some((v) => v > 15 && v < 90), 'progress is shown while it runs');
  const gaps = await page.evaluate(() => ((window.__measure = false), window.__gaps));
  const during = gaps.slice(2, importStart ?? gaps.length);
  const p95 = [...during].sort((a, b) => a - b)[Math.floor(during.length * 0.95)];
  const worst = Math.max(...during);
  check(p95 < 50 && worst < 500, `the page stays responsive while the model runs (95th percentile frame ${p95.toFixed(0)} ms, worst ${worst.toFixed(0)} ms)`);
  const stalls = heads.slice(1).filter((h, i) => !h.playing || h.pos === heads[i].pos).length;
  check(heads.length > 10 && stalls === 0, `playback kept running through the whole separation (${heads.length} samples, ${stalls} stalls)`);
  console.log(`   ${SECONDS} s of audio separated in ${took.toFixed(1)} s from the press to stems on the timeline (${(took / SECONDS).toFixed(2)}× the audio length, ${st.report?.workers} workers)`);
  await page.screenshot({ path: join(shots, '14-builtin-stems.png') });
  check(offsite.length === 0, 'nothing was fetched from outside the app (model and audio stay local)', offsite.slice(0, 3).join(' '));

  await page.waitForTimeout(900);
  const p = await project();
  const names = p.tracks.slice(1).map((t) => t.name.split(' · ')[0]);
  check(JSON.stringify(names) === JSON.stringify(['Vocals', 'Drums', 'Bass', 'Other']), 'four stem tracks under the source, in order', JSON.stringify(names));
  const srcClip = p.tracks[0].clips[0];
  check(p.tracks[0].mute === true, 'source track muted, not changed');
  const derived = p.assets.filter((a) => a.derivation);
  check(
    derived.length === 4 && derived.every((a) => a.derivation.model === 'htdemucs' && a.frames === srcClip.length && a.derivation.sourceAssetId === srcClip.assetId),
    'each stem records its source and model, with the exact clip length',
  );
  check(p.tracks.slice(1).every((t) => t.clips[0].start === srcClip.start), 'stems are synchronised with the source clip');

  // --- 3) the browser's stems match PyTorch's on the same input
  const stems = await page.evaluate(async (ids) => {
    const req = indexedDB.open('sri');
    const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    const out = {};
    for (const [stem, id] of ids) {
      const a = await new Promise((r) => {
        const q = db.transaction('assets').objectStore('assets').get(id);
        q.onsuccess = () => r(q.result);
      });
      const b = new Uint8Array(a.bytes);
      let s = '';
      for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
      out[stem] = btoa(s);
    }
    return out;
  }, derived.map((a) => [a.derivation.stem, a.id]));
  for (const [stem, b64] of Object.entries(stems)) writeFileSync(join(work, `browser-${stem}.wav`), Buffer.from(b64, 'base64'));
  const cmp = JSON.parse(
    execFileSync(py, ['-c', `
import sys, json, numpy as np; sys.path.insert(0, ${JSON.stringify(aiDir)})
from sri_ai.wavio import read_wav
from sri_ai.separate import separate, DemucsBackend
w = read_wav(open(${JSON.stringify(mixPath)}, 'rb').read()); mix, sr = w.audio, w.sample_rate
ref, _ = separate(mix, sr, ['vocals','drums','bass','other'], DemucsBackend(shifts=0))
out = {}
for s in ref:
    gw = read_wav(open(${JSON.stringify(work)} + '/browser-' + s + '.wav', 'rb').read()); got, gsr = gw.audio, gw.sample_rate
    r = ref[s].astype(np.float64); g = got.astype(np.float64)
    out[s] = {'sdr_vs_pytorch': float(10*np.log10((np.sum(r**2)+1e-12)/(np.sum((r-g)**2)+1e-12))), 'rate': gsr, 'shape': list(got.shape), 'ref_shape': list(ref[s].shape)}
print(json.dumps(out))
`], { cwd: aiDir, maxBuffer: 1 << 26 }).toString().trim().split('\n').at(-1),
  );
  for (const [s, v] of Object.entries(cmp))
    check(v.sdr_vs_pytorch > 30 && v.rate === 48000 && v.shape.join() === v.ref_shape.join(), `${s}: browser stem matches PyTorch (${v.sdr_vs_pytorch.toFixed(1)} dB SDR between them)`, JSON.stringify(v));

  const real = errors.filter((e) => !/Failed to load resource/.test(e));
  check(real.length === 0, 'no console errors', JSON.stringify(real));
} catch (e) {
  fail(e.stack || e.message);
  await page.screenshot({ path: join(shots, 'phase3-builtin-failure.png') }).catch(() => undefined);
} finally {
  await browser.close();
}
console.log(process.exitCode ? 'PHASE 3 BUILT-IN E2E FAILED' : 'PHASE 3 BUILT-IN E2E PASSED');
