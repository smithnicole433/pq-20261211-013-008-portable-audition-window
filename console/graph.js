import {query} from './api.js';
import {node, paragraph, duration, block} from './nodes.js';

function plot(item, bins, color) {
  const ctx = item.getContext('2d');
  const width = item.width;
  const height = item.height;
  const center = height / 2;
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = '#b1c9bf';
  ctx.beginPath();
  ctx.moveTo(0, center);
  ctx.lineTo(width, center);
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  bins.forEach(([low, high], i) => {
    const x = (i + .5) * width / bins.length;
    ctx.moveTo(x, center * (1 - high / 32768));
    ctx.lineTo(x, center * (1 - low / 32768));
  });
  ctx.stroke();
}

export async function inspectTrack(host, source, signal, seek, startFrame) {
  const graph = node('canvas', {class: 'graph', width: 480, height: 90, 'aria-label': source.label + '波形'});
  const points = block({class: 'controls'}, ...source.cues.map(cue => {
    const control = node('button', {class: 'alt', type: 'button'},
      cue.label + ' · ' + duration(cue.frame + startFrame, source.sampleRate));
    control.addEventListener('click', () => seek(cue.frame + startFrame));
    return control;
  }));
  host.replaceChildren(graph, points);
  try {
    const data = await query('outline/' + source.id + '/64', signal);
    if (!signal.aborted) plot(graph, data.bins, source.shade);
  } catch (error) {
    if (!signal.aborted) graph.replaceWith(paragraph(error.message, {class: 'error'}));
  }
}
