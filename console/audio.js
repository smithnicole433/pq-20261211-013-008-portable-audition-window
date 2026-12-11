import {request, soundUrl} from './api.js';
import {stemsAt} from '../programme/schedule.js';

function dataView(bytes) {
  return new DataView(bytes);
}

function checkWave(bytes, track, rate) {
  const view = dataView(bytes);
  const riff = view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57415645;
  if (!riff || bytes.byteLength !== 44 + track.frames * 2 ||
      view.getUint16(20, true) !== 1 || view.getUint16(22, true) !== 1 ||
      view.getUint32(24, true) !== rate || view.getUint16(34, true) !== 16) {
    throw new Error('声纹尺寸与展项设置不一致');
  }
  return view;
}

async function digest(bytes) {
  const values = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(values, unit => unit.toString(16).padStart(2, '0')).join('');
}

async function load(track, rate, signal) {
  const response = await request(soundUrl(track), {signal});
  const bytes = await response.arrayBuffer();
  const given = await digest(bytes);
  if (given !== track.digest) throw new Error('收到的声纹与工作版不一致');
  const view = checkWave(bytes, track, rate);
  const pcm = new Float32Array(track.frames);
  for (let i = 0; i < pcm.length; i++) pcm[i] = view.getInt16(44 + i * 2, true) / 32768;
  return {track, pcm, digest: given};
}

export async function ready(plan, signal) {
  return Promise.all(plan.tracks.map(track => load(track, plan.sampleRate, signal)));
}

export function cueNodes(context, assets, origin, startAt, rate) {
  const bus = context.createChannelMerger(2);
  bus.connect(context.destination);
  const sounding = [];
  const locations = stemsAt(assets.map(asset => asset.track), startAt, Infinity);
  for (const {track, cursor, sourceFrame} of locations) {
    const {pcm} = assets.find(asset => asset.track.id === track.id);
    const source = context.createBufferSource();
    const native = context.createBuffer(1, pcm.length, rate);
    native.copyToChannel(pcm, 0);
    source.buffer = native;
    for (let side = 0; side < track.gains.length; side++) {
      const gain = context.createGain();
      gain.gain.value = track.gains[side];
      source.connect(gain).connect(bus, 0, side);
    }
    source.start(origin + cursor / rate, sourceFrame / rate);
    sounding.push(source);
  }
  return {sounding, disconnect: () => bus.disconnect()};
}

export async function measure(plan, assets) {
  const context = new OfflineAudioContext(2, plan.frames, plan.sampleRate);
  cueNodes(context, assets, 0, 0, plan.sampleRate);
  const data = await context.startRendering();
  const peaks = Array.from({length: data.numberOfChannels}, (_, side) => {
    let maximum = 0;
    for (const i of data.getChannelData(side)) maximum = Math.max(maximum, Math.abs(i));
    return maximum;
  });
  return {fingerprint: plan.fingerprint, frames: data.length, peaks, digests: assets.map(asset => asset.digest)};
}

function tickAt(context, origin, frame, rate, limit) {
  const started = Math.max(0, context.currentTime - origin);
  return Math.min(limit, frame + Math.floor(started * rate));
}

export function player(plan, hooks) {
  const lifetime = new AbortController();
  const signal = AbortSignal.any([hooks.signal, lifetime.signal]);
  let audio = null;
  let current = null;
  let file;
  let cursor = 0;
  let token = 0;
  let job;
  let heard;

  function cancel(keepPosition) {
    token++;
    cancelAnimationFrame(job);
    if (current) {
      if (keepPosition) cursor = current.position();
      for (const source of current.sounding) source.stop();
      current.disconnect();
      current = null;
    }
  }

  async function play(from = cursor) {
    cancel(false);
    const mine = token;
    const startAt = from >= plan.frames ? 0 : from;
    try {
      hooks.state('正在准备声纹…', false);
      if (!audio) audio = new AudioContext({sampleRate: plan.sampleRate});
      await audio.resume();
      file ??= ready(plan, signal).catch(error => {
        file = null;
        throw error;
      });
      const assets = await file;
      if (token !== mine || signal.aborted) return;
      const heardRender = measure(plan, assets);
      heardRender.catch(() => {});
      const origin = audio.currentTime + .055;
      const graph = cueNodes(audio, assets, origin, startAt, plan.sampleRate);
      const position = () => tickAt(audio, origin, startAt, plan.sampleRate, plan.frames);
      current = {...graph, position};
      hooks.state('正在播放', true);
      function update() {
        if (mine !== token || signal.aborted) return;
        cursor = position();
        hooks.time(cursor);
        if (cursor < plan.frames) {
          job = requestAnimationFrame(update);
          return;
        }
        current.disconnect();
        current = null;
        hooks.state('已播到末尾', false);
        if (startAt === 0) {
          heardRender.then(result => {
            if (mine !== token || signal.aborted) return;
            heard = {...result, full: true};
            hooks.done(heard);
          }).catch(hooks.error);
        }
      }
      job = requestAnimationFrame(update);
    } catch (error) {
      if (!signal.aborted && mine === token) hooks.error(error);
    }
  }

  function pause() {
    cancel(true);
    hooks.time(cursor);
    hooks.state('已暂停', false);
  }

  function seek(frame) {
    const wasPlaying = current !== null;
    cancel(false);
    cursor = frame;
    hooks.time(cursor);
    if (wasPlaying) play(cursor);
    else hooks.state('已定位', false);
  }

  function close() {
    lifetime.abort();
    cancel(false);
    if (audio) audio.close().catch(() => {});
  }

  hooks.signal.addEventListener('abort', close, {once: true});
  return {play, pause, seek, close, heard: () => heard};
}
