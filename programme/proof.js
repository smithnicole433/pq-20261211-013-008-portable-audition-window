import {check, checkedPeak, whole, plain} from './contract.js';

const tolerance = .004;

export function audition(plan, input, at) {
  check(input.fingerprint === plan.fingerprint, 'old_mix', '试听过的音量设置已经变化', 409);
  check(input.full === true, 'incomplete', '请从头听完这版展次再确认', 409);
  check(Array.isArray(input.digests) && input.digests.length === 2 &&
    plan.tracks.every((track, i) => track.digest === input.digests[i]),
  'wrong_media', '试听音源与展厅计划不一致', 409);
  check(Array.isArray(input.peaks) && input.peaks.length === 2, 'bad_peaks', '试听缺少左右声道峰值');
  const peaks = input.peaks.map(checkedPeak);
  check(peaks.every((peak, side) => Math.abs(peak - plan.signal.peaks[side]) < tolerance),
    'mismatch', '实听峰值与当前计划不一致', 409);
  whole(input.frames, plan.frames, plan.frames, '试听采样数');
  return {fingerprint: plan.fingerprint, peaks, at, frames: input.frames, full: true};
}

export function release(scene, work, input, sequence, at) {
  const {rehearsal, plan, revision} = work;
  check(plan.signal.safe, 'too_loud', '展厅输出超出安全线，请调整后重听', 409);
  check(rehearsal?.fingerprint === plan.fingerprint, 'needs_audition', '请先试听并确认当前展次', 409);
  const name = plain(input.name, 64, '展次名称');
  return {key: scene + '-' + sequence, scene, revision, name, at, plan, rehearsal};
}

export function outline(record) {
  if (!record) return null;
  const {key, scene, revision, name, at, plan} = record;
  return {key, scene, revision, name, at, peaks: plan.signal.peaks, seconds: plan.frames / plan.sampleRate};
}
