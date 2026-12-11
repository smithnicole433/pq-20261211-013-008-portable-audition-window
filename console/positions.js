import {times, stemsAt} from '../programme/schedule.js';
import {action, duration, node, paragraph} from './nodes.js';

export function timings(host, plan, seek) {
  const upcoming = node('ul', {class: 'history', hidden: true, 'aria-label': '入场和停声时间表'});
  const entries = times(plan.tracks);
  for (const item of entries) {
    const button = action(duration(item.frame, plan.sampleRate) + ' · ' + item.label, () => seek(item.frame),
      {class: 'alt', 'data-frame': item.frame});
    upcoming.append(node('li', {}, button));
  }
  const played = paragraph('', {class: 'desc', 'aria-live': 'off'});
  const toggle = action('查看入场和停声时间', () => {
    upcoming.hidden = !upcoming.hidden;
    toggle.setAttribute('aria-expanded', String(!upcoming.hidden));
    toggle.textContent = upcoming.hidden ? '查看入场和停声时间' : '收起时间表';
  }, {class: 'alt', 'aria-expanded': 'false'});
  host.replaceChildren(played, toggle, upcoming);
  return frame => {
    const selected = stemsAt(plan.tracks, frame, frame + 1);
    played.textContent = selected.length
      ? '此处声轨 · ' + selected.map(item => item.track.label).join('、')
      : '此处无声轨';
  };
}
