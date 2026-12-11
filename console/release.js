import {query} from './api.js';
import {action, block, formSubmit, h3, node, paragraph} from './nodes.js';
import {slip} from './slip.js';

export async function gallery(host, detail, events) {
  const container = block({});
  const stage = block({class: 'card'}, paragraph('选择展次复听签发时的声音。'));
  const history = node('ul', {class: 'history'});
  let active;
  function proposal(work) {
    if (!events.issue) return;
    const form = node('form', {},
      node('label', {}, '展次标题', node('input', {name: 'exhibit', maxlength: 64, required: true})),
      node('button', {type: 'submit', 'data-issue': true}, '签发当前工作版'));
    container.replaceChildren(h3('签发展次'), work.rehearsal
      ? paragraph('已记录试听，签发前仍会检查安全线。') : paragraph('签发需要当前工作版的试听记录。'),
    formSubmit(form, () => events.issue(form.elements.exhibit.value)));
    form.querySelector('button').disabled = !work.rehearsal || !work.plan.signal.safe ||
      work.latest?.revision === work.revision;
  }

  async function selected(key) {
    active?.abort();
    active = new AbortController();
    const signal = AbortSignal.any([active.signal, events.signal]);
    stage.textContent = '正在读取展次…';
    try {
      const record = await query('exhibitions/' + key, signal);
      if (signal.aborted) return;
      const {transport} = await import('./transport.js');
      if (signal.aborted) return;
      const area = block({class: 'card'});
      slip(record, stage, area);
      transport(area, record.plan, detail.sources, {signal});
    } catch (error) {
      if (!signal.aborted) stage.textContent = error.message;
    }
  }

  async function list() {
    const entries = await query('desk/' + detail.id + '/past', events.signal);
    if (events.signal.aborted) return;
    history.replaceChildren(...entries.map(release => node('li', {},
      action(release.name, () => selected(release.key), {class: 'alt', 'data-archived': release.key}))));
    history.hidden = !entries.length;
  }

  host.replaceChildren(container, h3('已签展次'), history, stage);
  proposal(detail);
  await list();
  return async (work, issued) => {
    proposal(work);
    if (issued) await list();
  };
}
