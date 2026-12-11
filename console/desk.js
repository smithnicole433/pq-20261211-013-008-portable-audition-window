import {action, block, formSubmit, h3, node, paragraph} from './nodes.js';

function number(label, name, min, max, value) {
  return node('label', {}, label, node('input', {type: 'number', name, min, max, value, step: 1, required: true}));
}

function trackForm(detail, role, track) {
  const select = node('select', {name: 'source'}, ...detail.sources.filter(item => item.role === role)
    .map(item => node('option', {value: item.id}, item.label)));
  select.value = track.id;
  return node('fieldset', {'data-role': role},
    node('legend', {}, role === 'signal' ? '提示音' : '背景声'),
    node('label', {}, '声纹', select),
    number('音量 %', 'level', 20, 100, track.level),
    number('声像（左负右正）', 'pan', -100, 100, track.pan),
    number('延后毫秒', 'delay', 0, 600, track.delay));
}

export function editor(host, detail, actions) {
  const production = block({class: 'card', hidden: true, 'data-audience': true});
  const reading = block({class: 'card', hidden: true});
  const label = node('h2', {'data-desk': detail.id}, detail.label);
  const save = node('button', {type: 'submit', 'data-save': true}, '保存工作版');
  const revision = paragraph('工作版 ' + detail.revision, {'data-revision': true});
  const heard = paragraph('', {'data-heard': true});
  const board = block({class: 'board'});
  let work = detail;
  let audition;
  let archive;
  let mounted;
  let played;
  let panel;
  let windowId = 0;
  let dirty = false;

  const form = formSubmit(node('form', {}, board, block({class: 'controls'}, save)), async () => {
    const tracks = Array.from(board.querySelectorAll('fieldset'), group => {
      const value = key => group.querySelector('[name="' + key + '"]').value;
      return {id: value('source'), level: Number(value('level')), pan: Number(value('pan')), delay: Number(value('delay'))};
    });
    await actions.send('save', {tracks}, work.revision);
  });

  function restoreForm() {
    board.replaceChildren(...work.plan.tracks.map(track => trackForm(work, track.role, track)));
  }

  form.addEventListener('input', () => {
    dirty = true;
    played?.(true);
    if (panel === 'archive' && mounted) mounted({...work, rehearsal: null}, false);
    heard.textContent = '请保存更改后试听这个工作版。';
  });

  function viewArea(next, area) {
    audition?.abort();
    archive?.abort();
    reading.hidden = reading !== area;
    production.hidden = production !== area;
    panel = next;
    const serial = ++windowId;
    const controller = new AbortController();
    const signal = AbortSignal.any([actions.signal, controller.signal]);
    area.textContent = '正在开启…';
    return {controller, signal, still: () => serial === windowId && !signal.aborted};
  }

  async function openListening() {
    const next = viewArea('listening', reading);
    audition = next.controller;
    try {
      const {transport} = await import('./transport.js');
      if (next.still()) {
        played = transport(reading, work.plan, work.sources, {
          signal: next.signal, confirm: input => !dirty && actions.send('hear', input, work.revision),
        });
        played(dirty);
      }
    } catch (error) {
      if (next.still()) reading.textContent = error.message;
    }
  }

  async function openArchive() {
    const next = viewArea('archive', production);
    archive = next.controller;
    try {
      const {gallery} = await import('./release.js');
      if (next.still()) mounted = await gallery(production, dirty ? {...work, rehearsal: null} : work, {
        signal: next.signal, issue: name => actions.send('issue', {name}, work.revision),
      });
    } catch (error) {
      if (next.still()) production.textContent = error.message;
    }
  }

  restoreForm();
  host.replaceChildren(label, paragraph(detail.subtitle, {class: 'desc'}),
    revision, heard, block({class: 'workspace'}, form),
    block({class: 'controls'}, action('开启试听', openListening, {'data-audition': true}),
      action('展次与签发', openArchive, {class: 'alt', 'data-gallery': true})), reading, production);
  return async (fresh, kind) => {
    work = fresh;
    revision.textContent = '工作版 ' + work.revision;
    heard.textContent = work.rehearsal ? '当前版已有完整试听记录。' : '当前版尚待试听。';
    if (kind === 'save') {
      dirty = false;
      restoreForm();
      if (panel === 'listening') await openListening();
    }
    if (panel === 'archive' && mounted) await mounted(work, kind === 'issue');
  };
}
