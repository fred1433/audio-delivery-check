// The demonstration delivery: states, corrections and what must stay untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { parseWav } from '../src/wav.js';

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
    'Door Knock.wav': 'Returned', 'bell_heavy.wav': 'Passed', 'coins_pouch.ogg': 'Returned', 'footstep_stone_01.wav': 'Fixed',
    'hearth_loop.wav': 'Returned', 'impact_wood_heavy.wav': 'Passed', 'impact_wood_heavy_take2.wav': 'Returned',
    'metal_clang.wav': 'Fixed', 'pickaxe_stone.wav': 'Passed', 'plank_drop.wav': 'Passed', 'shield_hit.wav': 'Fixed',
    'ui_confirm.wav': 'Passed', 'ui_notify.wav': 'Returned', 'ui_toggle.wav': 'Passed',
  });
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
  const r = report();
  const written = readdirSync('demo/checked/fixed');
  for (const f of r.files.filter((x) => x.state !== 'Fixed')) assert.equal(f.output, null, f.file);
  assert.equal(written.length, r.files.filter((x) => x.state === 'Fixed').length);
  const loop = r.files.find((f) => f.loop);
  assert.equal(loop.state, 'Returned');
  assert.equal(parseWav(readFileSync('demo/delivery/hearth_loop.wav')).frames, loop.before.frames);
});

test('the quiet tails are kept and marked Listen, never cut', () => {
  for (const f of report().files.filter((x) => x.issues.some((i) => i.code === 'tail'))) {
    assert.ok(f.listen);
    assert.equal(f.output, null);
  }
});

test('the source loop is clean at the seam; the delivered one is not', () => {
  const ref = JSON.parse(execFileSync('node', ['-e', `
    import('./src/measure.js').then(async ({ measure }) => {
      const { parseWav } = await import('./src/wav.js');
      const { parseProfileYaml } = await import('./src/profile.js');
      const fs = await import('node:fs');
      const P = parseProfileYaml(fs.readFileSync('profile.yaml', 'utf8'));
      const m = measure(parseWav(fs.readFileSync('demo/reference/hearth_loop_source_48k.wav')), P, { loop: true });
      console.log(JSON.stringify(m.seam));
    });`], { encoding: 'utf8' }));
  assert.ok(ref.jump_ratio < 6 && ref.slope_ratio < 6 && ref.rms_delta_db < 3, JSON.stringify(ref));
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
