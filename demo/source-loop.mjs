// The fireplace loop resampled to 48 kHz as a circle (wrap-around padding), so that it still
// loops cleanly. Used by build-delivery.mjs to make the delivered loop, by the tests to check
// that the source seam is clean, and by web/build.mjs for the page's comparison player.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { parseWav } from '../src/wav.js';

const here = dirname(fileURLToPath(import.meta.url));
export const LOOP_SOURCE = join(here, 'sources', 'opengameart-fireplace-loop', 'fire.wav');
export const RESAMPLE = 'aresample=48000:filter_size=64:cutoff=0.97';

function writeF32(channelData, rate, path) {
  const ch = channelData.length, n = channelData[0].length;
  const buf = Buffer.alloc(44 + n * ch * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * ch * 4, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(3, 20); buf.writeUInt16LE(ch, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * ch * 4, 28); buf.writeUInt16LE(ch * 4, 32); buf.writeUInt16LE(32, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * ch * 4, 40);
  let p = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { buf.writeFloatLE(channelData[c][i], p); p += 4; }
  writeFileSync(path, buf);
}

/** @returns {{channelData: Float32Array[], sampleRate: number, sourceRate: number, sourceFrames: number, frames: number}} */
export function cleanLoop48k(src = LOOP_SOURCE) {
  const a = parseWav(readFileSync(src));
  const n = a.frames, pad = 2 * a.sampleRate;
  const tmp = mkdtempSync(join(tmpdir(), 'adc-loop-'));
  try {
    const padded = a.channelData.map((x) => {
      const y = new Float32Array(n + 2 * pad);
      y.set(x.subarray(n - pad), 0); y.set(x, pad); y.set(x.subarray(0, pad), pad + n);
      return y;
    });
    writeF32(padded, a.sampleRate, join(tmp, 'loop_padded.wav'));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', join(tmp, 'loop_padded.wav'), '-af', RESAMPLE, '-c:a', 'pcm_f32le', join(tmp, 'loop_48k.wav')]);
    const r = parseWav(readFileSync(join(tmp, 'loop_48k.wav')));
    const n48 = Math.round((n * 48000) / a.sampleRate);
    const channelData = r.channelData.map((x) => x.slice(2 * 48000, 2 * 48000 + n48));
    return { channelData, sampleRate: 48000, sourceRate: a.sampleRate, sourceFrames: n, frames: n48 };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
