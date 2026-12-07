// Checks a measured file against the profile. Pure functions; run in Node and in the browser.
// Each issue says what was measured and whether it is fixed, returned or left to the ear.
//   fix    : changed by the command without touching the sound's intent (format, head, gain, dual mono)
//   return : sent back to the vendor with the measurement
//   listen : no measurement decides; kept as delivered and marked for a listen

// measurements of digital silence are null (-inf dB); a null never exceeds a limit
const gt = (v, lim) => Number.isFinite(v) && v > lim;
const f1 = (x) => (x > 0 ? '+' : '') + x.toFixed(1);
const fmtHz = (hz) => (hz % 1000 === 0 ? `${hz / 1000} kHz` : `${(hz / 1000).toFixed(1)} kHz`);

export function categoryRule(profile, category) {
  return (profile.categories || {})[category] || null;
}

/** The loudness value a category is compared on (max momentary for short sounds, integrated for long ones). */
export function loudnessFor(m, rule) {
  if (!rule) return null;
  const v = rule.loudness === 'integrated' ? (m.integrated_lufs ?? m.max_short_term_lufs) : m.max_momentary_lufs;
  // Two identical channels read 3.01 LU louder than the same sound in mono; a category that is
  // delivered in mono is compared on the mono value the fold will produce.
  if (Number.isFinite(v) && rule.channels === 1 && m.channels === 2 && m.stereo?.identical) return v - 10 * Math.log10(2);
  return v;
}

export function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * @param {object} m measurement from measure()
 * @param {{file:string, category:string|null, loop:boolean}} entry
 * @param {object} P profile
 * @param {{median?:number|null}} ctx category median of the loudness value, if known
 */
export function evaluate(m, entry, P, ctx = {}) {
  const issues = [];
  // cause: what was measured; the rest of the text says what is done about it
  const add = (code, action, text, extra = {}) => issues.push({ code, action, text, ...extra });
  const rule = categoryRule(P, entry.category);
  const fmt = P.format || {};

  // nothing to measure: say so, and nothing else
  if (!m.frames) return [{ code: 'empty', action: 'return', text: 'The file holds no samples. Send it again.' }];
  if (m.signal === false) {
    return [{ code: 'no_signal', action: 'return', text: `No sound above ${P.head_silence?.threshold_dbfs ?? -60} dBFS anywhere in the file (${Math.round(m.duration_s * 1000)} ms). Send it again.` }];
  }

  if (m.container !== (fmt.container || 'wav')) {
    const was = m.container === 'ogg' ? 'Ogg Vorbis' : m.container;
    add('container', 'fix', `Delivered as ${was}; converted to WAV.`, { cause: `delivered as ${was}` });
  }
  if (m.sample_rate < fmt.sample_rate) {
    add('sample_rate_low', 'return', `${fmtHz(m.sample_rate)} file: resampling up to ${fmtHz(fmt.sample_rate)} adds nothing. Send the ${fmtHz(fmt.sample_rate)} master.`);
  } else if (m.sample_rate > fmt.sample_rate) {
    add('sample_rate_high', 'fix', `${fmtHz(m.sample_rate)} file; resampled to ${fmtHz(fmt.sample_rate)}.`, { cause: `${fmtHz(m.sample_rate)} file` });
  }
  const lossy = m.container !== 'wav';
  if (!lossy && (m.bit_depth !== fmt.bit_depth || m.sample_format !== 'pcm')) {
    const label = m.sample_format === 'float' ? `${m.bit_depth}-bit float` : `${m.bit_depth}-bit`;
    const dither = m.sample_format === 'float' || m.bit_depth > fmt.bit_depth;
    add('bit_depth', 'fix', `${label} file; written as ${fmt.bit_depth}-bit${dither ? ' with TPDF dither' : ' (no loss)'}.`, { cause: `${label} file` });
  }

  // channels
  if (rule && m.channels !== rule.channels) {
    if (rule.channels === 1 && m.channels === 2 && m.stereo?.identical) {
      add('dual_mono', 'fix', 'Stereo with two identical channels; folded to mono without loss.', { cause: 'stereo with two identical channels' });
    } else if (rule.channels === 1) {
      add('stereo_sfx', 'return', `Stereo with different channels (L/R correlation ${m.stereo?.correlation ?? 'n/a'}); a downmix could cancel phase. Send a mono master.`);
    } else {
      add('channels', 'return', `${m.channels === 1 ? 'Mono' : m.channels + ' channels'} where the profile expects ${rule.channels === 2 ? 'stereo' : rule.channels + ' channels'}.`);
    }
  } else if (rule && rule.channels === 2 && m.channels === 2 && m.stereo?.identical) {
    add('identical_stereo', 'listen', 'Two identical channels in a stereo category: possibly a mono master. Kept as delivered.');
  }

  // damage that a gain change cannot undo
  if (m.clipping_runs > 0) {
    const runs = `${m.clipping_runs} run${m.clipping_runs > 1 ? 's' : ''} of ${P.clipping?.min_run ?? 3}+ samples`;
    add('clipping', 'return', `Possible clipping: ${runs} flat at the file's own peak (${f1(m.sample_peak_dbfs)} dBFS). Check the waveform; a gain change would not undo it.`);
  }
  const D = P.dc_offset || {};
  if (m.duration_s >= (D.min_seconds ?? 1) && gt(m.dc_offset_dbfs, D.max_dbfs ?? -50)) {
    add('dc_offset', 'return', `DC offset at ${f1(m.dc_offset_dbfs)} dBFS over the whole file (limit ${D.max_dbfs ?? -50} dBFS).`);
  }

  // peaks; a gain that would push the file out of its category's loudness is not applied
  const tpMax = P.true_peak_max_dbtp ?? -1;
  const lv = loudnessFor(m, rule);
  const tol = rule?.tolerance_lu ?? 2;
  const med = Number.isFinite(ctx.median) ? ctx.median : null;
  let loudnessDone = false;
  if (gt(m.true_peak_dbtp, tpMax) && m.clipping_runs === 0) {
    const target = P.fix?.true_peak_target_dbtp ?? -1.2;
    const gain = target - m.true_peak_dbtp;
    const cause = `true peak ${f1(m.true_peak_dbtp)} dBTP (sample peak ${f1(m.sample_peak_dbfs)} dBFS)`;
    const devAfter = med !== null && Number.isFinite(lv) ? lv + gain - med : null;
    const devBefore = med !== null && Number.isFinite(lv) ? lv - med : null;
    if (devAfter !== null && Math.abs(devAfter) > tol && Math.abs(devBefore) <= tol) {
      loudnessDone = true;
      add('true_peak_loudness', 'return', `True peak ${f1(m.true_peak_dbtp)} dBTP (sample peak ${f1(m.sample_peak_dbfs)} dBFS). The ${gain.toFixed(1)} dB gain that would bring it under ${tpMax} dBTP leaves it ${f1(devAfter)} LU from the ${entry.category} median (tolerance ${tol} LU), so it is not applied. Send a master that peaks under ${tpMax} dBTP at the lot's loudness.`, { deviation_lu: Math.round(devAfter * 100) / 100 });
    } else {
      add('true_peak', 'fix', `True peak ${f1(m.true_peak_dbtp)} dBTP (sample peak ${f1(m.sample_peak_dbfs)} dBFS); linear gain ${gain.toFixed(1)} dB, no limiter.`, { gain_db: Math.round(gain * 100) / 100, cause });
    }
  }

  // head, tail, edges
  const headMax = P.head_silence?.max_ms ?? 5;
  if (gt(m.head_silence_ms, headMax)) {
    if (entry.loop) add('head_silence_loop', 'return', `${m.head_silence_ms.toFixed(1)} ms of silence at the start of a loop; trimming would change the loop length.`);
    else add('head_silence', 'fix', `${m.head_silence_ms.toFixed(1)} ms of silence before the sound; trimmed, ${P.head_silence?.fade_in_ms ?? 3} ms fade-in.`, { cause: `${m.head_silence_ms.toFixed(1)} ms of silence before the sound` });
  }
  const tailListen = P.tail?.listen_after_ms ?? 100;
  if (!entry.loop && gt(m.tail_silence_ms, tailListen)) {
    add('tail', 'listen', `The last ${Math.round(m.tail_silence_ms)} ms stay under ${P.tail?.threshold_dbfs ?? -70} dBFS. Kept as delivered: it may be the end of a decay, not padding.`);
  }
  const E = P.edges || {};
  const edgeMax = E.max_dbfs ?? -30;
  if (!entry.loop) {
    if (gt(m.first_sample_dbfs, edgeMax) && !gt(m.head_silence_ms, headMax)) add('edge_start', 'return', `First sample at ${f1(m.first_sample_dbfs)} dBFS with no fade-in: possible click at the start.`);
    const endMax = E.end_level_max_dbfs ?? -50;
    const w = m.end_window_ms ?? E.end_window_ms ?? 5;
    // a DC step: the last milliseconds sit flat on one side of zero (their mean as large as their level)
    const dcStep = gt(m.end_dc_dbfs, endMax) && Number.isFinite(m.end_level_dbfs) && m.end_dc_dbfs >= m.end_level_dbfs - 1;
    // still sounding: loud over the last milliseconds and no quieter over the very last one (no fade-out)
    const sounding = gt(m.end_level_dbfs, endMax) && Number.isFinite(m.end_level_last_ms_dbfs) && m.end_level_last_ms_dbfs > m.end_level_dbfs - 6;
    if (dcStep) {
      add('edge_end', 'return', `Ends on a DC step: the last ${w} ms sit at ${f1(m.end_dc_dbfs)} dBFS, all on one side of zero, and the file stops there with no fade-out. Likely click when it stops.`);
    } else if (sounding || gt(m.last_sample_dbfs, edgeMax)) {
      const last = Number.isFinite(m.last_sample_dbfs) ? `, last sample at ${f1(m.last_sample_dbfs)} dBFS` : '';
      add('edge_end', 'return', `Still sounding when the file stops: the last ${w} ms at ${f1(m.end_level_dbfs)} dBFS RMS${last}, no fade-out. Possible abrupt ending.`);
    }
  }

  // loop seam
  if (entry.loop && m.seam) {
    const S = P.loop_seam || {};
    const bad = [];
    if (m.seam.jump_ratio > (S.max_jump_ratio ?? 6)) bad.push(`step ${m.seam.jump_ratio}x the neighbouring steps`);
    if (m.seam.slope_ratio > (S.max_slope_ratio ?? 6)) bad.push(`slope break ${m.seam.slope_ratio}x`);
    if (m.seam.rms_delta_db > (S.max_rms_delta_db ?? 3)) bad.push(`level ${m.seam.rms_delta_db} dB apart across the seam`);
    if (bad.length) add('seam', 'return', `Loop seam: ${bad.join(', ')}. Likely click at the loop point.`);
    add('seam_listen', 'listen', 'Listen at the seam: a clean number does not prove a musical join.');
  }

  // loudness consistency inside the category
  if (rule && med !== null && !loudnessDone && Number.isFinite(lv)) {
    const dev = lv - med;
    if (Math.abs(dev) > tol) {
      const what = (rule.loudness === 'integrated' ? 'Integrated' : 'Max momentary') + (m.stereo?.identical && rule.channels === 1 ? ' (as mono)' : '');
      add('loudness', 'return', `${what} ${f1(lv)} LUFS, ${f1(dev)} LU from the ${entry.category} median (tolerance ${tol} LU).`, { deviation_lu: Math.round(dev * 100) / 100 });
    }
  }

  // a verdict needs its measurements
  if (!Number.isFinite(m.true_peak_dbtp) || (rule && !Number.isFinite(lv))) {
    add('unmeasured', 'return', 'True peak or loudness could not be measured on this file.');
  }
  return issues;
}

export function stateOf(issues) {
  if (issues.some((i) => i.action === 'return')) return 'Returned';
  if (issues.some((i) => i.action === 'fix')) return 'Fixed';
  return 'Passed';
}

/** One line to paste to the vendor. On a returned file, what the command would have fixed is named too. */
export function vendorLine(file, issues) {
  const r = issues.filter((i) => i.action === 'return');
  if (!r.length) return '';
  const also = issues.filter((i) => i.action === 'fix' && i.cause).map((i) => i.cause);
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  return `${file}: ${r.map((i) => i.text).join(' ')}${also.length ? ` Also: ${cap(also.join('; '))}.` : ''}`;
}
