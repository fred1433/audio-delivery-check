# audio-delivery-check

Measures a folder of game sound files against a delivery profile before anyone listens to them. What can be corrected without touching the sound is corrected, then measured again. Everything else goes back to the vendor with the reason and the number, one line per file.

- The measuring core is plain JavaScript with no dependencies (`src/`). It runs in Node and in the browser.
- ffmpeg decodes non-WAV files and applies the corrections. In the tests it is also an independent reference for every loudness and true-peak figure.
- One command writes `report.json`, `report.csv` and the corrected files.

```sh
git clone https://github.com/fred1433/audio-delivery-check
cd audio-delivery-check
node bin/audio-delivery-check.js demo/delivery --profile profile.yaml --manifest demo/manifest.csv
```

Needs Node 20 or later and `ffmpeg` / `ffprobe` on the PATH. Output on the demonstration delivery:

```
14 received, 6 passed, 3 fixed, 5 returned, 1 missing of 14 expected; 3 marked to listen
```

## Usage

```
audio-delivery-check <folder> --profile profile.yaml [--manifest manifest.csv] [--out DIR] [--no-fix] [--provenance FILE.json]
```

- `--manifest`: a CSV with the columns `file,category,loop`. Names are compared with it: missing, misnamed (same name apart from case and spacing), unexpected. Without it, the names are not checked and no category rule applies.
- `--out`: where the reports and `fixed/` go (default `./checked`).
- `--no-fix`: measure and report only.
- `--provenance`: a JSON object keyed by file name, copied into each file's entry in the report.

Exit codes: 0 when the run completed (returned files are not an error), 2 for a usage error, 3 when ffmpeg is missing.

## Three outcomes per file

| State | Meaning |
|---|---|
| `Passed` | Measured within the profile. |
| `Fixed` | Corrected by the command, then measured again within the profile. The corrected file is in `fixed/`. |
| `Returned` | Sent back with the measurement. A line ready to paste to the vendor is in `vendor_line`. |

`Listen` is a separate mark. It goes on what no measurement can settle: every loop seam, and quiet tails that are kept. "Checked" is not a judgement of the sound.

### What is corrected

Only what leaves the sound's intent alone:

- container, sample rate above 48 kHz, and bit depth, to WAV 48 kHz 24-bit. TPDF dither is added only when samples were processed; 16 to 24 bit and an identical-channel fold are lossless.
- silence before the sound: trimmed to 3 ms before the onset, with a 3 ms fade-in over those 3 ms. Never on a loop, because that would change its length.
- true peak above the limit: one linear gain change to -1.2 dBTP. Never a limiter.
- two identical channels in a mono category: folded to mono without loss.

After a correction the file is measured again. The samples outside the trimmed head are then compared with the original times the stated gain (`integrity` in the report; at most about 1.5 LSB at 24 bit, from the dither).

### What is returned

Stereo that is really stereo in a mono category (a downmix could cancel phase), clipping already in the file, DC offset, a first or last sample far from zero, a loop seam that jumps, a sample rate below 48 kHz (upsampling adds nothing), loudness outside the category tolerance, and a name the manifest does not know.

## The profile

`profile.yaml` is a default mobile delivery profile. Every value in it is a demonstration setting, not a published standard; change it to match the delivery you receive. Categories (`sfx`, `ui`, `voice`, `music`, `ambience`) set the channel count, the loudness value compared and the tolerance.

## Measurements and their limits

- **Loudness** (ITU-R BS.1770-4, EBU R128): K-weighting, 400 ms (momentary) and 3 s (short-term) windows ending every 100 ms. For the max momentary and max short-term values, the file is followed by silence as long as the window, so that a sound shorter than the window is still measured.
- **Integrated loudness** is gated, and it is reported only for files of at least 3 s. Shorter files show `too short to integrate`; a plain integrated reading on a 250 ms sound returns the -70 LUFS floor, which means nothing.
- **Consistency** is judged inside each category, as the distance from the median of the lot. Short sounds are compared on max momentary, music and ambience on integrated. A file with two identical channels is compared on its mono value, 3.01 LU lower. A single file has no lot to compare with.
- **True peak**: 4x oversampling (48-tap-per-phase windowed sinc). The sample peak is reported separately.
- **Mono** is measured as one channel, as ffmpeg's `ebur128` does by default (no dual-mono +3 dB).
- **Head and tail**: the sound starts at the first sample above -60 dBFS. A tail under -70 dBFS is reported and never cut; past 100 ms it is marked Listen, because it may be the end of a decay.
- **Loop seam**: the step and the second difference across the loop point, each compared with the RMS of the same quantity in the 50 ms on either side, plus the level of the last 50 ms against the first 50 ms. A clean number does not prove a musical join, so every loop is marked Listen.
- A WAV that measures clean can still change when an engine imports it (compression, sample rate, channels). Nothing here is measured inside an engine.

## The demonstration delivery

`demo/delivery/` holds 14 files built from CC0 sources (see [CREDITS.md](CREDITS.md)) by `node demo/build-delivery.mjs`. The script decodes the sources, takes one channel of identical-channel sources, resamples 44.1 kHz sources to 48 kHz and matches levels, then adds these defects on purpose:

| File | Defect added on purpose | Expected result |
|---|---|---|
| `metal_clang.wav` | 80 ms of digital silence before the sound | Fixed: head trimmed |
| `footstep_stone_01.wav` | level set so the true peak is -0.4 dBTP | Fixed: gain change |
| `shield_hit.wav` | 16-bit stereo, both channels identical | Fixed: folded to mono, 24-bit |
| `Door Knock.wav` | manifest expects `door_knock.wav` | Returned: rename |
| `impact_wood_heavy_take2.wav` | not in the manifest | Returned |
| `hearth_loop.wav` | loop end cut short: a click at the seam | Returned, Listen |
| `door_close.wav` | in the manifest, never delivered | Missing |

These are real properties of the sources, not added defects. `coins_pouch.ogg` is delivered exactly as published (Ogg Vorbis, true stereo, true peak +1.0 dBTP) and is returned. `ui_notify.wav` stays at the source rate of 44.1 kHz and is returned. `plank_drop.wav` and `pickaxe_stone.wav` have quiet decays that are kept and marked Listen.

## Tests

```sh
npm run demo   # writes demo/checked/
npm test
```

`test/parity.test.js` measures every delivered and corrected file with the JS core and with ffmpeg's `ebur128` filter. They must agree within 0.2 dB for true peak and within 0.2 LU for loudness. The other tests cover:

- the 250 ms sine;
- WAV headers: 16-bit 44.1 kHz, 24-bit 48 kHz stereo, 32-bit float, and a file that is not a WAV;
- the expected state of each demo file;
- the sample comparison after correction;
- the clean seam of the source loop;
- the command-line errors.

## The page

`web/` is a static page that renders `demo/checked/report.json`. Its "check a file" box runs the same `src/` code on a WAV in the browser, and nothing is uploaded.

```sh
npm run demo && node web/build.mjs
python3 -m http.server --bind 127.0.0.1 8000 --directory web
```

## Licence

Code: MIT ([LICENSE](LICENSE)). Sounds: CC0, from their authors ([CREDITS.md](CREDITS.md)).
