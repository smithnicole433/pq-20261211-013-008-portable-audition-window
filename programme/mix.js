import {createHash} from 'node:crypto';
import {selectScene, selectSource, catalog, frameDelay, sampleRate} from '../media/sources.js';
import {signature, readSamples} from '../media/wave.js';
import {check, whole} from './contract.js';

export const ceiling = .84;

export function gains(level, pan) {
  const power = level / 100;
  const angle = (pan + 100) * Math.PI / 400;
  return [power * Math.cos(angle), power * Math.sin(angle)];
}

function normalized(scene, choices) {
  check(Array.isArray(choices) && choices.length === 2, 'bad_mix', '每个展次需有一条提示和一条背景');
  const seen = new Set();
  const tracks = choices.map(track => {
    check(track && scene.allowed.includes(track.id), 'wrong_source', '该展项无法使用此声纹');
    const source = selectSource(track.id);
    check(!seen.has(source.role), 'duplicate_role', '一条提示或一条背景只能选一份声纹');
    seen.add(source.role);
    const level = whole(track.level, 20, 100, '电平');
    const pan = whole(track.pan, -100, 100, '声像');
    const delay = whole(track.delay, 0, 600, '起点偏移');
    return {id: track.id, role: source.role, label: source.label, cues: source.cues,
      level, pan, delay, startFrame: frameDelay(delay),
      frames: source.frames, generation: source.generation, digest: signature(track.id), gains: gains(level, pan)};
  });
  return tracks.sort((a, b) => a.role === 'signal' ? -1 : b.role === 'signal' ? 1 : 0);
}

function observe(tracks, length) {
  const lanes = tracks.map(track => ({...track, pcm: readSamples(track.id)}));
  const peaks = [0, 0];
  let firstBreach = null;
  for (let frame = 0; frame < length; frame++) {
    const pair = [0, 0];
    for (const lane of lanes) {
      const point = frame - lane.startFrame;
      if (point >= 0 && point < lane.frames) {
        const unit = lane.pcm[point] / 32768;
        pair[0] += unit * lane.gains[0];
        pair[1] += unit * lane.gains[1];
      }
    }
    for (let side = 0; side < 2; side++) peaks[side] = Math.max(peaks[side], Math.abs(pair[side]));
    if (firstBreach === null && Math.max(...pair.map(Math.abs)) > ceiling) firstBreach = frame;
  }
  return {peaks, firstBreach, safe: firstBreach === null, ceiling};
}

export function programme(id, choices) {
  const scene = selectScene(id);
  check(scene, 'missing_scene', '找不到此展项', 404);
  const tracks = normalized(scene, choices ?? scene.preset);
  const frames = Math.max(...tracks.map(track => track.startFrame + track.frames));
  const audio = {scene: id, sampleRate, frames, tracks};
  const fingerprint = createHash('sha256').update(JSON.stringify(audio)).digest('hex');
  return {...audio, fingerprint, signal: observe(tracks, frames)};
}

export function details(id, draft, latest) {
  const scene = selectScene(id);
  check(scene, 'missing_scene', '找不到此展项', 404);
  const plan = draft?.plan ?? programme(id);
  return {id, label: scene.label, subtitle: scene.subtitle, sources: catalog(scene),
    revision: draft?.revision ?? 0, plan, rehearsal: draft?.rehearsal ?? null, latest};
}
