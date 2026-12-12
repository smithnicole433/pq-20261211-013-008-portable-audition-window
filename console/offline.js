import {request} from './api.js';
import {action, block, duration, node, paragraph} from './nodes.js';

export const measureFrames = 16000;
const dbName = 'soundscape-offline';
const dbVersion = 1;
const segmentStore = 'segments';
const checkStore = 'checks';

export function segmentKey(track, from, frames) {
  return [track.id, track.generation, from, frames].join(':');
}

export function trackWindow(track, start, frames = measureFrames) {
  const first = Math.max(start, track.startFrame);
  const last = Math.min(start + frames, track.startFrame + track.frames);
  if (first >= last) return null;
  return {from: first - track.startFrame, frames: last - first, first, last, cursor: first - start};
}

function openDb() {
  return new Promise((resolve, reject) => {
    const opened = indexedDB.open(dbName, dbVersion);
    opened.onupgradeneeded = () => {
      const db = opened.result;
      if (!db.objectStoreNames.contains(segmentStore)) db.createObjectStore(segmentStore);
      if (!db.objectStoreNames.contains(checkStore)) db.createObjectStore(checkStore);
    };
    opened.onsuccess = () => resolve(opened.result);
    opened.onerror = () => reject(opened.error);
  });
}

function requestStore(mode) {
  return openDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction([segmentStore, checkStore], mode);
    tx.oncomplete = () => db.close();
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
    resolve(tx);
  }));
}

async function cacheGet(key) {
  const tx = await requestStore('readonly');
  return new Promise((resolve, reject) => {
    const got = tx.objectStore(segmentStore).get(key);
    got.onsuccess = () => resolve(got.result ?? null);
    got.onerror = () => reject(got.error);
  });
}

async function cachedSegment(track, window) {
  const cached = await cacheGet(segmentKey(track, window.from, window.frames));
  return cached && cached.byteLength === window.frames * 2 ? cached : null;
}

async function cachePut(key, buffer) {
  const tx = await requestStore('readwrite');
  await new Promise((resolve, reject) => {
    const put = tx.objectStore(segmentStore).put(buffer, key);
    put.onsuccess = () => resolve();
    put.onerror = () => reject(put.error);
  });
}

async function saveCheck(key, record) {
  const tx = await requestStore('readwrite');
  await new Promise((resolve, reject) => {
    const put = tx.objectStore(checkStore).put(record, key);
    put.onsuccess = () => resolve();
    put.onerror = () => reject(put.error);
  });
}

export async function getCheck(key) {
  const tx = await requestStore('readonly');
  return new Promise((resolve, reject) => {
    const got = tx.objectStore(checkStore).get(key);
    got.onsuccess = () => resolve(got.result ?? null);
    got.onerror = () => reject(got.error);
  });
}

async function loadSegment(track, window, signal) {
  const key = segmentKey(track, window.from, window.frames);
  const cached = await cachedSegment(track, window);
  if (cached) return {key, pcm: new Int16Array(cached), offline: true, bytes: cached.byteLength};
  const response = await request('segment/' + track.id + '/' + track.generation + '.pcm?from=' +
    window.from + '&frames=' + window.frames, {signal});
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength !== window.frames * 2) throw new Error('切片尺寸与小节范围不一致');
  if (response.headers.get('x-source-digest') !== track.digest) throw new Error('切片音源与工作版不一致');
  await cachePut(key, buffer);
  return {key, pcm: new Int16Array(buffer), offline: false, bytes: buffer.byteLength};
}

function renderWindow(plan, start, loaded) {
  const context = new OfflineAudioContext(2, measureFrames, plan.sampleRate);
  const merger = context.createChannelMerger(2);
  merger.connect(context.destination);
  for (const track of plan.tracks) {
    const window = trackWindow(track, start);
    const part = window && loaded.find(item =>
      item.key === segmentKey(track, window.from, window.frames));
    if (!window || !part) continue;
    const buffer = context.createBuffer(1, window.frames, plan.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < window.frames; i++) data[i] = part.pcm[i] / 32768;
    const source = context.createBufferSource();
    source.buffer = buffer;
    for (let side = 0; side < 2; side++) {
      const gain = context.createGain();
      gain.gain.value = track.gains[side];
      source.connect(gain).connect(merger, 0, side);
    }
    source.start(window.cursor / plan.sampleRate);
  }
  return context.startRendering();
}

export function measurePanel(host, plan, options) {
  const maxStart = Math.max(0, plan.frames - measureFrames);
  const secondOptions = [];
  for (let second = 0; second * plan.sampleRate <= maxStart; second++) secondOptions.push(second);
  const startInput = node('select', {name: 'measure-start', 'aria-label': '小节起点（秒）'},
    ...secondOptions.map(second => node('option', {value: second * plan.sampleRate},
      second + ' 秒起（' + duration(second * plan.sampleRate, plan.sampleRate) + '）')));
  const prepare = action('缓存这一小节', () => prepareMeasure(), {'data-measure-prepare': true});
  const play = action('离线试听小节', () => playMeasure(), {disabled: true, 'data-measure-play': true});
  const rows = block({});
  const state = paragraph('', {'data-measure-state': true});
  const record = paragraph('', {'data-measure-record': true});
  let token = 0;
  let audio;
  let job;
  let currentStart = 0;
  let rendered = null;
  let reviewable = false;

  function windows(start) {
    return plan.tracks.map(track => ({track, window: trackWindow(track, start)}));
  }

  function checkKey(start) {
    return plan.fingerprint + ':' + start;
  }

  function fail(message) {
    state.className = 'error';
    state.textContent = message;
  }

  function drawCoverage(start, cacheHits = []) {
    rows.replaceChildren(...windows(start).map(({track, window}) => {
      const hit = cacheHits.includes(track.id);
      const text = window
        ? track.label + ' 实际覆盖 ' + duration(window.first, plan.sampleRate) + ' 至 ' +
          duration(window.last, plan.sampleRate) + (hit ? ' · 本机已缓存' : '')
        : track.label + ' 未覆盖这一小节';
      return paragraph(text, {'data-measure-cover': track.id});
    }));
  }

  function setReady(ready, message, failure = false) {
    reviewable = ready;
    play.disabled = !ready;
    state.className = failure ? 'error' : '';
    state.textContent = message;
  }

  async function refresh(start) {
    const mine = ++token;
    currentStart = start;
    rendered = null;
    drawCoverage(start);
    const parts = windows(start);
    const hits = [];
    for (const {track, window} of parts) {
      if (!window) continue;
      const cached = await cachedSegment(track, window);
      if (mine !== token || options.signal.aborted) return;
      if (cached) hits.push(track.id);
    }
    if (mine !== token) return;
    drawCoverage(start, hits);
    const saved = await getCheck(checkKey(start));
    if (mine !== token) return;
    if (saved) {
      record.textContent = '小节检查记录 · ' + new Date(saved.at).toLocaleString() +
        ' · 覆盖两轨 ' + saved.covered + ' 段（仅离线复核，不是完整试听确认）';
    } else {
      record.textContent = '';
    }
    if (parts.every(({window}) => window) && hits.length === plan.tracks.length) {
      setReady(true, '两轨切片均已齐备，可离线试听这一小节。');
    } else if (hits.length > 0) {
      setReady(false, '只有一轨到齐，小节未齐备，暂不能完整试听。', true);
    } else {
      setReady(false, '尚未缓存这一小节的切片。');
    }
  }

  async function prepareMeasure() {
    const mine = ++token;
    const start = Number(startInput.value);
    if (!Number.isSafeInteger(start) || start < 0 || start > maxStart) {
      fail('小节起点超出可用范围');
      return;
    }
    currentStart = start;
    rendered = null;
    const parts = windows(start);
    if (!parts.every(({window}) => window)) {
      drawCoverage(start);
      setReady(false, '该小节没有两轨重叠，请改选重叠时段。', true);
      return;
    }
    prepare.disabled = true;
    state.className = '';
    state.textContent = '正在传输小节切片…';
    const loaded = [];
    let wire = 0;
    try {
      for (const {track, window} of parts) {
        const part = await loadSegment(track, window, options.signal);
        if (mine !== token) return;
        loaded.push(part);
        if (!part.offline) wire += part.bytes;
        drawCoverage(start, loaded.map(({key}) =>
          plan.tracks.find(track => segmentKey(track, trackWindow(track, start).from,
            trackWindow(track, start).frames) === key).id));
      }
      if (options.signal.aborted) return;
      rendered = await renderWindow(plan, start, loaded);
      if (mine !== token) return;
      await saveCheck(checkKey(start), {
        at: new Date().toISOString(), start, covered: loaded.length,
        keys: loaded.map(item => item.key), fingerprint: plan.fingerprint,
      });
      if (mine !== token) return;
      record.textContent = '小节检查记录 · ' + new Date().toLocaleString() +
        ' · 覆盖两轨 ' + loaded.length + ' 段（仅离线复核，不是完整试听确认）';
      setReady(true, '两轨切片均已齐备，可离线试听这一小节。本次新传输 ' + wire + ' 字节。');
    } catch (error) {
      if (mine !== token || options.signal.aborted) return;
      await refresh(start);
      fail('小节未齐备：' + error.message);
    } finally {
      if (mine === token) prepare.disabled = false;
    }
  }

  function stopPlayback() {
    cancelAnimationFrame(job);
    job = null;
  }

  async function playMeasure() {
    if (!reviewable || options.signal.aborted) return;
    try {
      stopPlayback();
      if (!rendered) {
        const parts = windows(currentStart);
        const loaded = [];
        for (const {track, window} of parts) {
          if (!window) continue;
          const cached = await cachedSegment(track, window);
          if (!cached) throw new Error('本机切片缺失或不完整，请重新缓存');
          loaded.push({key: segmentKey(track, window.from, window.frames), pcm: new Int16Array(cached)});
        }
        rendered = await renderWindow(plan, currentStart, loaded);
      }
      audio ??= new AudioContext({sampleRate: plan.sampleRate});
      await audio.resume();
      const source = audio.createBufferSource();
      source.buffer = rendered;
      source.connect(audio.destination);
      const origin = audio.currentTime + .05;
      source.start(origin);
      state.className = '';
      state.textContent = '正在离线播放小节';
      const begun = performance.now();
      job = requestAnimationFrame(function update() {
        const cursor = Math.min(measureFrames,
          Math.floor(((performance.now() - begun) / 1000 + .05) * plan.sampleRate));
        if (cursor >= measureFrames) {
          stopPlayback();
          state.textContent = '小节已播完，仍可重复离线试听。';
          return;
        }
        job = requestAnimationFrame(update);
      });
    } catch (error) {
      if (!options.signal.aborted) fail(error.message);
    }
  }

  options.signal.addEventListener('abort', () => {
    token++;
    stopPlayback();
    audio?.close().catch(() => {});
  }, {once: true});

  startInput.addEventListener('change', () => refresh(Number(startInput.value)));

  host.replaceChildren(
    block({class: 'card'},
      node('h3', {}, '离线小节检查'),
      paragraph('选择一秒的重叠小节，先缓存两轨切片再带入无网展区；小节检查不会形成完整试听确认。', {class: 'desc'}),
      node('label', {}, '小节起点（秒）', startInput),
      block({class: 'controls'}, prepare, play),
      rows, state, record,
    ),
  );
  refresh(0);
  return {refresh, windows, segmentKey, measureFrames};
}
