import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseWav, WavError } from '../src/wav.js';
import { measure } from '../src/measure.js';
import { parseProfileYaml } from '../src/profile.js';
import { ffmpegReference } from '../src/ffmpeg.js';

const P = parseProfileYaml(readFileSync('profile.yaml', 'utf8'));
const dir = mkdtempSync(join(tmpdir(), 'adc-test-'));
const make = (name, args) => { const out = join(dir, name); execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, out]); return out; };

test('a 250 ms sine shows "too short to integrate", where a plain integrated reading gives the -70 floor', () => {
  const f = make('sine250.wav', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.25:sample_rate=48000', '-c:a', 'pcm_s24le']);
  const m = measure(parseWav(readFileSync(f)), P);
  assert.equal(m.integrated_lufs, null);
  assert.equal(m.integrated_note, 'too short to integrate');
  assert.equal(ffmpegReference(f).integrated_lufs, -70);
  assert.ok(Number.isFinite(m.max_momentary_lufs));
});

test('WAV header read directly: 16-bit 44.1 kHz mono', () => {
  const f = make('s16.wav', ['-f', 'lavfi', '-i', 'sine=frequency=1000:duration=0.5:sample_rate=44100', '-c:a', 'pcm_s16le']);
  const a = parseWav(readFileSync(f));
  assert.deepEqual([a.sampleRate, a.bitDepth, a.channels, a.sampleFormat], [44100, 16, 1, 'pcm']);
});

test('WAV header read directly: 24-bit 48 kHz stereo', () => {
  const f = make('s24.wav', ['-f', 'lavfi', '-i', 'sine=frequency=1000:duration=0.5:sample_rate=48000', '-af', 'pan=stereo|c0=c0|c1=0.5*c0', '-c:a', 'pcm_s24le']);
  const a = parseWav(readFileSync(f));
  assert.deepEqual([a.sampleRate, a.bitDepth, a.channels, a.sampleFormat], [48000, 24, 2, 'pcm']);
  assert.equal(measure(a, P).stereo.identical, false);
});

test('WAV header read directly: 32-bit float', () => {
  const f = make('f32.wav', ['-f', 'lavfi', '-i', 'sine=frequency=1000:duration=0.5:sample_rate=96000', '-c:a', 'pcm_f32le']);
  const a = parseWav(readFileSync(f));
  assert.deepEqual([a.sampleRate, a.bitDepth, a.channels, a.sampleFormat], [96000, 32, 1, 'float']);
});

test('a file that is not a WAV gets a clear message', () => {
  assert.throws(() => parseWav(readFileSync('demo/delivery/coins_pouch.ogg')), (e) => e instanceof WavError && /not a WAV file/.test(e.message));
  assert.throws(() => parseWav(new Uint8Array(4)), /too small/);
});

test('profile parser reads nested values', () => {
  assert.equal(P.format.sample_rate, 48000);
  assert.equal(P.categories.sfx.channels, 1);
  assert.equal(P.true_peak_max_dbtp, -1);
});

test.after(() => rmSync(dir, { recursive: true, force: true }));
