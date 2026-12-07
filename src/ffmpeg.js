// ffmpeg helpers (Node only). ffmpeg decodes non-WAV deliveries and applies the corrections;
// the tests also use its ebur128 filter as an independent reference for the measurements.
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseWav } from './wav.js';

export function ffmpegAvailable() {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}

export function probe(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_name,sample_rate,channels,bits_per_sample,bits_per_raw_sample:format=format_name',
    '-of', 'json', file], { encoding: 'utf8' });
  const j = JSON.parse(out);
  const s = (j.streams || [])[0] || {};
  return {
    codec: s.codec_name, sampleRate: Number(s.sample_rate), channels: Number(s.channels),
    bits: Number(s.bits_per_sample) || Number(s.bits_per_raw_sample) || null,
    format: j.format?.format_name,
  };
}

/** Decode any audio file ffmpeg can read to float samples at its own rate and channel count. */
export function decodeWithFfmpeg(file) {
  const dir = mkdtempSync(join(tmpdir(), 'adc-'));
  try {
    const out = join(dir, 'decoded.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-c:a', 'pcm_f32le', out]);
    return parseWav(readFileSync(out));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function r128(file, filterPrefix) {
  const out = execFileSync('ffmpeg', ['-v', 'error', '-nostats', '-i', file, '-af',
    `${filterPrefix}ebur128=metadata=1:peak=true+sample,ametadata=print:file=-`, '-f', 'null', '-'],
  { encoding: 'utf8', maxBuffer: 1 << 28 });
  const frames = [];
  let cur = null;
  for (const line of out.split('\n')) {
    if (line.startsWith('frame:')) { cur = {}; frames.push(cur); continue; }
    const m = /^lavfi\.r128\.([\w.]+)=(.*)$/.exec(line);
    if (m && cur) cur[m[1]] = Number(m[2]);
  }
  return frames;
}

/**
 * Reference values from ffmpeg's ebur128 filter, measured the way the report states them:
 * max momentary and max short-term with the file followed by silence as long as the window,
 * integrated and peaks on the file alone.
 */
export function ffmpegReference(file) {
  const plain = r128(file, '');
  const last = plain[plain.length - 1] || {};
  const m = r128(file, 'apad=pad_dur=0.5,');
  const s = r128(file, 'apad=pad_dur=3.1,');
  const db = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
  const max = (arr, k) => Math.max(...arr.map((f) => f[k]).filter((v) => Number.isFinite(v)));
  return {
    true_peak_dbtp: db(last.true_peak),
    sample_peak_dbfs: db(last.sample_peak),
    max_momentary_lufs: max(m, 'M'),
    max_short_term_lufs: max(s, 'S'),
    integrated_lufs: last.I,
  };
}
