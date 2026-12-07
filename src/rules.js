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
  const add = (code, action, text, extra = {}) => issues.push({ code, action, text, ...extra });
  const rule = categoryRule(P, entry.category);
  const fmt = P.format || {};

  if (m.container !== (fmt.container || 'wav')) {
    add('container', 'fix', `Delivered as ${m.container === 'ogg' ? 'Ogg Vorbis' : m.container}; converted to WAV.`);
  }
  if (m.sample_rate < fmt.sample_rate) {
    add('sample_rate_low', 'return', `${fmtHz(m.sample_rate)} file: resampling up to ${fmtHz(fmt.sample_rate)} adds nothing. Send the ${fmtHz(fmt.sample_rate)} master.`);
  } else if (m.sample_rate > fmt.sample_rate) {
    add('sample_rate_high', 'fix', `${fmtHz(m.sample_rate)} file; resampled to ${fmtHz(fmt.sample_rate)}.`);
  }
  const lossy = m.container !== 'wav';
  if (!lossy && (m.bit_depth !== fmt.bit_depth || m.sample_format !== 'pcm')) {
    const label = m.sample_format === 'float' ? `${m.bit_depth}-bit float` : `${m.bit_depth}-bit`;
    const dither = m.sample_format === 'float' || m.bit_depth > fmt.bit_depth;
    add('bit_depth', 'fix', `${label} file; written as ${fmt.bit_depth}-bit${dither ? ' with TPDF dither' : ' (no loss)'}.`);
  }

  // channels
  if (rule && m.channels !== rule.channels) {
    if (rule.channels === 1 && m.channels === 2 && m.stereo?.identical) {
      add('dual_mono', 'fix', 'Stereo with two identical channels; folded to mono without loss.');
    } else if (rule.channels === 1) {
      add('stereo_sfx', 'return', `Stereo with different channels (L/R correlation ${m.stereo?.correlation ?? 'n/a'}); a downmix could cancel phase. Send a mono master.`);
    } else {
      add('channels', 'return', `${m.channels === 1 ? 'Mono' : m.channels + ' channels'} where the profile expects ${rule.channels === 2 ? 'stereo' : rule.channels + ' channels'}.`);
    }
  }

  // damage that a gain change cannot undo
  if (m.clipping_runs > 0) {
    add('clipping', 'return', `Clipping already in the file: ${m.clipping_runs} run${m.clipping_runs > 1 ? 's' : ''} of ${P.clipping?.min_run ?? 3}+ samples at full scale.`);
  }
  if (gt(m.dc_offset_dbfs, P.dc_offset_max_dbfs ?? -50)) {
    add('dc_offset', 'return', `DC offset at ${f1(m.dc_offset_dbfs)} dBFS (limit ${P.dc_offset_max_dbfs} dBFS).`);
  }

  // peaks
  const tpMax = P.true_peak_max_dbtp ?? -1;
  if (gt(m.true_peak_dbtp, tpMax) && m.clipping_runs === 0) {
    const target = P.fix?.true_peak_target_dbtp ?? -1.2;
    const gain = target - m.true_peak_dbtp;
    add('true_peak', 'fix', `True peak ${f1(m.true_peak_dbtp)} dBTP (sample peak ${f1(m.sample_peak_dbfs)} dBFS); linear gain ${gain.toFixed(1)} dB, no limiter.`, { gain_db: Math.round(gain * 100) / 100 });
  }

  // head, tail, edges
  const headMax = P.head_silence?.max_ms ?? 5;
  if (gt(m.head_silence_ms, headMax)) {
    if (entry.loop) add('head_silence_loop', 'return', `${m.head_silence_ms.toFixed(1)} ms of silence at the start of a loop; trimming would change the loop length.`);
    else add('head_silence', 'fix', `${m.head_silence_ms.toFixed(1)} ms of silence before the sound; trimmed, ${P.head_silence?.fade_in_ms ?? 3} ms fade-in.`);
  }
  const tailListen = P.tail?.listen_after_ms ?? 100;
  if (!entry.loop && gt(m.tail_silence_ms, tailListen)) {
    add('tail', 'listen', `The last ${Math.round(m.tail_silence_ms)} ms stay under ${P.tail?.threshold_dbfs ?? -70} dBFS. Kept as delivered: it may be the end of a decay, not padding.`);
  }
  const edgeMax = P.edges?.max_dbfs ?? -30;
  if (!entry.loop) {
    if (gt(m.first_sample_dbfs, edgeMax) && !gt(m.head_silence_ms, headMax)) add('edge_start', 'return', `First sample at ${f1(m.first_sample_dbfs)} dBFS with no fade: likely click.`);
    if (gt(m.last_sample_dbfs, edgeMax)) add('edge_end', 'return', `Last sample at ${f1(m.last_sample_dbfs)} dBFS with no fade: the tail is cut, likely click.`);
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
  if (rule && Number.isFinite(ctx.median)) {
    const v = loudnessFor(m, rule);
    const tol = rule.tolerance_lu ?? 2;
    if (Number.isFinite(v)) {
      const dev = v - ctx.median;
      if (Math.abs(dev) > tol) {
        const what = (rule.loudness === 'integrated' ? 'Integrated' : 'Max momentary') + (m.stereo?.identical && rule.channels === 1 ? ' (as mono)' : '');
        add('loudness', 'return', `${what} ${f1(v)} LUFS, ${f1(dev)} LU from the ${entry.category} median (tolerance ${tol} LU).`, { deviation_lu: Math.round(dev * 100) / 100 });
      }
    }
  }
  return issues;
}

export function stateOf(issues) {
  if (issues.some((i) => i.action === 'return')) return 'Returned';
  if (issues.some((i) => i.action === 'fix')) return 'Fixed';
  return 'Passed';
}

/** One line to paste to the vendor. */
export function vendorLine(file, issues) {
  const r = issues.filter((i) => i.action === 'return');
  if (!r.length) return '';
  return `${file}: ${r.map((i) => i.text).join(' ')}`;
}
