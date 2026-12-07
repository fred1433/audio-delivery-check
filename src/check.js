// Node side: reads a delivery folder, measures every file with the JS core, reconciles names
// with the manifest, applies the safe corrections with ffmpeg, re-measures, writes the report.
import { readFileSync, readdirSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { join, extname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { parseWav, writeWav24 } from './wav.js';
import { measure, truePeak, toDb } from './measure.js';
import { evaluate, stateOf, vendorLine, median, loudnessFor, categoryRule } from './rules.js';
import { stem, normaliseName } from './profile.js';
import { decodeWithFfmpeg, probe } from './ffmpeg.js';

export const VERSION = '0.4.0';
const AUDIO_EXT = new Set(['.wav', '.ogg', '.oga', '.flac', '.mp3', '.aif', '.aiff', '.m4a', '.opus']);

function readAudio(path) {
  const ext = extname(path).toLowerCase();
  if (ext === '.wav') return parseWav(readFileSync(path));
  const decoded = decodeWithFfmpeg(path);
  const p = probe(path);
  const container = { '.ogg': 'ogg', '.oga': 'ogg', '.opus': 'ogg' }[ext] || ext.slice(1);
  return { ...decoded, container, bitDepth: p.bits || null, sampleFormat: 'decoded', codec: p.codec };
}

function ffmpegTo(path, filters, out) {
  const args = ['-v', 'error', '-y', '-i', path];
  if (filters.length) args.push('-af', filters.join(','));
  args.push('-c:a', 'pcm_f64le', out);
  execFileSync('ffmpeg', args);
  return parseWav(readFileSync(out));
}

/** Apply the fix issues to one file. Returns the corrected audio and what was done. */
export function applyFixes(path, audio, m, issues, P) {
  const codes = new Set(issues.filter((i) => i.action === 'fix').map((i) => i.code));
  const dir = mkdtempSync(join(tmpdir(), 'adc-fix-'));
  const done = [];
  try {
    const filters = [];
    let trimFrames = 0;
    let lossless = audio.sampleFormat === 'pcm' && audio.bitDepth <= 24;
    if (codes.has('dual_mono')) { filters.push('pan=mono|c0=c0'); done.push('folded identical channels to mono'); }
    if (codes.has('head_silence')) {
      const fade = Math.round(((P.head_silence?.fade_in_ms ?? 3) / 1000) * audio.sampleRate);
      trimFrames = Math.max(0, m.head_silence_frames - fade);
      filters.push(`atrim=start_sample=${trimFrames}`, 'asetpts=PTS-STARTPTS', `afade=t=in:ss=0:ns=${fade}:curve=tri`);
      done.push(`removed ${(trimFrames / audio.sampleRate * 1000).toFixed(1)} ms of head silence, ${P.head_silence?.fade_in_ms ?? 3} ms fade-in`);
      lossless = false;
    }
    if (codes.has('sample_rate_high')) {
      filters.push(`aresample=${P.format.sample_rate}:filter_size=64:cutoff=0.97`);
      done.push(`resampled to ${P.format.sample_rate} Hz`);
      lossless = false;
    }
    let out = ffmpegTo(path, filters, join(dir, 'pass1.wav'));
    let gainDb = 0;
    if (codes.has('true_peak')) {
      const target = P.fix?.true_peak_target_dbtp ?? -1.2;
      gainDb = Math.round((target - toDb(truePeak(out.channelData).peak)) * 100) / 100;
      out = ffmpegTo(join(dir, 'pass1.wav'), [`volume=${gainDb}dB:precision=double`], join(dir, 'pass2.wav'));
      done.push(`linear gain ${gainDb.toFixed(2)} dB`);
      lossless = false;
    }
    if (codes.has('container')) done.push('decoded to WAV');
    const dither = !lossless;
    const bytes = writeWav24(out.channelData, out.sampleRate, { dither, seed: 7 });
    done.push(dither ? 'written as 24-bit WAV with TPDF dither' : 'written as 24-bit WAV, no dither needed');
    return { bytes, done, trimFrames, gainDb, dither };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Compare corrected samples with the original outside the trimmed head: only the stated gain may differ. */
export function integrity(before, after, { trimFrames = 0, gainDb = 0, fadeFrames = 0, resampled = false }) {
  if (resampled) return { checked: false, note: 'resampled: sample-by-sample comparison not applicable' };
  const g = Math.pow(10, gainDb / 20);
  const a = after.channelData[0], b = before.channelData[0];
  const expected = before.frames - trimFrames;
  let maxLsb = 0, compared = 0;
  for (let i = fadeFrames; i < Math.min(a.length, expected); i++) {
    const d = Math.abs(a[i] - g * b[i + trimFrames]) * 8388608;
    if (d > maxLsb) maxLsb = d;
    compared++;
  }
  return { checked: true, frames_expected: expected, frames_written: after.frames, frames_compared: compared, max_difference_lsb24: Math.round(maxLsb * 100) / 100 };
}

const strip = (m) => { const { waveform, ...rest } = m; return rest; };

export function checkDelivery(folder, { profile: P, manifest = null, outDir, fix = true, provenance = null, now = new Date().toISOString() }) {
  const names = readdirSync(folder).filter((n) => !n.startsWith('.') && AUDIO_EXT.has(extname(n).toLowerCase())
    && statSync(join(folder, n)).isFile()).sort();
  const expected = manifest || [];
  const byStem = new Map(expected.map((e) => [stem(e.file), e]));
  const byNorm = new Map(expected.map((e) => [normaliseName(e.file), e]));
  const exactStems = new Set(names.map((n) => stem(n)).filter((s) => byStem.has(s)));

  const files = names.map((name) => {
    const path = join(folder, name);
    const entry = { file: name, category: null, loop: false, expected_as: null, nameIssue: null };
    if (manifest) {
      const exact = byStem.get(stem(name));
      const close = byNorm.get(normaliseName(name));
      if (exact) Object.assign(entry, { category: exact.category, loop: exact.loop, expected_as: exact.file });
      else if (close && !exactStems.has(stem(close.file))) {
        Object.assign(entry, { category: close.category, loop: close.loop, expected_as: close.file });
        entry.nameIssue = { code: 'name', action: 'return', text: `Name not in the manifest; it matches ${close.file} apart from case and spacing. Rename it.` };
      } else {
        entry.nameIssue = { code: 'unexpected', action: 'return', text: 'Not in the manifest: nobody expects this file.' };
      }
    }
    let audio = null, m = null, error = null;
    try {
      audio = readAudio(path);
      m = measure(audio, P, { loop: entry.loop });
    } catch (e) {
      error = e.message;
    }
    return { name, path, entry, audio, m, error };
  });

  // category medians on the delivered files
  const medians = {};
  for (const cat of Object.keys(P.categories || {})) {
    const rule = categoryRule(P, cat);
    const v = files.filter((f) => f.m && f.entry.category === cat).map((f) => loudnessFor(f.m, rule));
    medians[cat] = median(v);
  }

  if (fix) mkdirSync(join(outDir, 'fixed'), { recursive: true });
  const report = [];
  for (const f of files) {
    const { entry } = f;
    const row = {
      file: f.name, category: entry.category, loop: entry.loop, expected_as: entry.expected_as,
      state: null, listen: false, issues: [], vendor_line: '', fixes_applied: [], before: null, after: null, output: null,
    };
    if (f.error) {
      row.issues.push({ code: 'unreadable', action: 'return', text: `Could not be read: ${f.error}` });
    } else {
      row.issues = evaluate(f.m, entry, P, { median: entry.category ? medians[entry.category] : null });
      row.before = f.m;
    }
    if (entry.nameIssue) row.issues.unshift(entry.nameIssue);
    row.state = stateOf(row.issues);
    row.listen = row.issues.some((i) => i.action === 'listen');

    if (row.state === 'Fixed' && fix) {
      const r = applyFixes(f.path, f.audio, f.m, row.issues, P);
      const outName = `${stem(entry.expected_as || f.name)}.wav`;
      const after = parseWav(r.bytes);
      const m2 = measure(after, P, { loop: entry.loop });
      const issues2 = evaluate(m2, entry, P, { median: medians[entry.category] });
      const leftover = issues2.filter((i) => i.action !== 'listen');
      row.fixes_applied = r.done;
      if (leftover.length) {
        // the correction did not bring the file into the profile: nothing is written, and the note
        // names the original cause and what the correction would have left
        const fixes = row.issues.filter((i) => i.action === 'fix');
        const did = r.done.filter((d) => !/^(written as|decoded to WAV)/.test(d));
        row.issues = row.issues.filter((i) => i.action !== 'fix');
        row.issues.push({
          code: 'fix_failed', action: 'return',
          text: `Not corrected: ${fixes.map((i) => i.cause || i.code).join('; ')}. After ${did.join(', ') || 'the correction'}, it would still be out of profile: ${leftover.map((i) => i.text).join(' ')}`,
        });
        row.correction_attempt = { fixes_applied: r.done, after: strip(m2), after_issues: issues2 };
        row.fixes_applied = [];
        row.state = 'Returned';
      } else {
        const outPath = join(outDir, 'fixed', outName);
        writeFileSync(outPath, r.bytes);
        const fadeFrames = Math.round(((P.head_silence?.fade_in_ms ?? 3) / 1000) * f.audio.sampleRate);
        row.integrity = integrity(f.audio, after, {
          trimFrames: r.trimFrames, gainDb: r.gainDb, fadeFrames: r.trimFrames ? fadeFrames : 0,
          resampled: row.issues.some((i) => i.code === 'sample_rate_high'),
        });
        row.integrity.head_trimmed = r.trimFrames > 0;
        row.after = m2;
        row.after_issues = issues2;
        row.output = `fixed/${outName}`;
      }
    }
    // with --no-fix nothing was corrected: say so rather than "Fixed"
    if (row.state === 'Fixed' && !fix) row.state = 'Fixable';
    row.vendor_line = vendorLine(f.name, row.issues);
    if (provenance) row.provenance = provenance[f.name] || null;
    report.push(row);
  }

  // register order: the manifest's order, files nobody expected at the end
  const position = new Map(expected.map((e, i) => [e.file, i + 1]));
  for (const r of report) r.order = position.get(r.expected_as) ?? null;
  report.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.file.localeCompare(b.file));
  const receivedExpected = new Set(report.map((r) => r.expected_as).filter(Boolean));
  const missing = expected.filter((e) => !receivedExpected.has(e.file))
    .map((e) => ({ file: e.file, category: e.category, loop: e.loop, order: position.get(e.file) }));
  const count = (s) => report.filter((r) => r.state === s).length;
  const result = {
    tool: { name: 'audio-delivery-check', version: VERSION },
    generated_at: now,
    profile: P,
    notes: [
      'Max momentary (400 ms) and max short-term (3 s): windows end every 100 ms; the file is followed by silence as long as the window, so a sound shorter than the window is still measured.',
      'Integrated loudness: gated per BS.1770-4, only on files of at least the profile minimum duration; shorter files show "too short to integrate".',
      'True peak: 4x oversampling; sample peak shown separately.',
      'Mono files are measured as one channel (no dual-mono +3 dB).',
      'DC offset is the mean of the whole file, judged only on files of at least the profile minimum duration; on a short hit the mean is mostly the sound\'s own shape. A short sound that stops on an offset is caught by the end check instead.',
      'Checked means measured against a delivery profile. It is not a judgement of the sound: that stays with the ear.',
    ],
    summary: {
      expected: expected.length, received: report.length, passed: count('Passed'), fixed: count('Fixed'), fixable: count('Fixable'), returned: count('Returned'),
      listen: report.filter((r) => r.listen).length, missing: missing.length,
      unexpected: report.filter((r) => r.issues.some((i) => i.code === 'unexpected')).length,
    },
    category_medians: medians,
    files: report,
    missing,
  };
  return result;
}

export function toCsv(result) {
  const cols = ['file', 'category', 'loop', 'state', 'listen', 'true_peak_dbtp', 'sample_peak_dbfs', 'max_momentary_lufs',
    'max_short_term_lufs', 'integrated_lufs', 'head_silence_ms', 'sample_rate', 'bit_depth', 'channels', 'output', 'fixes_applied', 'vendor_line'];
  const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [cols.join(',')];
  for (const r of result.files) {
    const m = r.after || r.before || {};
    lines.push([r.file, r.category, r.loop ? 'yes' : 'no', r.state, r.listen ? 'yes' : 'no', m.true_peak_dbtp, m.sample_peak_dbfs,
      m.max_momentary_lufs, m.max_short_term_lufs, m.integrated_lufs ?? m.integrated_note, m.head_silence_ms, m.sample_rate,
      m.bit_depth, m.channels, r.output, r.fixes_applied.join('; '), r.vendor_line].map(esc).join(','));
  }
  for (const x of result.missing) lines.push([x.file, x.category, x.loop ? 'yes' : 'no', 'Missing', 'no', '', '', '', '', '', '', '', '', '', '', '', `${x.file}: expected, not received.`].map(esc).join(','));
  return lines.join('\n') + '\n';
}

export { strip, basename };
