import {createHash} from 'node:crypto';
import {sampleRate, selectSource} from './sources.js';

const twopi = 2 * Math.PI;
const buffers = new Map();

function tone(hz, t) {
  return Math.sin(hz * twopi * t);
}

function strike(t, at, f) {
  const dt = t - at;
  if (dt < 0) return 0;
  const envelope = Math.min(1, dt * 420) * Math.exp(-dt * 5);
  return envelope * (.65 * tone(f, dt) + .27 * tone(f * 2.37, dt));
}

function breath(t, from, until, hz) {
  const length = until - from;
  const elapsed = t - from;
  if (elapsed < 0 || elapsed > length) return 0;
  const gain = Math.min(1, elapsed * 24, (length - elapsed) * 28);
  const phase = elapsed + .0019 * tone(4.2, elapsed);
  return gain * (.49 * tone(hz, phase) + .16 * tone(hz * 2, phase));
}

function footfall(t, at, noise, gain) {
  const dt = t - at;
  if (dt < 0 || dt > .25) return 0;
  return gain * Math.min(1, dt * 190) * Math.exp(-dt * 22) * (.63 * tone(121, dt) + .3 * noise);
}

function samples(source) {
  const result = new Int16Array(source.frames);
  let seed = 17891;
  for (let frame = 0; frame < result.length; frame++) {
    const t = frame / sampleRate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    let value;
    switch (source.shape) {
      case 'strike':
        value = strike(t, 0, 454) + strike(t, 1.1, 548) * .86 + strike(t, 2.1, 454) * .36;
        break;
      case 'breath':
        value = breath(t, .06, .81, 453) + breath(t, 1.26, 2.31, 510);
        break;
      case 'wing': {
        const swell = .5 + .5 * tone(1.27, t - .25);
        value = (tone(474, t + .005 * tone(8, t)) * .47 + tone(574, t) * .36 + noise * .12) * swell;
        break;
      }
      default:
        value = footfall(t, .01, noise, .86) + footfall(t, .59, noise, .68)
          + footfall(t, 1.16, noise, .59) + footfall(t, 1.72, noise, .45) + footfall(t, 2.19, noise, .36);
    }
    const edge = Math.min(1, (result.length - 1 - frame) / 220);
    result[frame] = Math.round(Math.max(-.98, Math.min(.98, value * edge)) * 32767);
  }
  return result;
}

export function readSamples(id) {
  const source = selectSource(id);
  if (!source) return null;
  if (!buffers.has(id)) buffers.set(id, samples(source));
  return buffers.get(id);
}

export function wav(id) {
  const pcm = readSamples(id);
  if (!pcm) return null;
  const result = Buffer.alloc(44 + pcm.length * 2);
  result.write('RIFF', 0);
  result.writeUInt32LE(result.length - 8, 4);
  result.write('WAVEfmt ', 8);
  result.writeUInt32LE(16, 16);
  result.writeUInt16LE(1, 20);
  result.writeUInt16LE(1, 22);
  result.writeUInt32LE(sampleRate, 24);
  result.writeUInt32LE(sampleRate * 2, 28);
  result.writeUInt16LE(2, 32);
  result.writeUInt16LE(16, 34);
  result.write('data', 36);
  result.writeUInt32LE(pcm.length * 2, 40);
  for (let frame = 0; frame < pcm.length; frame++) result.writeInt16LE(pcm[frame], 44 + frame * 2);
  return result;
}

export function readPcm(id, from, frames) {
  const pcm = readSamples(id);
  if (!pcm) return null;
  return Buffer.from(pcm.buffer, pcm.byteOffset + from * 2, frames * 2);
}

export function waveform(id, slots) {
  const pcm = readSamples(id);
  if (!pcm) return null;
  return Array.from({length: slots}, (_, i) => {
    const from = Math.floor(i * pcm.length / slots);
    const until = Math.floor((i + 1) * pcm.length / slots);
    let low = 0;
    let high = 0;
    for (let frame = from; frame < until; frame++) {
      low = Math.min(low, pcm[frame]);
      high = Math.max(high, pcm[frame]);
    }
    return [low, high];
  });
}

export function signature(id) {
  const data = wav(id);
  return data ? createHash('sha256').update(data).digest('hex') : null;
}
