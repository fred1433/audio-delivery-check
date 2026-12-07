// Edge cases a reviewer would try first: empty and silent files, short low hits, crests near
// full scale, clipping below full scale, a sound that stops on an offset, a gain that cannot be applied.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseWav, writeWavPcm } from '../src/wav.js';
import { measure, fromDb } from '../src/measure.js';
import { evaluate, stateOf } from '../src/rules.js';
import { parseProfileYaml } from '../src/profile.js';

const P = parseProfileYaml(readFileSync('profile.yaml', 'utf8'));
const R = 48000;
const q24 = (v) => Math.round(v * 8388607) / 8388607;
const audio = (chs, bitDepth = 24) => ({
  sampleRate: R, channels: chs.length, bitDepth, sampleFormat: 'pcm', frames: chs[0].length, channelData: chs, container: 'wav',
});
const tone = (hz, seconds, amp, { fadeMs = 0, decay = 0 } = {}) => {
  const n = Math.round(seconds * R), f = Math.round((fadeMs / 1000) * R);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let g = amp * (decay ? Math.exp(-decay * i / R) : 1);
    if (f && i < f) g *= i / f;
    if (f && i >= n - f) g *= (n - 1 - i) / f;
    x[i] = q24(g * Math.sin((2 * Math.PI * hz * i) / R));
  }
  return x;
};
const check = (chs, entry = {}, ctx = {}, bitDepth = 24) => {
  const m = measure(audio(chs, bitDepth), P, { loop: !!entry.loop });
  const issues = evaluate(m, { file: 't.wav', category: 'sfx', loop: false, ...entry }, P, ctx);
  return { m, issues, codes: issues.map((i) => i.code), state: stateOf(issues) };
};

test('a WAV with no samples is returned, never Passed', () => {
  const a = parseWav(writeWavPcm([new Float32Array(0)], R, { bitDepth: 24 }));
  const { state, codes } = check(a.channelData);
  assert.equal(state, 'Returned');
  assert.deepEqual(codes, ['empty']);
});

test('digital silence, 3 ms or 1 s, is returned as "no sound", not trimmed', () => {
  for (const s of [0.003, 1]) {
    const { state, codes, issues } = check([new Float32Array(Math.round(s * R))]);
    assert.equal(state, 'Returned');
    assert.deepEqual(codes, ['no_signal']);
    assert.match(issues[0].text, /No sound above -60 dBFS/);
  }
});

test('a clean short low hit (55 Hz 150 ms, 45 Hz 200 ms, decaying, with fades) is not given a DC offset', () => {
  for (const [hz, s] of [[55, 0.15], [45, 0.2]]) {
    const { codes, m } = check([tone(hz, s, 0.5, { fadeMs: 2, decay: 12 })]);
    assert.ok(m.dc_offset_dbfs > -50, `the plain mean is ${m.dc_offset_dbfs} dBFS`);
    assert.ok(!codes.includes('dc_offset'), codes.join(','));
  }
});

test('a real DC offset on a long file is returned', () => {
  const x = tone(440, 2, 0.3, { fadeMs: 10 }).map((v, i, a) => (i > 480 && i < a.length - 480 ? q24(v + 0.01) : v));
  assert.ok(check([x]).codes.includes('dc_offset'));
});

test('a clean crest near full scale is not called clipping', () => {
  const { codes } = check([tone(100, 0.5, 0.9999, { fadeMs: 5 })]);
  assert.ok(!codes.includes('clipping'), codes.join(','));
  assert.ok(codes.includes('true_peak'));
});

test('a sound clipped and then lowered by 6 dB is caught below full scale', () => {
  const g = fromDb(-6);
  const x = tone(200, 0.5, 2, { fadeMs: 5 }).map((v) => q24(Math.max(-1, Math.min(1, v * 1)) * g));
  const { codes, issues } = check([x]);
  assert.ok(codes.includes('clipping'), codes.join(','));
  assert.match(issues.find((i) => i.code === 'clipping').text, /Possible clipping: \d+ runs of 3\+ samples flat at the file's own peak \(-6\.0 dBFS\)/);
});

test('a sound that stops on a constant offset is returned as a DC step', () => {
  const x = tone(300, 0.3, 0.5, { decay: 25 });
  const n = x.length;
  for (let i = n - 2400; i < n; i++) x[i] = q24(x[i] - 0.01);
  const { codes, issues } = check([x]);
  assert.ok(codes.includes('edge_end'), codes.join(','));
  assert.match(issues.find((i) => i.code === 'edge_end').text, /Ends on a DC step: the last 5 ms sit at -(39\.9|40\.0) dBFS/);
});

test('a sound that decays to silence is not flagged at its end', () => {
  const { codes } = check([tone(300, 0.6, 0.5, { decay: 30 })]);
  assert.ok(!codes.includes('edge_end'), codes.join(','));
});

test('identical channels in a stereo category are marked Listen', () => {
  const x = tone(220, 4, 0.2, { fadeMs: 50 });
  const { codes, state } = check([x, x], { category: 'ambience' });
  assert.ok(codes.includes('identical_stereo'));
  assert.equal(state, 'Passed');
});

test('a gain that would push a file out of its category is not applied: returned, the note names the peak, nothing written', () => {
  const dir = mkdtempSync(join(tmpdir(), 'adc-spiky-'));
  try {
    const hit = (amp) => tone(180, 0.4, amp, { decay: 15 });
    const files = { 'a.wav': hit(0.3), 'b.wav': hit(0.3), 'c.wav': hit(0.3) };
    // a single fast spike on top of a hit at the lot's level: true peak over the limit
    const spiky = hit(0.25);
    spiky[200] = q24(0.99);
    spiky[201] = q24(-0.99);
    files['spiky.wav'] = spiky;
    for (const [name, x] of Object.entries(files)) writeFileSync(join(dir, name), writeWavPcm([x], R, { bitDepth: 24 }));
    writeFileSync(join(dir, 'manifest.csv'), 'file,category,loop\n' + Object.keys(files).map((f) => `${f},sfx,no`).join('\n') + '\n');
    const out = join(dir, 'out');
    const r = spawnSync('node', ['bin/audio-delivery-check.js', join(dir), '--profile', 'profile.yaml', '--manifest', join(dir, 'manifest.csv'), '--out', out], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const rep = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'));
    const s = rep.files.find((f) => f.file === 'spiky.wav');
    assert.equal(s.state, 'Returned', JSON.stringify(s.issues));
    assert.match(s.vendor_line, /True peak \+\d+\.\d dBTP .*leaves it -\d+\.\d LU from the sfx median .*so it is not applied/);
    assert.equal(s.output, null);
    assert.ok(!existsSync(join(out, 'fixed', 'spiky.wav')));
    assert.deepEqual(readdirSync(join(out, 'fixed')), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a fade-out to zero is not an abrupt ending; a sustained tone cut short is', () => {
  assert.ok(!check([tone(220, 1, 0.5, { fadeMs: 50 })]).codes.includes('edge_end'));
  const cut = tone(220, 1, 0.5);
  cut.forEach((v, i) => { if (i < 240) cut[i] = q24(v * i / 240); });
  const r = check([cut]);
  assert.ok(r.codes.includes('edge_end'), r.codes.join(','));
  assert.match(r.issues.find((i) => i.code === 'edge_end').text, /Still sounding when the file stops/);
});
