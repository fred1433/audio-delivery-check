// Builds the demonstration delivery in demo/delivery/ from the CC0 sources in demo/sources/.
// Every change made here is listed in demo/provenance.json; the defects are injected on purpose
// and labelled as such, so the checker has something real to find.
//
//   node demo/build-delivery.mjs
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync, mkdtempSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { parseWav, writeWavPcm } from '../src/wav.js';
import { measure, truePeak, toDb } from '../src/measure.js';
import { parseProfileYaml } from '../src/profile.js';
import { cleanLoop48k, RESAMPLE } from './source-loop.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = join(here, 'sources');
const OUT = join(here, 'delivery');
const P = parseProfileYaml(readFileSync(join(here, '..', 'profile.yaml'), 'utf8'));
const TARGET = { sfx: -28, ui: -16 }; // max momentary each file is level-matched to (LUFS)

const PACKS = {
  'kenney-impact-sounds': { title: 'Impact Sounds (1.0)', url: 'https://kenney.nl/assets/impact-sounds', author: 'Kenney (kenney.nl)' },
  'kenney-interface-sounds': { title: 'Interface Sounds (1.0)', url: 'https://kenney.nl/assets/interface-sounds', author: 'Kenney (kenney.nl)' },
  'kenney-rpg-audio': { title: 'RPG Audio', url: 'https://kenney.nl/assets/rpg-audio', author: 'Kenney (kenney.nl)' },
  'opengameart-fireplace-loop': { title: 'Fireplace Sound loop', url: 'https://opengameart.org/content/fireplace-sound-loop', author: 'PagDev (OpenGameArt.org)' },
};

const ITEMS = [
  { out: 'metal_clang.wav', src: 'kenney-impact-sounds/impactMetal_light_000.ogg', cat: 'sfx', headSilenceMs: 80,
    defect: '80 ms of digital silence added before the sound.' },
  { out: 'footstep_stone_01.wav', src: 'kenney-impact-sounds/footstep_concrete_000.ogg', cat: 'sfx', level: -29,
    defect: null, note: 'Nothing added: the source file as published ends on a constant offset, a DC step. Level matched 1 LU under the lot so that its true peak stays under -1 dBTP.' },
  { out: 'footstep_carpet_01.wav', src: 'kenney-impact-sounds/footstep_carpet_000.ogg', cat: 'sfx',
    peakAt: -0.4, defect: 'True peak above -1 dBTP: level set so that its sharp transient peaks at -0.4 dBTP.' },
  { out: 'impact_wood_light.wav', src: 'kenney-impact-sounds/impactWood_light_000.ogg', cat: 'sfx' },
  { out: 'shield_hit.wav', src: 'kenney-impact-sounds/impactPlate_light_003.ogg', cat: 'sfx', dualMono16: true,
    defect: 'Delivered as 16-bit stereo with two identical channels.' },
  { out: 'bell_heavy.wav', src: 'kenney-impact-sounds/impactBell_heavy_000.ogg', cat: 'sfx' },
  { out: 'pickaxe_stone.wav', src: 'kenney-impact-sounds/impactMining_000.ogg', cat: 'sfx' },
  { out: 'plank_drop.wav', src: 'kenney-impact-sounds/impactPlank_medium_001.ogg', cat: 'sfx' },
  { out: 'Door Knock.wav', src: 'kenney-impact-sounds/impactWood_medium_000.ogg', cat: 'sfx',
    defect: 'Named "Door Knock.wav" where the manifest expects door_knock.wav.' },
  { out: 'impact_wood_light_take2.wav', src: 'kenney-impact-sounds/impactWood_light_002.ogg', cat: 'sfx',
    defect: 'A file nobody asked for: not in the manifest.' },
  { out: 'coins_pouch.ogg', src: 'kenney-rpg-audio/handleCoins.ogg', copy: true,
    defect: null, note: 'Delivered exactly as published: Ogg Vorbis, 48 kHz, stereo.' },
  { out: 'ui_confirm.wav', src: 'kenney-interface-sounds/confirmation_001.ogg', cat: 'ui' },
  { out: 'ui_toggle.wav', src: 'kenney-interface-sounds/toggle_002.ogg', cat: 'ui' },
  { out: 'ui_notify.wav', src: 'kenney-interface-sounds/question_004.ogg', cat: 'ui', keepRate: true,
    defect: null, note: 'Kept at the source rate, 44.1 kHz.' },
  { out: 'hearth_loop.wav', src: 'opengameart-fireplace-loop/fire.wav', cat: 'ambience', loop: true,
    defect: 'Loop end cut short, so the last sample no longer meets the first: a click at the seam.' },
];

function ffmpegF32(src, filters, dir, name) {
  const out = join(dir, name);
  const args = ['-v', 'error', '-y', '-i', src];
  if (filters.length) args.push('-af', filters.join(','));
  args.push('-c:a', 'pcm_f32le', out);
  execFileSync('ffmpeg', args);
  return parseWav(readFileSync(out));
}

const scale = (channels, db) => { const g = Math.pow(10, db / 20); return channels.map((x) => x.map((v) => v * g)); };

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'adc-build-'));
const provenance = {};
let seed = 11;

for (const it of ITEMS) {
  const pack = it.src.split('/')[0];
  const srcPath = join(SRC, it.src);
  const steps = [];
  if (it.copy) {
    copyFileSync(srcPath, join(OUT, it.out));
    steps.push('none: copied byte for byte');
  } else if (it.loop) {
    // Resample the loop as a circle (wrap-around padding) so the 48 kHz version still loops cleanly.
    const L = cleanLoop48k(srcPath);
    const clean = L.channelData, n48 = L.frames;
    steps.push(`resampled ${L.sourceRate} Hz to 48 kHz as a circle (wrap-around padding), ${L.sourceFrames} to ${n48} frames`);
    // Injected defect: cut the end between 10 and 300 ms early, where the jump to the first sample is largest.
    let best = 0, cut = 480;
    for (let k = 480; k <= 14400; k++) {
      const j = Math.max(...clean.map((x) => Math.abs(x[n48 - k - 1] - x[0])));
      if (j > best) { best = j; cut = k; }
    }
    const defective = clean.map((x) => x.slice(0, n48 - cut));
    steps.push(`injected: last ${cut} frames (${(cut / 48).toFixed(1)} ms) removed`);
    writeFileSync(join(OUT, it.out), writeWavPcm(defective, 48000, { bitDepth: 24, dither: true, seed: seed++ }));
    steps.push('written as 24-bit WAV with TPDF dither');
  } else {
    const srcCh = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=channels', '-of', 'csv=p=0', srcPath], { encoding: 'utf8' }).trim());
    const filters = [];
    if (srcCh === 2) {
      const lr = ffmpegF32(srcPath, [], tmp, 'probe.wav');
      if (!lr.channelData[0].every((v, i) => v === lr.channelData[1][i])) throw new Error(`${it.src}: channels differ`);
      filters.push('pan=mono|c0=c0');
      steps.push('decoded; left channel kept (the two source channels are identical)');
    } else {
      steps.push('decoded (mono source)');
    }
    if (!it.keepRate) { filters.push(RESAMPLE); steps.push('resampled 44.1 kHz to 48 kHz'); }
    const a = ffmpegF32(srcPath, filters, tmp, 'step.wav');
    const m = measure(a, P);
    const target = it.level ?? TARGET[it.cat];
    let gain = target - m.max_momentary_lufs;
    if (it.peakAt !== undefined) {
      gain = it.peakAt - toDb(truePeak(a.channelData).peak);
      steps.push(`injected: gain ${gain.toFixed(2)} dB, so the true peak lands at ${it.peakAt} dBTP`);
    } else {
      steps.push(`gain ${gain.toFixed(2)} dB to a max momentary of ${target} LUFS (level-matched with the rest of the lot)`);
    }
    let data = scale(a.channelData, gain);
    if (it.headSilenceMs) {
      const z = Math.round((it.headSilenceMs / 1000) * 48000);
      data = data.map((x) => { const y = new Float32Array(x.length + z); y.set(x, z); return y; });
      steps.push(`injected: ${it.headSilenceMs} ms of digital silence prepended`);
    }
    if (it.dualMono16) {
      // dither once, then copy the same samples to both channels so they stay identical
      const q = writeWavPcm(data, a.sampleRate, { bitDepth: 16, dither: true, seed: seed++ });
      const mono16 = parseWav(q).channelData[0];
      writeFileSync(join(OUT, it.out), writeWavPcm([mono16, mono16], a.sampleRate, { bitDepth: 16, dither: false }));
      steps.push('injected: written as 16-bit stereo, the same dithered samples in both channels');
    } else {
      writeFileSync(join(OUT, it.out), writeWavPcm(data, a.sampleRate, { bitDepth: 24, dither: true, seed: seed++ }));
      steps.push('written as 24-bit WAV with TPDF dither');
    }
    const tp = toDb(truePeak(data).peak);
    steps.push(`true peak after these steps: ${tp.toFixed(2)} dBTP`);
  }
  provenance[it.out] = {
    source: PACKS[pack].title,
    source_file: it.src.split('/')[1],
    url: PACKS[pack].url,
    author: PACKS[pack].author,
    license: 'CC0 1.0 Universal (public domain dedication)',
    license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
    redistribution: 'yes',
    transformations: steps,
    injected_defect: it.defect ?? null,
    note: it.note ?? null,
  };
}
rmSync(tmp, { recursive: true, force: true });
writeFileSync(join(here, 'provenance.json'), JSON.stringify(provenance, null, 1) + '\n');

// CREDITS.md, from the same provenance table
const lic = '[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)';
let md = '# Credits\n\nEvery sound in `demo/` is CC0 1.0 (public domain dedication): free to use, change and redistribute, commercially or not. Credit is not required; it is given here anyway. The sources in `demo/sources/` are the files as downloaded, with each pack\'s licence file. `demo/delivery/` is built from them by `node demo/build-delivery.mjs`; every step and every defect added on purpose is listed below and in `demo/provenance.json`.\n\n';
md += '| Delivered file | Source | Author | Licence | Redistribution |\n|---|---|---|---|---|\n';
for (const [file, p] of Object.entries(provenance)) md += `| ${file} | [${p.source}](${p.url}), ${p.source_file} | ${p.author} | ${lic} | ${p.redistribution} |\n`;
md += '\n## What was done to each file\n';
for (const [file, p] of Object.entries(provenance)) {
  md += `\n### ${file}\n\n${p.transformations.map((t) => `- ${t}`).join('\n')}\n`;
  if (p.note) md += `- ${p.note}\n`;
  if (p.injected_defect) md += `- Defect added on purpose: ${p.injected_defect}\n`;
}
writeFileSync(join(here, '..', 'CREDITS.md'), md);
console.log(`built ${readdirSync(OUT).length} files in demo/delivery`);
