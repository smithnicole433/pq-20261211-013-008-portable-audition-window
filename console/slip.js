import {action, block, duration, h3, mixSummary, node, paragraph} from './nodes.js';

function direction(pan) {
  if (!pan) return '居中';
  return pan < 0 ? '向左 ' + Math.abs(pan) : '向右 ' + pan;
}

function row(track, timebase) {
  const times = [track.startFrame, track.startFrame + track.frames].map(frame => duration(frame, timebase));
  return node('li', {class: 'slip-row'}, node('strong', {}, track.label),
    paragraph('开始 ' + times[0] + ' · 停声 ' + times[1]),
    paragraph('音量 ' + track.level + '% · ' + direction(track.pan) + ' · 声纹 v' + track.generation, {class: 'desc'}));
}

export function slip(record, view, watch) {
  const plan = block({class: 'card', hidden: true});
  const toggle = action('展开签发回执', () => {
    plan.hidden = !plan.hidden;
    toggle.setAttribute('aria-expanded', String(!plan.hidden));
    toggle.textContent = plan.hidden ? '展开签发回执' : '收起签发回执';
  }, {'aria-expanded': 'false', class: 'alt', 'data-slip': true});
  const link = node('a', {href: '/api/exhibitions/' + record.key + '.txt', download: record.key + '.txt'}, '下载回执');
  plan.append(h3('签发时的声轨'), mixSummary(record.plan),
    node('ul', {class: 'history'}, ...record.plan.tracks.map(track => row(track, record.plan.sampleRate))),
    paragraph('完整试听 · ' + duration(record.rehearsal.frames, record.plan.sampleRate)),
    block({class: 'controls'}, link));
  view.replaceChildren(h3(record.name), paragraph(record.key + ' · 工作版 ' + record.revision,
    {'data-exhibition': record.key}), block({class: 'controls'}, toggle), plan, watch);
}
