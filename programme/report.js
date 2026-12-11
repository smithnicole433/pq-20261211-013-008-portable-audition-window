function number(value) {
  return value.toFixed(4);
}

function point(frame, rate) {
  return (frame / rate).toFixed(3) + ' 秒';
}

function pairs(values) {
  return '左 ' + number(values[0]) + '，右 ' + number(values[1]);
}

function describe(track, rate) {
  const voice = track.role === 'signal' ? '提示音' : '背景声';
  const side = track.pan === 0 ? '居中' : (track.pan < 0 ? '向左 ' : '向右 ') + Math.abs(track.pan);
  const marks = track.cues.map(mark => '    ' + mark.label + ' · ' + point(track.startFrame + mark.frame, rate));
  return [
    voice + ' · ' + track.label + ' · ' + track.id + ' v' + track.generation,
    '  电平 ' + track.level + '% · ' + side,
    '  时段 ' + point(track.startFrame, rate) + ' 至 ' + point(track.startFrame + track.frames, rate),
    '  音源摘要 ' + track.digest,
    ...marks,
  ];
}

export function dispatchSlip(entry) {
  const {plan, rehearsal} = entry;
  return [
    entry.name,
    '展次 ' + entry.key + ' · 工作版 ' + entry.revision,
    '签发 ' + entry.at,
    '试听确认 ' + rehearsal.at,
    '出场时长 ' + point(plan.frames, plan.sampleRate),
    '声压峰值上限 ' + number(plan.signal.ceiling),
    '计划峰值 ' + pairs(plan.signal.peaks),
    '试听峰值 ' + pairs(rehearsal.peaks),
    '计划摘要 ' + plan.fingerprint,
    '',
    ...plan.tracks.flatMap(track => describe(track, plan.sampleRate)),
    '',
  ].join('\n');
}
