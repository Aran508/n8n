// Usage: node render.mjs <props.json> <out.mp4|out.png> <public-dir> [still-frame]
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {bundle} from '@remotion/bundler';
import {renderMedia, renderStill, selectComposition} from '@remotion/renderer';

const [propsPath, output, publicDir, still] = process.argv.slice(2);
const inputProps = JSON.parse(readFileSync(propsPath, 'utf8'));
// On an ordinary PC this is unset and Remotion downloads its own free headless browser once.
const browserExecutable = process.env.AIMOS_BROWSER || null;
const serveUrl = await bundle({entryPoint: fileURLToPath(new URL('./src/index.tsx', import.meta.url)), publicDir});
const common = {serveUrl, inputProps, browserExecutable, chromeMode: 'headless-shell'};
const composition = await selectComposition({...common, id: 'Video'});
if (still !== undefined) {
  await renderStill({...common, composition, output, frame: Math.min(Number(still), composition.durationInFrames - 1)});
} else {
  await renderMedia({...common, composition, outputLocation: output, codec: 'h264', crf: 18, muted: true, pixelFormat: 'yuv420p',
    // Default is half the CPU, so the PC stays usable. Set AIMOS_RENDER_THREADS to go faster.
    concurrency: process.env.AIMOS_RENDER_THREADS ? Number(process.env.AIMOS_RENDER_THREADS) : null});
}
