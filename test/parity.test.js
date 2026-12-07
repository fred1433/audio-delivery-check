// The JS measurements against ffmpeg's ebur128 filter, an independent implementation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { parseWav } from '../src/wav.js';
import { measure } from '../src/measure.js';
import { parseProfileYaml } from '../src/profile.js';
import { decodeWithFfmpeg, ffmpegReference } from '../src/ffmpeg.js';

const P = parseProfileYaml(readFileSync('profile.yaml', 'utf8'));
const dirs = ['demo/delivery', 'demo/checked/fixed'].filter(existsSync);
const files = dirs.flatMap((d) => readdirSync(d).filter((f) => /\.(wav|ogg)$/i.test(f)).map((f) => join(d, f)));

test('there are files to compare (run `npm run demo` first for the corrected ones)', () => {
  assert.ok(files.length >= 14, `found ${files.length}`);
});

for (const file of files) {
  test(`parity with ffmpeg: ${file}`, () => {
    const audio = extname(file).toLowerCase() === '.wav' ? parseWav(readFileSync(file)) : decodeWithFfmpeg(file);
    const m = measure(audio, P);
    const r = ffmpegReference(file);
    const close = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: js ${a} vs ffmpeg ${b.toFixed(3)}`);
    close(m.true_peak_dbtp, r.true_peak_dbtp, 0.2, 'true peak dBTP');
    close(m.sample_peak_dbfs, r.sample_peak_dbfs, 0.05, 'sample peak dBFS');
    close(m.max_momentary_lufs, r.max_momentary_lufs, 0.2, 'max momentary LUFS');
    close(m.max_short_term_lufs, r.max_short_term_lufs, 0.2, 'max short-term LUFS');
    if (m.integrated_lufs !== null) close(m.integrated_lufs, r.integrated_lufs, 0.2, 'integrated LUFS');
  });
}
