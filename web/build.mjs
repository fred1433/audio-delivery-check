// Assembles the static page in web/ from the command's real output.
//   npm run demo && node web/build.mjs
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWav, writeWavPcm } from '../src/wav.js';
import { cleanLoop48k } from '../demo/source-loop.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
for (const d of ['core', 'data', 'audio']) rmSync(join(here, d), { recursive: true, force: true });
for (const d of ['core', 'data', 'audio/received', 'audio/corrected']) mkdirSync(join(here, d), { recursive: true });

for (const f of ['wav.js', 'measure.js', 'rules.js', 'profile.js']) copyFileSync(join(root, 'src', f), join(here, 'core', f));
copyFileSync(join(root, 'demo/checked/report.json'), join(here, 'data/report.json'));
copyFileSync(join(root, 'demo/checked/report.csv'), join(here, 'data/report.csv'));
copyFileSync(join(root, 'profile.yaml'), join(here, 'data/profile.yaml'));

const report = JSON.parse(readFileSync(join(root, 'demo/checked/report.json'), 'utf8'));
for (const f of report.files) {
  if (f.file.endsWith('.wav') && !f.loop) copyFileSync(join(root, 'demo/delivery', f.file), join(here, 'audio/received', f.file));
  if (f.output) copyFileSync(join(root, 'demo/checked', f.output), join(here, 'audio/corrected', f.output.split('/').pop()));
}

// The seam, twice: last 2 s then first 2 s of the loop, a short pause, again.
// Fades only at the outer ends of the excerpt, never at the seam itself.
function seamPreview(path, out) {
  const a = parseWav(readFileSync(path));
  const r = a.sampleRate, n = a.frames, span = 2 * r, fade = Math.round(0.03 * r), gap = Math.round(0.6 * r);
  const chans = a.channelData.map((x) => {
    const one = new Float32Array(2 * span);
    one.set(x.subarray(n - span), 0);
    one.set(x.subarray(0, span), span);
    for (let i = 0; i < fade; i++) { one[i] *= i / fade; one[one.length - 1 - i] *= i / fade; }
    const y = new Float32Array(2 * one.length + gap);
    y.set(one, 0); y.set(one, one.length + gap);
    return y;
  });
  writeFileSync(out, writeWavPcm(chans, r, { bitDepth: 24, dither: true, seed: 5 }));
}
const loop = report.files.find((f) => f.loop);
if (loop) {
  seamPreview(join(root, 'demo/delivery', loop.file), join(here, 'audio/seam_received.wav'));
  // the same point in the clean 48 kHz source loop, rebuilt from demo/sources
  const clean = cleanLoop48k();
  const refPath = join(here, 'audio', '.source_loop.wav');
  writeFileSync(refPath, writeWavPcm(clean.channelData, 48000, { bitDepth: 24, dither: true, seed: 99 }));
  seamPreview(refPath, join(here, 'audio/seam_source.wav'));
  rmSync(refPath);
  // drawing only: 5 ms either side of the source's loop point
  const k = Math.round(48000 * 0.005), x = clean.channelData[0];
  const r4 = (v) => Math.round(v * 10000) / 10000;
  writeFileSync(join(here, 'data/source_seam.json'), JSON.stringify({
    end: Array.from(x.subarray(clean.frames - k)).map(r4), start: Array.from(x.subarray(0, k)).map(r4),
  }));
}
console.log('web/ assembled from demo/checked');
