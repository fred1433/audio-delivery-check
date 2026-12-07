// Measurements on decoded audio. No dependencies; runs in Node and in the browser.
// Loudness follows ITU-R BS.1770-4 / EBU R128 (K-weighting, 400 ms and 3 s windows
// sliding in 100 ms steps, gated integration). True peak uses 4x oversampling.

const LOG = (p) => (p > 0 ? -0.691 + 10 * Math.log10(p) : -Infinity);
export const toDb = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
export const fromDb = (db) => Math.pow(10, db / 20);
const round = (x, d = 2) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

/** K-weighting biquads for any sample rate (same derivation as libebur128). */
export function kWeighting(rate) {
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / rate);
  const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const pre = {
    b: [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0],
    a: [1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0],
  };
  f0 = 38.13547087602444; Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / rate);
  a0 = 1 + K / Q + K * K;
  const rlb = { b: [1, -2, 1], a: [1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  return [pre, rlb];
}

function biquad(x, { b, a }) {
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    const yi = b[0] * xi + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
    x2 = x1; x1 = xi; y2 = y1; y1 = yi; y[i] = yi;
  }
  return y;
}

function channelWeights(n) {
  // Mono is measured as one channel (no dual-mono +3 dB), as ffmpeg's ebur128 does by default.
  return Array.from({ length: n }, (_, i) => (n > 3 && (i === 4 || i === 5) ? 1.41 : n > 3 && i === 3 ? 0 : 1));
}

/**
 * Loudness. Windows end every 100 ms. For the max momentary and max short-term values the
 * file is followed by silence as long as the window, so that a sound shorter than the window
 * is still measured (stated in the report). Integrated loudness uses only windows that lie
 * inside the file, and is not reported under the profile's minimum duration.
 */
export function loudness(channelData, rate, { minIntegrateSeconds = 3 } = {}) {
  const n = channelData[0].length;
  const hop = Math.floor(rate / 10);
  const w400 = hop * 4, w3000 = hop * 30;
  const weights = channelWeights(channelData.length);
  const filters = kWeighting(rate);
  // cumulative energy of the weighted sum of K-filtered channel powers
  const cum = new Float64Array(n + 1);
  const energy = new Float64Array(n);
  channelData.forEach((ch, c) => {
    if (!weights[c]) return;
    const y = biquad(biquad(ch, filters[0]), filters[1]);
    for (let i = 0; i < n; i++) energy[i] += weights[c] * y[i] * y[i];
  });
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + energy[i];
  const sumTo = (e) => cum[Math.min(e, n)];
  const windowPower = (e, w) => (sumTo(e) - sumTo(Math.max(0, e - w))) / w;

  const maxOver = (w) => {
    let best = -Infinity;
    for (let e = w; e <= n + w; e += hop) best = Math.max(best, windowPower(e, w));
    // windows end on 100 ms boundaries counted from the start of the file
    return LOG(best);
  };
  const maxMomentary = maxOver(w400);
  const maxShortTerm = maxOver(w3000);

  let integrated = null;
  let integratedNote = null;
  const duration = n / rate;
  if (duration < 0.4 || duration < minIntegrateSeconds) {
    integratedNote = 'too short to integrate';
  } else {
    const blocks = [];
    for (let e = w400; e <= n; e += hop) blocks.push(windowPower(e, w400));
    const abs = blocks.filter((p) => LOG(p) > -70);
    if (abs.length === 0) {
      integratedNote = 'below the -70 LUFS gate';
    } else {
      const rel = LOG(abs.reduce((s, p) => s + p, 0) / abs.length) - 10;
      const gated = abs.filter((p) => LOG(p) > rel);
      integrated = LOG(gated.reduce((s, p) => s + p, 0) / gated.length);
    }
  }
  return { maxMomentary, maxShortTerm, integrated, integratedNote };
}

// 4x oversampling interpolator: windowed-sinc prototype, 48 taps per phase (Kaiser window).
const TP_TAPS = 48;
const TP_PHASES = (() => {
  const L = TP_TAPS * 4;
  const beta = 8.6;
  const i0 = (x) => { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / (2 * k)) ** 2; s += t; } return s; };
  const h = new Float64Array(L);
  for (let i = 0; i < L; i++) {
    const m = i - (L - 1) / 2;
    const t = m / 4;
    const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
    const r = (2 * i) / (L - 1) - 1;
    h[i] = sinc * (i0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / i0(beta));
  }
  const phases = [];
  for (let p = 0; p < 4; p++) {
    const ph = new Float64Array(TP_TAPS);
    let sum = 0;
    for (let k = 0; k < TP_TAPS; k++) { ph[k] = h[k * 4 + p]; sum += ph[k]; }
    for (let k = 0; k < TP_TAPS; k++) ph[k] /= sum; // unity gain per phase
    phases.push(ph);
  }
  return phases;
})();
const TP_BOUND = Math.max(...TP_PHASES.map((ph) => ph.reduce((s, v) => s + Math.abs(v), 0)));

/** True peak (linear) and the frame where it occurs. */
export function truePeak(channelData) {
  let best = 0, at = 0;
  const half = TP_TAPS / 2;
  const block = 64;
  for (const x of channelData) {
    const n = x.length;
    for (let i = 0; i < n; i++) { const a = Math.abs(x[i]); if (a > best) { best = a; at = i; } }
    for (let b0 = 0; b0 < n; b0 += block) {
      let local = 0;
      const lo = Math.max(0, b0 - TP_TAPS), hi = Math.min(n, b0 + block + TP_TAPS);
      for (let i = lo; i < hi; i++) { const a = Math.abs(x[i]); if (a > local) local = a; }
      if (local * TP_BOUND <= best) continue; // no interpolated value here can exceed the current peak
      const b1 = Math.min(n, b0 + block);
      for (let i = b0; i < b1; i++) {
        for (let p = 1; p < 4; p++) {
          const ph = TP_PHASES[p];
          let acc = 0;
          // interpolated point between x[i] and x[i+1], at fraction p/4
          for (let k = 0; k < TP_TAPS; k++) {
            const j = i + half - k;
            if (j >= 0 && j < n) acc += ph[k] * x[j];
          }
          const a = Math.abs(acc);
          if (a > best) { best = a; at = i; }
        }
      }
    }
  }
  return { peak: best, frame: at };
}

function percentile(arr, q) {
  const s = Array.from(arr).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0;
}

/** Waveform summary for display: per bin, min and max of the channels, scaled to integers. */
export function waveform(channelData, bins = 240) {
  const n = channelData[0].length;
  const min = new Array(bins).fill(0), max = new Array(bins).fill(0);
  for (let b = 0; b < bins; b++) {
    const s = Math.floor((b * n) / bins), e = Math.max(s + 1, Math.floor(((b + 1) * n) / bins));
    let lo = 0, hi = 0;
    for (const x of channelData) for (let i = s; i < Math.min(e, n); i++) { if (x[i] < lo) lo = x[i]; if (x[i] > hi) hi = x[i]; }
    min[b] = Math.round(lo * 1000); max[b] = Math.round(hi * 1000);
  }
  return { bins, min, max };
}

/**
 * All measurements for one decoded file.
 * @param {{sampleRate:number, channels:number, bitDepth:number, sampleFormat:string, frames:number,
 *   channelData:Float32Array[], container:string}} audio
 * @param {object} profile parsed profile (thresholds)
 * @param {{loop?:boolean}} opts
 */
export function measure(audio, profile, { loop = false } = {}) {
  const { channelData, sampleRate: rate } = audio;
  const n = channelData[0].length;
  const P = profile;
  const ld = loudness(channelData, rate, { minIntegrateSeconds: P.loudness?.integrate_min_seconds ?? 3 });
  const tp = truePeak(channelData);
  let samplePeak = 0;
  for (const x of channelData) for (let i = 0; i < n; i++) samplePeak = Math.max(samplePeak, Math.abs(x[i]));

  // head and tail
  const headThr = fromDb(P.head_silence?.threshold_dbfs ?? -60);
  const tailThr = fromDb(P.tail?.threshold_dbfs ?? -70);
  const anyAbove = (i, thr) => channelData.some((x) => Math.abs(x[i]) >= thr);
  let first = 0; while (first < n && !anyAbove(first, headThr)) first++;
  let lastHead = n - 1; while (lastHead >= 0 && !anyAbove(lastHead, headThr)) lastHead--;
  let lastTail = n - 1; while (lastTail >= 0 && !anyAbove(lastTail, tailThr)) lastTail--;

  // DC offset (mean of the whole file)
  let dc = 0;
  for (const x of channelData) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += x[i];
    dc = Math.max(dc, n ? Math.abs(sum / n) : 0);
  }

  // Clipping: runs of consecutive samples flat at the file's own peak, same sign, within one step
  // of the file's resolution. A file clipped and then lowered keeps its flat tops below full scale;
  // a clean crest, even near 0 dBFS, does not stay within one step for three samples.
  const step = audio.sampleFormat === 'pcm' && audio.bitDepth ? Math.pow(2, 1 - audio.bitDepth) : Math.pow(2, -23);
  const minRun = P.clipping?.min_run ?? 3;
  const clipCheck = samplePeak > 0 && toDb(samplePeak) >= (P.clipping?.min_peak_dbfs ?? -20);
  const flat = samplePeak - step;
  let clipRuns = 0, longestRun = 0;
  if (clipCheck) {
    for (const x of channelData) {
      let run = 0, sign = 0;
      for (let i = 0; i < n; i++) {
        const s = x[i] >= flat ? 1 : x[i] <= -flat ? -1 : 0;
        if (s !== 0 && s === sign) run++; else { if (run >= minRun) clipRuns++; run = s ? 1 : 0; }
        sign = s;
        if (run > longestRun) longestRun = run;
      }
      if (run >= minRun) clipRuns++;
    }
  }

  // Edges: the first and last sample, and the level and mean of the last few milliseconds.
  // A sound that stops on a constant offset (a DC step) or while still sounding clicks when it stops.
  const edgeFirst = n ? Math.max(...channelData.map((x) => Math.abs(x[0]))) : 0;
  const edgeLast = n ? Math.max(...channelData.map((x) => Math.abs(x[n - 1]))) : 0;
  const endW = Math.min(n, Math.max(1, Math.round(((P.edges?.end_window_ms ?? 5) / 1000) * rate)));
  const endW1 = Math.min(n, Math.max(1, Math.round(0.001 * rate)));
  let endRms = 0, endMean = 0, endRms1 = 0;
  for (const x of channelData) {
    let s1 = 0, s2 = 0, s3 = 0;
    for (let i = n - endW; i < n; i++) { s1 += x[i]; s2 += x[i] * x[i]; }
    for (let i = n - endW1; i < n; i++) s3 += x[i] * x[i];
    if (n) {
      endRms = Math.max(endRms, Math.sqrt(s2 / endW));
      endMean = Math.max(endMean, Math.abs(s1 / endW));
      endRms1 = Math.max(endRms1, Math.sqrt(s3 / endW1));
    }
  }

  // stereo
  let stereo = null;
  if (channelData.length === 2) {
    const [L, R] = channelData;
    let identical = true, lr = 0, ll = 0, rr = 0, mm = 0, ss = 0;
    for (let i = 0; i < n; i++) {
      if (L[i] !== R[i]) identical = false;
      lr += L[i] * R[i]; ll += L[i] * L[i]; rr += R[i] * R[i];
      const m = (L[i] + R[i]) / 2, s = (L[i] - R[i]) / 2; mm += m * m; ss += s * s;
    }
    stereo = {
      identical,
      correlation: round(ll && rr ? lr / Math.sqrt(ll * rr) : 1, 3),
      side_to_mid_db: round(mm ? 10 * Math.log10(ss / mm) : null, 1),
    };
  }

  // loop seam: the step from the last sample to the first, against the steps nearby
  let seam = null;
  if (loop && n >= 16) {
    const w = Math.min(Math.floor(n / 2), Math.max(4, Math.round(rate * 0.05)));
    let jumpRatio = 0, curveRatio = 0;
    for (const x of channelData) {
      const d1 = [], d2 = [];
      for (let i = n - w + 1; i < n; i++) d1.push(x[i] - x[i - 1]);
      for (let i = 1; i < w; i++) d1.push(x[i] - x[i - 1]);
      for (let i = n - w + 2; i < n; i++) d2.push(x[i] - 2 * x[i - 1] + x[i - 2]);
      for (let i = 2; i < w; i++) d2.push(x[i] - 2 * x[i - 1] + x[i - 2]);
      const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length) || 1e-12;
      const jump = Math.abs(x[0] - x[n - 1]);
      const curve = Math.max(Math.abs(x[0] - 2 * x[n - 1] + x[n - 2]), Math.abs(x[1] - 2 * x[0] + x[n - 1]));
      jumpRatio = Math.max(jumpRatio, jump / rms(d1));
      curveRatio = Math.max(curveRatio, curve / rms(d2));
    }
    const rmsDb = (s, e) => {
      let acc = 0;
      for (const x of channelData) for (let i = s; i < e; i++) acc += x[i] * x[i];
      return 10 * Math.log10(acc / ((e - s) * channelData.length) || 1e-24);
    };
    const endDb = rmsDb(n - w, n), startDb = rmsDb(0, w);
    seam = {
      jump_ratio: round(jumpRatio, 1),
      slope_ratio: round(curveRatio, 1),
      rms_end_dbfs: round(endDb, 1),
      rms_start_dbfs: round(startDb, 1),
      rms_delta_db: round(Math.abs(endDb - startDb), 1),
      // 5 ms either side of the loop point, first channel, for drawing the join
      zoom: {
        end: Array.from(channelData[0].subarray(Math.max(0, n - Math.round(rate * 0.005)))).map((v) => round(v, 4)),
        start: Array.from(channelData[0].subarray(0, Math.round(rate * 0.005))).map((v) => round(v, 4)),
      },
    };
  }

  return {
    container: audio.container,
    sample_rate: rate,
    bit_depth: audio.bitDepth,
    sample_format: audio.sampleFormat,
    channels: audio.channels,
    frames: n,
    duration_s: round(n / rate, 3),
    sample_peak_dbfs: round(toDb(samplePeak)),
    true_peak_dbtp: round(toDb(tp.peak)),
    true_peak_time_s: round(tp.frame / rate, 3),
    max_momentary_lufs: round(ld.maxMomentary),
    max_short_term_lufs: round(ld.maxShortTerm),
    integrated_lufs: round(ld.integrated),
    integrated_note: ld.integratedNote,
    head_silence_ms: round((Math.min(first, n) / rate) * 1000, 1),
    head_silence_frames: Math.min(first, n),
    tail_quiet_ms: round(((n - 1 - Math.max(lastHead, 0)) / rate) * 1000, 1),
    tail_silence_ms: round(((n - 1 - Math.max(lastTail, 0)) / rate) * 1000, 1),
    dc_offset_dbfs: round(toDb(dc), 1),
    clipping_runs: clipRuns,
    clipping_longest_run: longestRun >= minRun ? longestRun : 0,
    clipping_checked: clipCheck,
    first_sample_dbfs: round(toDb(edgeFirst), 1),
    last_sample_dbfs: round(toDb(edgeLast), 1),
    end_window_ms: round((endW / rate) * 1000, 1),
    end_level_dbfs: round(toDb(endRms), 1),
    end_dc_dbfs: round(toDb(endMean), 1),
    end_level_last_ms_dbfs: round(toDb(endRms1), 1),
    signal: first < n,
    stereo,
    seam,
    waveform: waveform(channelData),
  };
}

export { percentile };
