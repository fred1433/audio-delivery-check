// The page reads every figure from data/report.json, written by the command line tool.
// The "check a file" section runs the same measuring code (core/) on a file in this browser.
import { parseWav, WavError } from './core/wav.js';
import { measure } from './core/measure.js';
import { evaluate, stateOf, categoryRule, loudnessFor, median } from './core/rules.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
const MINUS = '−';

/** Number as shown on the page: one decimal by default, a real minus sign, a plus where asked. */
export function fmt(v, dec = 1, sign = false) {
  if (v == null || !Number.isFinite(v)) return 'n/a';
  const s = Math.abs(v).toFixed(dec);
  if (v < 0 && Number(s) !== 0) return MINUS + s;
  return (sign && v > 0 && Number(s) !== 0 ? '+' : '') + s;
}
const field = (file, path, dec = 1, sign = false, value) =>
  `<span data-file="${esc(file)}" data-field="${path}" data-dec="${dec}"${sign ? ' data-sign="1"' : ''}>${fmt(value, dec, sign)}</span>`;

let REPORT = null, PROFILE = null, SOURCE_SEAM = null;
const STATE = {
  Passed: { color: '#2D6A4F', word: 'Passed', size: 18 },
  Fixed: { color: '#C27D24', word: 'Fixed', size: 18.5 },
  Returned: { color: '#B54434', word: 'Returned', size: 15.5 },
  Fixable: { color: '#C27D24', word: 'Fixable', size: 16.5 },
};
// file names break after underscores rather than mid-word
const nameHtml = (s) => esc(s).replace(/_/g, '_<wbr>');

function stamp(state, i, press = true) {
  const s = STATE[state];
  const r = [-5, 3, -2, 4, -3, 2, -4, 1][i % 8];
  return `<svg class="stamp${press ? ' press' : ''}" style="--r:${r}deg;--i:${i}" viewBox="0 0 112 50" role="img" aria-label="${s.word}">
    <g filter="url(#ink)" fill="none" stroke="${s.color}">
      <ellipse cx="56" cy="25" rx="52" ry="21" stroke-width="2.4"/>
      <ellipse cx="56" cy="25" rx="46.5" ry="16.5" stroke-width="1"/>
      <text x="56" y="${s.size > 17 ? 31 : 30.5}" text-anchor="middle" font-size="${s.size}" fill="${s.color}" stroke="none" letter-spacing="0.4">${s.word}</text>
    </g></svg>`;
}

// Waveforms are drawn on a decibel scale from 0 down to FLOOR dBFS, so quiet tails stay visible
// and the full-scale edge keeps its meaning.
const FLOOR = -54;
const lvl = (v) => { const a = Math.abs(v) / 1000; if (a <= 0) return 0; return Math.sign(v) * Math.min(1, Math.max(0, (20 * Math.log10(a) - FLOOR) / -FLOOR)); };

/** Waveform from the report's min/max bins, with the defect marked where there is one. */
function waveSvg(m, issues, { w = 240, h = 40, loop = false, cls = '' } = {}) {
  const wf = m.waveform, n = wf.bins, mid = h / 2, amp = mid * 0.94;
  const x = (i) => (i * w) / (n - 1);
  const y = (v) => mid - lvl(v) * amp;
  let d = `M0,${y(wf.max[0]).toFixed(2)}`;
  for (let i = 1; i < n; i++) d += `L${x(i).toFixed(2)},${y(wf.max[i]).toFixed(2)}`;
  for (let i = n - 1; i >= 0; i--) d += `L${x(i).toFixed(2)},${y(wf.min[i]).toFixed(2)}`;
  const codes = new Set((issues || []).map((i) => i.code));
  const dur = m.duration_s;
  let marks = '';
  const limit = 1000 * Math.pow(10, (PROFILE?.true_peak_max_dbtp ?? -1) / 20);
  const over = m.true_peak_dbtp > (PROFILE?.true_peak_max_dbtp ?? -1);
  if (over || h > 60) {
    marks += `<line x1="0" x2="${w}" y1="${y(limit)}" y2="${y(limit)}" stroke="#B54434" stroke-width="1" stroke-dasharray="3 3" vector-effect="non-scaling-stroke" opacity="${over ? 0.9 : 0.35}"/>`;
    marks += `<line x1="0" x2="${w}" y1="${y(-limit)}" y2="${y(-limit)}" stroke="#B54434" stroke-width="1" stroke-dasharray="3 3" vector-effect="non-scaling-stroke" opacity="${over ? 0.9 : 0.35}"/>`;
  }
  if (over) {
    const px = Math.min(w - 3, Math.max(3, (m.true_peak_time_s / dur) * w));
    marks += `<circle cx="${px}" cy="${Math.max(3, y(limit) - 4)}" r="${h > 60 ? 4.5 : 2.6}" fill="#B54434"/>`;
  }
  if (codes.has('head_silence') || codes.has('head_silence_loop')) {
    const hw = Math.max(2, ((m.head_silence_ms / 1000) / dur) * w);
    marks += `<rect x="0" y="1" width="${hw}" height="${h - 2}" fill="url(#hatch)" opacity="0.85"/>`;
  }
  if (codes.has('tail')) {
    const tw = Math.max(2, ((m.tail_silence_ms / 1000) / dur) * w);
    marks += `<rect x="${w - tw}" y="1" width="${tw}" height="${h - 2}" fill="url(#hatch-gold)" opacity="0.8"/>`;
  }
  if (codes.has('edge_end')) {
    // where the sound stops on a step: a terracotta tick from the centre line to the last level
    const lastV = Math.abs(wf.min[n - 1]) > Math.abs(wf.max[n - 1]) ? wf.min[n - 1] : wf.max[n - 1];
    const ly = y(lastV), lx = w - (h > 60 ? 2.5 : 1.5);
    marks += `<line x1="${lx}" x2="${lx}" y1="${mid}" y2="${ly}" stroke="#B54434" stroke-width="${h > 60 ? 3 : 2}" vector-effect="non-scaling-stroke"/>`;
    marks += `<circle cx="${lx}" cy="${ly}" r="${h > 60 ? 4.5 : 2.6}" fill="#B54434"/>`;
  }
  if (loop) {
    const bad = codes.has('seam');
    marks += `<circle cx="${w - 1}" cy="${mid}" r="${h * 0.42}" fill="none" stroke="${bad ? '#B54434' : '#B38728'}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>`;
  }
  return `<svg class="${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <line x1="0" x2="${w}" y1="${mid}" y2="${mid}" stroke="#D8CEBC" stroke-width="1" vector-effect="non-scaling-stroke"/>
    <path d="${d}Z" fill="#1F2421" opacity="0.86"/>${marks}</svg>`;
}

/** The last and first 5 ms of a loop, joined as the player hears them. */
function seamSvg(zoom, bad) {
  const pts = [...zoom.end, ...zoom.start];
  const w = 600, h = 120, mid = h / 2;
  const peak = Math.max(1e-4, ...pts.map(Math.abs)) * 1.15;
  const x = (i) => (i * w) / (pts.length - 1);
  const y = (v) => mid - (v / peak) * mid;
  const d = pts.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const j = zoom.end.length;
  const cx = (x(j - 1) + x(j)) / 2, cy = (y(zoom.end[j - 1]) + y(zoom.start[0])) / 2;
  return `<svg class="seam-zoom" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <line x1="0" x2="${w}" y1="${mid}" y2="${mid}" stroke="#D8CEBC" vector-effect="non-scaling-stroke"/>
    <line x1="${cx}" x2="${cx}" y1="4" y2="${h - 4}" stroke="#B38728" stroke-dasharray="2 3" vector-effect="non-scaling-stroke"/>
    <path d="${d}" fill="none" stroke="#1F2421" stroke-width="1.2" vector-effect="non-scaling-stroke"/>
    <ellipse cx="${cx}" cy="${cy}" rx="22" ry="${Math.max(14, Math.abs(y(zoom.end[j - 1]) - y(zoom.start[0])) / 2 + 10)}" fill="none" stroke="${bad ? '#B54434' : '#B38728'}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
  </svg>`;
}

function loudCell(file, m, cat, prefix) {
  const rule = categoryRule(PROFILE, cat);
  if (rule?.loudness === 'integrated') {
    if (m.integrated_lufs == null) return `<span>${esc(m.integrated_note)}</span><small>integrated</small>`;
    return `${field(file, prefix + '.integrated_lufs', 1, false, m.integrated_lufs)}<small>integrated</small>`;
  }
  return `${field(file, prefix + '.max_momentary_lufs', 1, false, m.max_momentary_lufs)}<small>max momentary</small>`;
}

function formatCell(m, cat) {
  const rule = categoryRule(PROFILE, cat);
  const F = PROFILE.format;
  const off = (bad, txt) => (bad ? `<span class="off">${txt}</span>` : txt);
  const rate = off(m.sample_rate !== F.sample_rate, `${fmt(m.sample_rate / 1000, m.sample_rate % 1000 ? 1 : 0)} kHz`);
  let depth;
  if (m.container !== 'wav') depth = off(true, m.container === 'ogg' ? 'Ogg Vorbis' : m.container);
  else depth = off(m.bit_depth !== F.bit_depth || m.sample_format !== 'pcm', `${m.bit_depth}-bit${m.sample_format === 'float' ? ' float' : ''}`);
  let ch = m.channels === 1 ? 'mono' : m.channels === 2 ? (m.stereo?.identical ? 'stereo, identical' : 'stereo') : `${m.channels} ch`;
  ch = off(rule && m.channels !== rule.channels, ch);
  return `${rate} ${depth}<br>${ch}`;
}

function rowLine(f, i, m, state, { press = true, numbered = true } = {}) {
  const file = f.file;
  const cat = f.category ? f.category + (f.loop ? ', loop' : '') : 'not in the manifest';
  const listen = f.listen ? ' <span class="listen-tag">Listen</span>' : '';
  const headOver = m.head_silence_ms > (PROFILE.head_silence?.max_ms ?? 5);
  const tpOver = m.true_peak_dbtp > PROFILE.true_peak_max_dbtp;
  return `<div class="row-line" role="row">
    ${numbered ? `<span class="no" role="cell">${f.order ?? '+'}</span>` : ''}
    <span class="file" role="cell"><button type="button" aria-expanded="false">${nameHtml(file)}</button><span class="cat">${esc(cat)}${listen}</span></span>
    <span class="wave" role="cell">${waveSvg(m, f.issues, { loop: f.loop })}</span>
    <span class="num tp" role="cell" data-label="True peak"><span class="${tpOver ? 'over' : ''}">${field(file, 'before.true_peak_dbtp', 1, true, m.true_peak_dbtp)}</span><small>dBTP</small></span>
    <span class="num loud" role="cell" data-label="Loudness, LUFS">${loudCell(file, m, f.category, 'before')}</span>
    <span class="num head" role="cell" data-label="Silence before"><span class="${headOver ? 'over' : ''}">${field(file, 'before.head_silence_ms', 1, false, m.head_silence_ms)}</span><small>ms</small></span>
    <span class="fmt" role="cell" data-label="Format">${formatCell(m, f.category)}</span>
    <span class="stamp-cell" role="cell">${stamp(state, i, press)}</span>
  </div>`;
}

const ACT = { fix: 'Fixed', return: 'Return', listen: 'Listen' };
function issuesList(issues, fixWord = 'Fixed') {
  if (!issues.length) return '<p>Nothing out of profile.</p>';
  return issues.map((i) => `<div class="issue"><span class="act ${i.action}">${i.action === 'fix' ? fixWord : ACT[i.action]}</span><span>${esc(i.text).replace(/(^|[\s(])-(?=\d)/g, `$1${MINUS}`)}</span></div>`).join('');
}

const playable = (m) => m && m.container === 'wav' && m.clipping_runs === 0 && m.true_peak_dbtp <= 0;
const playBtn = (src, label) => `<button type="button" class="play" data-src="${esc(src)}" aria-pressed="false"><span class="disc" aria-hidden="true"></span><span class="pl">${esc(label)}</span></button>`;

function entryPanel(f) {
  const m = f.before, file = f.file;
  const prov = f.provenance || {};
  let left = '';
  if (f.loop && m.seam) {
    const bad = f.issues.some((i) => i.code === 'seam');
    left += `<figure class="wave-big"><figcaption><span>The loop point as received: last 5 ms, then first 5 ms</span>${playBtn('audio/seam_received.wav', 'Play the seam twice')}</figcaption>${seamSvg(m.seam.zoom, bad)}</figure>`;
    if (SOURCE_SEAM) left += `<figure class="wave-big"><figcaption><span>The same point in the CC0 source, before the defect was added</span>${playBtn('audio/seam_source.wav', 'Play the source seam twice')}</figcaption>${seamSvg(SOURCE_SEAM, false)}</figure>`;
    left += `<p class="small">Each player runs the last 2 s into the first 2 s, pauses, and does it again.</p>`;
  } else {
    const rx = playable(m) ? playBtn(`audio/received/${encodeURIComponent(file)}`, 'Play as received') : '<span class="small">No player: the file as received peaks above 0 dBTP.</span>';
    left += `<figure class="wave-big"><figcaption><span>As received, ${fmt(m.duration_s, 2)} s</span>${rx}</figcaption>${waveSvg(m, f.issues, { w: 600, h: 92, cls: '' })}</figure>`;
    if (f.after) {
      const name = f.output.split('/').pop();
      left += `<figure class="wave-big"><figcaption><span>Corrected, ${fmt(f.after.duration_s, 2)} s</span>${playBtn(`audio/corrected/${encodeURIComponent(name)}`, 'Play corrected')}</figcaption>${waveSvg(f.after, f.after_issues, { w: 600, h: 92 })}</figure>`;
    }
  }
  let notes = '';
  if (prov.injected_defect) notes += `<dt>Injected for the test</dt><dd class="injected">${esc(prov.injected_defect)}</dd>`;
  notes += `<dt>Measured against the profile</dt><dd>${issuesList(f.issues)}</dd>`;
  notes += `<dt>Other measurements, as received</dt><dd class="small">${fmt(m.duration_s, 2)} s, sample peak ${field(file, 'before.sample_peak_dbfs', 1, true, m.sample_peak_dbfs)} dBFS, max short-term ${field(file, 'before.max_short_term_lufs', 1, false, m.max_short_term_lufs)} LUFS${m.integrated_lufs != null ? `, integrated ${field(file, 'before.integrated_lufs', 1, false, m.integrated_lufs)} LUFS` : ''}; the last ${fmt(m.end_window_ms, 0)} ms at ${field(file, 'before.end_level_dbfs', 1, false, m.end_level_dbfs)} dBFS.</dd>`;
  if (f.after) {
    notes += `<dt>Measured again after the correction</dt><dd><div class="measured">
      <span>${field(file, 'after.true_peak_dbtp', 1, true, f.after.true_peak_dbtp)} dBTP<small>true peak</small></span>
      <span>${field(file, 'after.max_momentary_lufs', 1, false, f.after.max_momentary_lufs)} LUFS<small>max momentary</small></span>
      <span>${field(file, 'after.head_silence_ms', 1, false, f.after.head_silence_ms)} ms<small>before the sound</small></span>
      <span>${field(file, 'after.sample_rate', 0, false, f.after.sample_rate)} Hz<small>rate</small></span>
      <span>${field(file, 'after.bit_depth', 0, false, f.after.bit_depth)}-bit<small>depth</small></span>
      <span>${f.after.channels === 1 ? 'mono' : 'stereo'}<small>channels</small></span></div></dd>`;
    notes += `<dt>What the command did</dt><dd><ul>${f.fixes_applied.map((x) => `<li>${esc(x).replace(/(^|\s)-(?=\d)/g, `$1${MINUS}`)}</li>`).join('')}</ul></dd>`;
    if (f.integrity?.checked) {
      notes += `<dt>Sample check</dt><dd>${field(file, 'integrity.frames_compared', 0, false, f.integrity.frames_compared)} samples compared with the original: none differs by more than ${field(file, 'integrity.max_difference_lsb24', 2, false, f.integrity.max_difference_lsb24)} LSB at 24 bit once the stated gain is applied.${f.integrity.head_trimmed ? ' Outside the trimmed head, the sound is the vendor\'s own.' : ' The sound is the vendor\'s own.'}</dd>`;
    }
  }
  if (f.vendor_line) {
    notes += `<dt>Note for the vendor</dt><dd><div class="vendor">${esc(f.vendor_line).replace(/(^|[\s(])-(?=\d)/g, `$1${MINUS}`)}</div><button type="button" class="copy" data-copy="${esc(f.vendor_line)}">Copy the note</button></dd>`;
  }
  if (prov.source) {
    const steps = (prov.transformations || []).filter((t) => !t.startsWith('injected'));
    notes += `<dt>Where it comes from</dt><dd><a href="${esc(prov.url)}">${esc(prov.source)}</a> by ${esc(prov.author.replace(/ \(.*\)$/, ''))}, ${esc(prov.source_file)}, CC0.${prov.note ? ' ' + esc(prov.note).replace(/(^|[\s(])-(?=\d)/g, `$1${MINUS}`) : ''}</dd>`;
  }
  return `<div class="entry" role="region" aria-label="${esc(file)} in detail"><div class="panel">${left}</div><div class="panel"><dl class="notes">${notes}</dl></div></div>`;
}

function renderRegister() {
  const rows = [
    ...REPORT.files.map((f) => ({ kind: 'file', f, order: f.order ?? 1e9 })),
    ...REPORT.missing.map((x) => ({ kind: 'missing', x, order: x.order ?? 1e9 })),
  ].sort((a, b) => a.order - b.order);
  const openFile = (REPORT.files.find((f) => f.state === 'Fixed' && f.issues.some((i) => i.code === 'head_silence'))
    || REPORT.files.find((f) => f.state !== 'Passed'))?.file;
  let stampIndex = 0;
  $('#rows').innerHTML = rows.map((r) => {
    if (r.kind === 'missing') {
      return `<div class="row missing" role="rowgroup"><div class="row-line" role="row"><span class="no" role="cell">${r.x.order}</span>
        <span class="file" role="cell"><button type="button" tabindex="-1" aria-disabled="true">${esc(r.x.file)}</button><span class="cat">${esc(r.x.category)}</span></span>
        <span class="absent" role="cell">Expected by the manifest, not received. It goes on the vendor note.</span></div></div>`;
    }
    const f = r.f;
    const open = f.file === openFile;
    return `<div class="row${open ? ' open' : ''}" role="rowgroup" data-row="${esc(f.file)}">${rowLine(f, stampIndex++, f.before, f.state)}${entryPanel(f)}</div>`;
  }).join('');
  document.querySelectorAll('.row.open .file button').forEach((b) => b.setAttribute('aria-expanded', 'true'));
}

function fillFields() {
  document.querySelectorAll('[data-field]:not([data-file])').forEach((el) => {
    let v = get(REPORT, el.dataset.field);
    if (el.dataset.unit === 'khz') v = v / 1000;
    el.textContent = typeof v === 'number' ? fmt(v, 0) : v;
  });
}

function renderMethod() {
  const P = PROFILE;
  const cats = Object.entries(P.categories);
  const byCh = (c) => cats.filter(([, r]) => r.channels === c).map(([k]) => k).join(', ');
  const byLoud = (l) => cats.filter(([, r]) => r.loudness === l).map(([k]) => k).join(', ');
  const tol = cats[0][1].tolerance_lu;
  const pf = (path, dec = 0) => `<span data-field="profile.${path}">${fmt(get(P, path), dec)}</span>`;
  $('#profile-list').innerHTML = [
    `WAV, ${fmt(P.format.sample_rate / 1000, 0)} kHz, ${pf('format.bit_depth')}-bit`,
    `${byCh(1)} in mono; ${byCh(2)} in stereo`,
    `True peak at most ${pf('true_peak_max_dbtp', 1)} dBTP, 4x oversampled; sample peak shown apart`,
    `Loudness compared inside each category, within ${tol} LU of the category median: max momentary for ${byLoud('max_momentary')}; integrated for ${byLoud('integrated')}, on files of ${pf('loudness.integrate_min_seconds')} s and more`,
    `At most ${pf('head_silence.max_ms')} ms under ${pf('head_silence.threshold_dbfs')} dBFS before the sound`,
    `Silence after the sound, under ${pf('tail.threshold_dbfs')} dBFS: reported, marked Listen past ${pf('tail.listen_after_ms')} ms, never cut`,
    `No click at the edges: first and last sample under ${pf('edges.max_dbfs')} dBFS, and the last ${pf('edges.end_window_ms')} ms under ${pf('edges.end_level_max_dbfs')} dBFS unless they fade out; a sound that stops on a DC step is returned`,
    `DC offset under ${pf('dc_offset.max_dbfs')} dBFS, on files of ${pf('dc_offset.min_seconds')} s and more`,
    `No run of ${pf('clipping.min_run')} samples flat at the file's own peak, which also catches clipping that was turned down afterwards`,
    `Loops: the step and the slope across the seam under ${pf('loop_seam.max_jump_ratio')}x their neighbours, the level on each side within ${pf('loop_seam.max_rms_delta_db')} dB`,
    'Names compared with a manifest (file, category, loop): missing, misnamed, unexpected',
  ].map((t) => `<li>${t}</li>`).join('');
  $('#notes-list').innerHTML = REPORT.notes.filter((t) => !t.startsWith('Checked means')).map((t) => `<li>${esc(t)}</li>`).join('')
    + '<li>A loop with no numeric jump can still be a poor musical join: every loop is marked Listen.</li>'
    + '<li>A WAV that measures clean can still change on import into an engine (compression, rate, channels). Nothing here is measured inside an engine.</li>';
  const seen = new Set();
  $('#credits tbody').innerHTML = REPORT.files.filter((f) => f.provenance).map((f) => {
    const p = f.provenance;
    return `<tr><td>${esc(f.file)}</td><td><a href="${esc(p.url)}">${esc(p.source)}</a>, ${esc(p.source_file)}</td><td>${esc(p.author)}</td><td><a href="${esc(p.license_url)}">CC0 1.0</a></td></tr>`;
  }).join('');
  void seen;
}

// one player at a time, started only by a click
let current = null;
function stopCurrent() {
  if (!current) return;
  current.audio.pause();
  current.btn.setAttribute('aria-pressed', 'false');
  current.btn.querySelector('.pl').textContent = current.label;
  current = null;
}
document.addEventListener('click', async (e) => {
  const play = e.target.closest('.play');
  if (play) {
    e.stopPropagation();
    if (current && current.btn === play) { stopCurrent(); return; }
    stopCurrent();
    const audio = new Audio(play.dataset.src);
    const label = play.querySelector('.pl').textContent;
    current = { audio, btn: play, label };
    play.setAttribute('aria-pressed', 'true');
    play.querySelector('.pl').textContent = 'Stop';
    audio.addEventListener('ended', () => { if (current && current.audio === audio) stopCurrent(); });
    // a play() cut short by switching to another player rejects later: only reset this player
    audio.play().catch(() => { if (current && current.audio === audio) stopCurrent(); });
    return;
  }
  const copy = e.target.closest('.copy');
  if (copy) {
    e.stopPropagation();
    const text = copy.dataset.copy;
    try { await navigator.clipboard.writeText(text); } catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } finally { ta.remove(); }
    }
    copy.textContent = 'Copied';
    setTimeout(() => { copy.textContent = 'Copy the note'; }, 1800);
    return;
  }
  const line = e.target.closest('#rows .row:not(.missing) > .row-line');
  if (line && !e.target.closest('a')) {
    const row = line.parentElement;
    const open = row.classList.toggle('open');
    row.querySelector('.file button').setAttribute('aria-expanded', String(open));
  }
});

// check files of your own, measured in this browser
const MAX_FILES = 40;
let dropped = []; // { name, audio, m: { false: measure, true: measure } }
function measured(d, loop) {
  if (!d.m[loop]) d.m[loop] = measure(d.audio, PROFILE, { loop });
  return d.m[loop];
}
function renderIntake() {
  const out = $('#intake-out');
  const ok = dropped.filter((d) => d.audio);
  const bad = dropped.filter((d) => d.error);
  if (!dropped.length) return;
  const category = document.querySelector('input[name="cat"]:checked').value;
  const loop = $('#loop-pick').checked;
  const rule = categoryRule(PROFILE, category);
  const ms = ok.map((d) => measured(d, loop));
  // three files or more make a lot: each is compared with the median of the others' loudness
  const med = ms.length >= 3 ? median(ms.map((m) => loudnessFor(m, rule))) : null;
  const rows = ok.map((d, k) => {
    const m = ms[k];
    const issues = evaluate(m, { file: d.name, category, loop }, PROFILE, { median: med });
    let state = stateOf(issues);
    if (state === 'Fixed') state = 'Fixable';
    const f = { file: d.name, category, loop, issues, listen: issues.some((i) => i.action === 'listen') };
    return `<div class="intake-row">${rowLine(f, k, m, state, { press: false, numbered: false })}
      <div class="detail">${issuesList(issues, 'Fixable')}
      <p class="small">${fmt(m.duration_s, 2)} s, sample peak ${fmt(m.sample_peak_dbfs, 1, true)} dBFS, max short-term ${fmt(m.max_short_term_lufs, 1)} LUFS${m.integrated_lufs != null ? `, integrated ${fmt(m.integrated_lufs, 1)} LUFS` : m.integrated_note ? `, integrated: ${esc(m.integrated_note)}` : ''}${m.stereo ? `, L/R correlation ${fmt(m.stereo.correlation, 2)}` : ''}.</p></div></div>`;
  }).join('');
  const errors = bad.map((d) => `<p class="intake-error">${esc(d.name)}: ${esc(d.error)} Export it as WAV (PCM or float) and drop it again.</p>`).join('');
  const lot = ok.length >= 3
    ? `<p class="small intake-lot">${ok.length} files measured as ${esc(category)}; loudness compared with their median, ${fmt(med, 1)} LUFS.</p>`
    : ok.length ? `<p class="small intake-lot">${ok.length === 1 ? 'One file' : 'Two files'}: no lot to compare loudness with. Drop three or more together for that check.</p>` : '';
  const fixable = rows.includes('aria-label="Fixable"') ? '<p class="small">The command line tool applies the corrections marked Fixable and measures each file again; this page only measures.</p>' : '';
  out.innerHTML = lot + rows + errors + fixable;
  out.querySelectorAll('.file button').forEach((b) => b.setAttribute('tabindex', '-1'));
}
async function takeFiles(list) {
  const out = $('#intake-out');
  const files = Array.from(list || []).slice(0, MAX_FILES);
  if (!files.length) return;
  out.innerHTML = `<p class="intake-empty">Measuring ${files.length === 1 ? esc(files[0].name) : files.length + ' files'}...</p>`;
  await new Promise((r) => setTimeout(r, 30));
  dropped = [];
  for (const file of files) {
    try {
      dropped.push({ name: file.name, audio: parseWav(await file.arrayBuffer()), m: {} });
    } catch (err) {
      dropped.push({ name: file.name, error: err instanceof WavError ? err.message : 'This file could not be read.' });
    }
  }
  renderIntake();
}
function wireIntake() {
  const dz = $('#dropzone'), input = $('#file-input');
  input.addEventListener('change', () => takeFiles(input.files));
  ['dragenter', 'dragover'].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => dz.addEventListener(t, () => dz.classList.remove('over')));
  dz.addEventListener('drop', (e) => { e.preventDefault(); takeFiles(e.dataTransfer.files); });
  dz.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  document.querySelectorAll('input[name="cat"], #loop-pick').forEach((el) => el.addEventListener('change', renderIntake));
}

async function main() {
  const [report, seam] = await Promise.all([
    fetch('data/report.json').then((r) => r.json()),
    fetch('data/source_seam.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  REPORT = report; PROFILE = report.profile; SOURCE_SEAM = seam;
  renderRegister();
  fillFields();
  renderMethod();
  wireIntake();
  document.documentElement.dataset.ready = '1';
}
main();
