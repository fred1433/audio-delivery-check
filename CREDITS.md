# Credits

Every sound in `demo/` is CC0 1.0 (public domain dedication): free to use, change and redistribute, commercially or not. Credit is not required; it is given here anyway. The sources in `demo/sources/` are the files as downloaded, with each pack's licence file. `demo/delivery/` is built from them by `node demo/build-delivery.mjs`; every step and every defect added on purpose is listed below and in `demo/provenance.json`.

| Delivered file | Source | Author | Licence | Redistribution |
|---|---|---|---|---|
| impact_wood_heavy.wav | [Impact Sounds (1.0)](https://kenney.nl/assets/impact-sounds), impactWood_heavy_000.ogg | Kenney (kenney.nl) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | yes |
| pickaxe_stone.wav | [Impact Sounds (1.0)](https://kenney.nl/assets/impact-sounds), impactMining_000.ogg | Kenney (kenney.nl) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | yes |
| bell_heavy.wav | [Impact Sounds (1.0)](https://kenney.nl/assets/impact-sounds), impactBell_heavy_000.ogg | Kenney (kenney.nl) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | yes |
| plank_drop.wav | [Impact Sounds (1.0)](https://kenney.nl/assets/impact-sounds), impactPlank_medium_001.ogg | Kenney (kenney.nl) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | yes |
| footstep_stone_01.wav | [Impact Sounds (1.0)](https://kenney.nl/assets/impact-sounds), footstep_concrete_000.ogg | Kenney (kenney.nl) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | yes |
| metal_clang.wav | [Impact Sounds (1.0)](https://kenney.nl/assets/impact-sounds), impactMetal_medium_000.ogg | Kenney (kenney.nl) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | yes |
| shield_hit.wav | [Impact Sounds (1.0)](https://kenney.nl/assets/impact-sounds), impactPlate_light_003.ogg | Kenney (kenney.nl) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | yes |
| Door Knock.wav | [Impact Sounds (1.0)](https://kenney.nl/assets/impact-sounds), impactWood_medium_000.ogg | Kenney (kenney.nl) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | yes |
| impact_wood_heavy_take2.wav | [Impact Sounds (1.0)](https://kenney.nl/assets/impact-sounds), impactWood_heavy_003.ogg | Kenney (kenney.nl) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | yes |
| coins_pouch.ogg | [RPG Audio](https://kenney.nl/assets/rpg-audio), handleCoins.ogg | Kenney Vleugels (kenney.nl) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | yes |
| ui_confirm.wav | [Interface Sounds (1.0)](https://kenney.nl/assets/interface-sounds), confirmation_001.ogg | Kenney (kenney.nl) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | yes |
| ui_toggle.wav | [Interface Sounds (1.0)](https://kenney.nl/assets/interface-sounds), toggle_002.ogg | Kenney (kenney.nl) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | yes |
| ui_notify.wav | [Interface Sounds (1.0)](https://kenney.nl/assets/interface-sounds), question_004.ogg | Kenney (kenney.nl) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | yes |
| hearth_loop.wav | [Fireplace Sound loop](https://opengameart.org/content/fireplace-sound-loop), fire.wav | PagDev (OpenGameArt.org) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | yes |

## What was done to each file

### impact_wood_heavy.wav

- decoded; left channel kept (the two source channels are identical)
- resampled 44.1 kHz to 48 kHz
- gain -4.53 dB to a max momentary of -28 LUFS (level-matched with the rest of the lot)
- written as 24-bit WAV with TPDF dither
- true peak after these steps: -5.47 dBTP

### pickaxe_stone.wav

- decoded; left channel kept (the two source channels are identical)
- resampled 44.1 kHz to 48 kHz
- gain -8.75 dB to a max momentary of -28 LUFS (level-matched with the rest of the lot)
- written as 24-bit WAV with TPDF dither
- true peak after these steps: -9.80 dBTP

### bell_heavy.wav

- decoded; left channel kept (the two source channels are identical)
- resampled 44.1 kHz to 48 kHz
- gain -6.21 dB to a max momentary of -28 LUFS (level-matched with the rest of the lot)
- written as 24-bit WAV with TPDF dither
- true peak after these steps: -7.35 dBTP

### plank_drop.wav

- decoded; left channel kept (the two source channels are identical)
- resampled 44.1 kHz to 48 kHz
- gain -8.65 dB to a max momentary of -28 LUFS (level-matched with the rest of the lot)
- written as 24-bit WAV with TPDF dither
- true peak after these steps: -9.66 dBTP

### footstep_stone_01.wav

- decoded; left channel kept (the two source channels are identical)
- resampled 44.1 kHz to 48 kHz
- injected: gain 0.52 dB, so the true peak lands at -0.4 dBTP
- written as 24-bit WAV with TPDF dither
- true peak after these steps: -0.40 dBTP
- Defect added on purpose: True peak above -1 dBTP: level set so that its sharp transient peaks at -0.4 dBTP.

### metal_clang.wav

- decoded; left channel kept (the two source channels are identical)
- resampled 44.1 kHz to 48 kHz
- gain -4.95 dB to a max momentary of -28 LUFS (level-matched with the rest of the lot)
- injected: 80 ms of digital silence prepended
- written as 24-bit WAV with TPDF dither
- true peak after these steps: -6.11 dBTP
- Defect added on purpose: 80 ms of digital silence added before the sound.

### shield_hit.wav

- decoded; left channel kept (the two source channels are identical)
- resampled 44.1 kHz to 48 kHz
- gain -4.83 dB to a max momentary of -28 LUFS (level-matched with the rest of the lot)
- injected: written as 16-bit stereo, the same dithered samples in both channels
- true peak after these steps: -5.88 dBTP
- Defect added on purpose: Delivered as 16-bit stereo with two identical channels.

### Door Knock.wav

- decoded; left channel kept (the two source channels are identical)
- resampled 44.1 kHz to 48 kHz
- gain -3.18 dB to a max momentary of -28 LUFS (level-matched with the rest of the lot)
- written as 24-bit WAV with TPDF dither
- true peak after these steps: -4.21 dBTP
- Defect added on purpose: Named "Door Knock.wav" where the manifest expects door_knock.wav.

### impact_wood_heavy_take2.wav

- decoded; left channel kept (the two source channels are identical)
- resampled 44.1 kHz to 48 kHz
- gain -4.25 dB to a max momentary of -28 LUFS (level-matched with the rest of the lot)
- written as 24-bit WAV with TPDF dither
- true peak after these steps: -5.17 dBTP
- Defect added on purpose: A file nobody asked for: not in the manifest.

### coins_pouch.ogg

- none: copied byte for byte
- Delivered exactly as published: Ogg Vorbis, 48 kHz, stereo.

### ui_confirm.wav

- decoded (mono source)
- resampled 44.1 kHz to 48 kHz
- gain -2.67 dB to a max momentary of -16 LUFS (level-matched with the rest of the lot)
- written as 24-bit WAV with TPDF dither
- true peak after these steps: -3.60 dBTP

### ui_toggle.wav

- decoded (mono source)
- resampled 44.1 kHz to 48 kHz
- gain -1.89 dB to a max momentary of -16 LUFS (level-matched with the rest of the lot)
- written as 24-bit WAV with TPDF dither
- true peak after these steps: -2.81 dBTP

### ui_notify.wav

- decoded (mono source)
- gain -4.50 dB to a max momentary of -16 LUFS (level-matched with the rest of the lot)
- written as 24-bit WAV with TPDF dither
- true peak after these steps: -5.44 dBTP
- Kept at the source rate, 44.1 kHz.

### hearth_loop.wav

- resampled 44100 Hz to 48 kHz as a circle (wrap-around padding), 1290522 to 1404650 frames
- injected: last 11365 frames (236.8 ms) removed
- written as 24-bit WAV with TPDF dither
- Defect added on purpose: Loop end cut short, so the last sample no longer meets the first: a click at the seam.

