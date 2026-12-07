// WAV reading and writing, no dependencies. Runs in Node and in the browser.
// The header is read directly so that sample rate, bit depth and channel count
// are the file's own values (decodeAudioData would resample to the context rate).

const KSDATAFORMAT_PCM = 1;
const KSDATAFORMAT_FLOAT = 3;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

export class WavError extends Error {}

function ascii(view, offset, length) {
  let s = '';
  for (let i = 0; i < length; i++) s += String.fromCharCode(view.getUint8(offset + i));
  return s;
}

/**
 * Parse a RIFF/WAVE file.
 * @param {ArrayBuffer|Uint8Array} input
 * @returns {{sampleRate:number, channels:number, bitDepth:number, sampleFormat:'pcm'|'float',
 *   frames:number, channelData:Float32Array[], container:'wav'}}
 */
export function parseWav(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 12) throw new WavError('This file is too small to be a WAV file.');
  const riff = ascii(view, 0, 4);
  const wave = ascii(view, 8, 4);
  if (riff === 'RF64' || riff === 'BW64') throw new WavError('RF64 (WAV over 4 GB) is not supported here.');
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new WavError('This is not a WAV file: it has no RIFF/WAVE header.');
  }
  let offset = 12;
  let fmt = null;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= bytes.byteLength) {
    const id = ascii(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      let tag = view.getUint16(body, true);
      const channels = view.getUint16(body + 2, true);
      const sampleRate = view.getUint32(body + 4, true);
      const blockAlign = view.getUint16(body + 12, true);
      const bitDepth = view.getUint16(body + 14, true);
      let validBits = bitDepth;
      if (tag === WAVE_FORMAT_EXTENSIBLE && size >= 40) {
        validBits = view.getUint16(body + 18, true) || bitDepth;
        tag = view.getUint16(body + 24, true); // first two bytes of the sub-format GUID
      }
      fmt = { tag, channels, sampleRate, blockAlign, bitDepth, validBits };
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = Math.min(size, bytes.byteLength - body);
      if (fmt) break;
    }
    offset = body + size + (size % 2);
  }
  if (!fmt) throw new WavError('This WAV file has no format chunk.');
  if (dataOffset < 0) throw new WavError('This WAV file has no audio data chunk.');
  const { tag, channels, sampleRate, blockAlign, bitDepth } = fmt;
  if (channels < 1 || channels > 8) throw new WavError(`Unsupported channel count: ${channels}.`);
  let sampleFormat;
  if (tag === KSDATAFORMAT_PCM && [8, 16, 24, 32].includes(bitDepth)) sampleFormat = 'pcm';
  else if (tag === KSDATAFORMAT_FLOAT && (bitDepth === 32 || bitDepth === 64)) sampleFormat = 'float';
  else throw new WavError(`Unsupported WAV encoding (format tag ${tag}, ${bitDepth} bit). PCM and float are supported.`);

  const bytesPerSample = bitDepth / 8;
  const stride = blockAlign || bytesPerSample * channels;
  const frames = Math.floor(dataSize / stride);
  const channelData = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let f = 0; f < frames; f++) {
    const base = dataOffset + f * stride;
    for (let c = 0; c < channels; c++) {
      const p = base + c * bytesPerSample;
      let v;
      if (sampleFormat === 'float') {
        v = bitDepth === 32 ? view.getFloat32(p, true) : view.getFloat64(p, true);
      } else if (bitDepth === 16) {
        v = view.getInt16(p, true) / 32768;
      } else if (bitDepth === 24) {
        let i = view.getUint8(p) | (view.getUint8(p + 1) << 8) | (view.getUint8(p + 2) << 16);
        if (i & 0x800000) i -= 0x1000000;
        v = i / 8388608;
      } else if (bitDepth === 32) {
        v = view.getInt32(p, true) / 2147483648;
      } else {
        v = (view.getUint8(p) - 128) / 128;
      }
      channelData[c][f] = v;
    }
  }
  return { sampleRate, channels, bitDepth, sampleFormat, frames, channelData, container: 'wav' };
}

// Small deterministic generator so that dithered output is reproducible.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Write 24-bit PCM WAV. With dither, TPDF noise of one LSB peak is added before rounding;
 * without it, values are rounded (exact for sources that already were 16 or 24 bit).
 */
export function writeWav24(channelData, sampleRate, opts = {}) {
  return writeWavPcm(channelData, sampleRate, { ...opts, bitDepth: 24 });
}

/** Write 16- or 24-bit PCM WAV (16 bit is used only to build test deliveries). */
export function writeWavPcm(channelData, sampleRate, { bitDepth = 24, dither = false, seed = 1 } = {}) {
  const channels = channelData.length;
  const frames = channelData[0].length;
  const bps = bitDepth / 8;
  const full = bitDepth === 24 ? 8388608 : 32768;
  const dataSize = frames * channels * bps;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); view.setUint32(4, 36 + dataSize, true); w(8, 'WAVE');
  w(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, channels, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bps, true); view.setUint16(32, channels * bps, true);
  view.setUint16(34, bitDepth, true);
  w(36, 'data'); view.setUint32(40, dataSize, true);
  const rand = mulberry32(seed);
  let p = 44;
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < channels; c++) {
      let x = channelData[c][f] * full;
      if (dither) x += rand() - rand();
      let i = Math.round(x);
      if (i > full - 1) i = full - 1;
      if (i < -full) i = -full;
      if (bitDepth === 24) {
        view.setUint8(p, i & 0xff); view.setUint8(p + 1, (i >> 8) & 0xff); view.setUint8(p + 2, (i >> 16) & 0xff);
      } else {
        view.setInt16(p, i, true);
      }
      p += bps;
    }
  }
  return new Uint8Array(buf);
}
