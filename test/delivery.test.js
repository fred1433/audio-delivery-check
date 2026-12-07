// The demonstration delivery: states, corrections and what must stay untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, mkdtempSync, rmSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { parseWav } from '../src/wav.js';
import { measure } from '../src/measure.js';
import { parseProfileYaml } from '../src/profile.js';
import { cleanLoop48k } from '../demo/source-loop.mjs';

const run = (args) => spawnSync('node', ['bin/audio-delivery-check.js', ...args], { encoding: 'utf8' });
const report = () => JSON.parse(readFileSync('demo/checked/report.json', 'utf8'));

test('the demo command runs and writes both reports', () => {
  const r = run(['demo/delivery', '--profile', 'profile.yaml', '--manifest', 'demo/manifest.csv', '--provenance', 'demo/provenance.json', '--out', 'demo/checked']);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync('demo/checked/report.json') && existsSync('demo/checked/report.csv'));
});

test('expected states', () => {
  const byFile = Object.fromEntries(report().files.map((f) => [f.file, f]));
  const states = Object.fromEntries(Object.entries(byFile).map(([k, v]) => [k, v.state]));
  assert.deepEqual(states, {
    'Door Knock.wav': 'Returned', 'bell_heavy.wav': 'Passed', 'coins_pouch.ogg': 'Returned', 'footstep_carpet_01.wav': 'Fixed',
    'footstep_stone_01.wav': 'Returned', 'hearth_loop.wav': 'Returned', 'impact_wood_light.wav': 'Passed',
    'impact_wood_light_take2.wav': 'Returned', 'metal_clang.wav': 'Fixed', 'pickaxe_stone.wav': 'Passed', 'plank_drop.wav': 'Passed',
    'shield_hit.wav': 'Fixed', 'ui_confirm.wav': 'Passed', 'ui_notify.wav': 'Returned', 'ui_toggle.wav': 'Passed',
  });
  // the source footstep, as published, stops on a constant offset: found, not injected
  assert.match(byFile['footstep_stone_01.wav'].vendor_line, /Ends on a DC step/);
  assert.equal(byFile['footstep_stone_01.wav'].provenance.injected_defect, null);
  // no file shown as Passed or Fixed stops on a step
  for (const f of report().files.filter((x) => x.state !== 'Returned' && !x.loop)) {
    assert.ok((f.after || f.before).end_level_dbfs <= -50, `${f.file} ends at ${(f.after || f.before).end_level_dbfs} dBFS`);
  }
  assert.deepEqual(report().missing.map((m) => m.file), ['door_close.wav']);
});

test('every fixed file is re-measured within the profile, and only the stated gain changed the samples', () => {
  for (const f of report().files.filter((x) => x.state === 'Fixed')) {
    assert.ok(f.after, f.file);
    assert.equal(f.after_issues.filter((i) => i.action !== 'listen').length, 0, f.file);
    assert.ok(f.after.true_peak_dbtp <= -1, f.file);
    assert.equal(f.after.sample_rate, 48000);
    assert.equal(f.after.bit_depth, 24);
    assert.ok(f.integrity.checked, f.file);
    assert.equal(f.integrity.frames_written, f.integrity.frames_expected, f.file);
    assert.ok(f.integrity.max_difference_lsb24 <= 2, `${f.file}: ${f.integrity.max_difference_lsb24} LSB`);
  }
});

test('returned files are never written; the loop keeps its length', () => {
  const out = mkdtempSync(join(tmpdir(), 'adc-out-'));
  try {
    const r = run(['demo/delivery', '--profile', 'profile.yaml', '--manifest', 'demo/manifest.csv', '--out', out]);
    assert.equal(r.status, 0, r.stderr);
    const rep = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'));
    const written = readdirSync(join(out, 'fixed')).sort();
    for (const f of rep.files.filter((x) => x.state !== 'Fixed')) assert.equal(f.output, null, f.file);
    assert.deepEqual(written, rep.files.filter((x) => x.state === 'Fixed').map((x) => x.output.split('/').pop()).sort());
    const loop = rep.files.find((f) => f.loop);
    assert.equal(loop.state, 'Returned');
    assert.equal(parseWav(readFileSync('demo/delivery/hearth_loop.wav')).frames, loop.before.frames);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('the quiet tails are kept and marked Listen, never cut', () => {
  for (const f of report().files.filter((x) => x.issues.some((i) => i.code === 'tail'))) {
    assert.ok(f.listen);
    assert.equal(f.output, null);
  }
});

test('the source loop is clean at the seam; the delivered one is not', () => {
  const P = parseProfileYaml(readFileSync('profile.yaml', 'utf8'));
  const clean = cleanLoop48k();
  const ref = measure({ ...clean, channels: clean.channelData.length, bitDepth: 32, sampleFormat: 'float', container: 'wav' }, P, { loop: true }).seam;
  assert.ok(ref.jump_ratio < 6 && ref.slope_ratio < 6 && ref.rms_delta_db < 3, JSON.stringify(ref));
  const loop = report().files.find((f) => f.loop);
  assert.ok(loop.issues.some((i) => i.code === 'seam'));
});

test('command line: missing folder, missing profile, unknown option, missing value', () => {
  let r = run([]);
  assert.equal(r.status, 2); assert.match(r.stderr, /Missing the delivery folder/);
  r = run(['demo/delivery']);
  assert.equal(r.status, 2); assert.match(r.stderr, /Missing --profile/);
  r = run(['demo/delivery', '--profile']);
  assert.equal(r.status, 2); assert.match(r.stderr, /Missing value after --profile/);
  r = run(['demo/delivery', '--profile', 'profile.yaml', '--bogus']);
  assert.equal(r.status, 2); assert.match(r.stderr, /Unknown option/);
  r = run(['no/such/folder', '--profile', 'profile.yaml']);
  assert.equal(r.status, 2); assert.match(r.stderr, /Not a folder/);
});

test('command line: a folder that cannot be written gives one line and exit code 4', { skip: process.getuid?.() === 0 }, () => {
  const parent = mkdtempSync(join(tmpdir(), 'adc-ro-'));
  try {
    mkdirSync(join(parent, 'locked'));
    chmodSync(join(parent, 'locked'), 0o500);
    const r = run(['demo/delivery', '--profile', 'profile.yaml', '--out', join(parent, 'locked', 'out')]);
    assert.equal(r.status, 4, r.stderr);
    assert.match(r.stderr, /^Could not write the results to .*permission denied/);
    assert.equal(r.stderr.trim().split('\n').length, 1);
  } finally {
    chmodSync(join(parent, 'locked'), 0o700);
    rmSync(parent, { recursive: true, force: true });
  }
});
