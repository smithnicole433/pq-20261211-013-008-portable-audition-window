import {action, block, duration, h3, mixSummary, node, paragraph} from './nodes.js';
import {timings} from './positions.js';

export function transport(host, plan, sources, options) {
  const status = paragraph('等待试听', {'data-transport': true});
  const cursor = node('input', {type: 'range', min: 0, max: plan.frames, step: 1, value: 0, 'aria-label': '试听位置'});
  const meter = node('output', {'data-time': true}, duration(0, plan.sampleRate));
  const marks = block({});
  const schedule = block({});
  const proof = block({});
  const commands = block({class: 'controls'});
  const listen = action('从头试听', () => playback(0), {'data-listen': true});
  const resume = action('从定位点听', () => playback(Number(cursor.value)), {class: 'alt'});
  const pause = action('暂停', () => current?.pause(), {class: 'alt'});
  pause.disabled = true;
  commands.append(listen, resume, pause);

  const updateSchedule = timings(schedule, plan, jump);
  updateSchedule(0);
  let current;
  let blocked = false;
  let graph;
  let playing = false;

  async function playback(from) {
    if (blocked || options.signal.aborted) return;
    try {
      if (!current) {
        const {player} = await import('./audio.js');
        if (options.signal.aborted || blocked) return;
        current ??= player(plan, {
          signal: options.signal, time: showFrame, state: showStatus, done: finish, error: fail,
        });
      }
      await current.play(from);
    } catch (error) {
      fail(error);
    }
  }

  function showFrame(frame) {
    cursor.value = frame;
    meter.value = duration(frame, plan.sampleRate);
    updateSchedule(frame);
  }

  function jump(frame) {
    showFrame(frame);
    current?.seek(frame);
  }

  function showStatus(message, ready) {
    status.classList.remove('error');
    status.textContent = message;
    playing = ready;
    pause.disabled = !ready || blocked;
  }

  function fail(error) {
    if (options.signal.aborted) return;
    showStatus(error.message, false);
    status.classList.add('error');
  }

  function finish(result) {
    proof.replaceChildren(paragraph('已完整试听 · 左 ' + result.peaks[0].toFixed(3) +
      ' / 右 ' + result.peaks[1].toFixed(3), {'data-measured': true}));
    if (options.confirm) proof.append(action('记录本次试听', () => options.confirm(result), {'data-confirm': true}));
  }

  async function showGraph(track) {
    graph?.abort();
    const controller = new AbortController();
    graph = controller;
    const signal = AbortSignal.any([controller.signal, options.signal]);
    marks.textContent = '正在读取波形…';
    try {
      const {inspectTrack} = await import('./graph.js');
      if (signal.aborted) return;
      const choice = sources.find(entry => entry.id === track.id);
      await inspectTrack(marks, choice, signal, jump, track.startFrame);
    } catch (error) {
      if (!signal.aborted) marks.textContent = error.message;
    }
  }

  cursor.addEventListener('input', () => jump(Number(cursor.value)));
  const graphControls = plan.tracks.map(track => {
    const source = sources.find(item => item.id === track.id);
    return action('查看' + source.label + '波形', () => showGraph(track),
      {class: 'alt', 'data-graph': track.id});
  });
  const measureHost = block({});
  host.replaceChildren(h3('试听检查'), mixSummary(plan), status, commands,
    node('label', {}, '试听位置', cursor, meter), block({class: 'controls'}, ...graphControls), marks, schedule, proof,
    measureHost);
  import('./offline.js').then(({measurePanel}) => {
    if (!options.signal.aborted) measurePanel(measureHost, plan, {signal: options.signal});
  }).catch(error => {
    if (!options.signal.aborted) measureHost.textContent = error.message;
  });

  return locked => {
    blocked = locked;
    if (blocked && playing) current?.pause();
    for (const button of [cursor, listen, resume]) button.disabled = blocked;
    pause.disabled = blocked || !playing;
    if (blocked) proof.replaceChildren();
  };
}
