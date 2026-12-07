#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseProfileYaml, parseManifestCsv } from '../src/profile.js';
import { checkDelivery, toCsv, VERSION } from '../src/check.js';
import { ffmpegAvailable } from '../src/ffmpeg.js';

const USAGE = `audio-delivery-check ${VERSION}

Usage:
  audio-delivery-check <folder> --profile profile.yaml [--manifest manifest.csv] [--out DIR] [--no-fix] [--provenance FILE.json]

Measures every audio file in <folder> against the profile, compares names with the manifest,
applies the safe corrections (format, head silence, gain for true peak, identical-channel fold)
into DIR/fixed/, re-measures them, and writes DIR/report.json and DIR/report.csv.
DIR defaults to ./checked.`;

function fail(msg, code = 2) {
  process.stderr.write(`${msg}\n\n${USAGE}\n`);
  process.exit(code);
}

const args = process.argv.slice(2);
if (args.includes('-h') || args.includes('--help')) { process.stdout.write(USAGE + '\n'); process.exit(0); }
if (args.includes('--version')) { process.stdout.write(VERSION + '\n'); process.exit(0); }

const opts = { out: 'checked', fix: true };
const positional = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  const value = () => {
    const v = args[++i];
    if (v === undefined || v.startsWith('--')) fail(`Missing value after ${a}.`);
    return v;
  };
  if (a === '--profile') opts.profile = value();
  else if (a === '--manifest') opts.manifest = value();
  else if (a === '--out') opts.out = value();
  else if (a === '--provenance') opts.provenance = value();
  else if (a === '--no-fix') opts.fix = false;
  else if (a.startsWith('--')) fail(`Unknown option ${a}.`);
  else positional.push(a);
}
if (positional.length !== 1) fail(positional.length ? 'Give one folder only.' : 'Missing the delivery folder.');
const folder = positional[0];
if (!existsSync(folder) || !statSync(folder).isDirectory()) fail(`Not a folder: ${folder}`);
if (!opts.profile) fail('Missing --profile.');
if (!existsSync(opts.profile)) fail(`Profile not found: ${opts.profile}`);
if (opts.manifest && !existsSync(opts.manifest)) fail(`Manifest not found: ${opts.manifest}`);
if (!ffmpegAvailable()) fail('ffmpeg was not found on PATH; it is needed to decode non-WAV files and to apply corrections.', 3);

let profile, manifest = null, provenance = null;
try {
  profile = parseProfileYaml(readFileSync(opts.profile, 'utf8'));
  if (opts.manifest) manifest = parseManifestCsv(readFileSync(opts.manifest, 'utf8'));
  if (opts.provenance) provenance = JSON.parse(readFileSync(opts.provenance, 'utf8'));
} catch (e) {
  fail(e.message);
}
if (!profile.format || !profile.categories) fail('The profile needs a "format" and a "categories" section.');

const out = resolve(opts.out);
let result;
try {
  mkdirSync(out, { recursive: true });
  result = checkDelivery(folder, { profile, manifest, outDir: out, fix: opts.fix, provenance });
  writeFileSync(join(out, 'report.json'), JSON.stringify(result, null, 1) + '\n');
  writeFileSync(join(out, 'report.csv'), toCsv(result));
} catch (e) {
  // a folder that cannot be written, a full disk: one line and exit code 4, not a stack trace
  const p = e && typeof e.path === 'string' ? resolve(e.path) : '';
  if (e && e.syscall && p && (p.startsWith(out) || out.startsWith(p))) {
    process.stderr.write(`Could not write the results to ${e.path || out}: ${e.code}${e.code === 'EACCES' || e.code === 'EPERM' ? ' (permission denied)' : ''}. Choose another folder with --out.\n`);
    process.exit(4);
  }
  throw e;
}

const s = result.summary;
process.stdout.write(`${s.received} received, ${s.passed} passed, ${opts.fix ? `${s.fixed} fixed` : `${s.fixable} fixable (--no-fix: nothing written)`}, ${s.returned} returned`
  + (manifest ? `, ${s.missing} missing of ${s.expected} expected, ${s.unexpected} unexpected` : ', no manifest given')
  + (s.listen ? `; ${s.listen} marked to listen` : '') + `\nReport: ${join(out, 'report.json')}\n`);
for (const r of result.files) if (r.vendor_line) process.stdout.write(`  returned  ${r.vendor_line}\n`);
for (const m of result.missing) process.stdout.write(`  missing   ${m.file}\n`);
