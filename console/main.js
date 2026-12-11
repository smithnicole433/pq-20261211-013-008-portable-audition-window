import {deskRequest, query, RemoteError} from './api.js';
import {action, block, h3, paragraph} from './nodes.js';

const host = document.getElementById('desk');
const cards = document.getElementById('programme');
const status = document.getElementById('status');
let opened;
let busy = false;
let pending;

function message(text, failure = false) {
  status.className = failure ? 'error' : '';
  status.textContent = text;
}

async function list() {
  const scenes = await query('scenes');
  cards.replaceChildren(block({class: 'board'}, ...scenes.map(scene => block({class: 'card'}, h3(scene.label),
    paragraph(scene.subtitle),
    paragraph(scene.latest ? '最近签发 · ' + scene.latest.name : '暂无已签展次', {class: 'desc'}),
    block({class: 'controls'}, action('打开调音台', () => open(scene.id), {'data-scene': scene.id}))))));
}

async function open(id) {
  opened?.controller.abort();
  const controller = new AbortController();
  const slot = {id, controller};
  opened = slot;
  host.hidden = false;
  host.textContent = '正在载入展项…';
  const signal = controller.signal;
  try {
    const [module, data] = await Promise.all([import('./desk.js'), query('desk/' + id, signal)]);
    if (signal.aborted) return;
    slot.draw = module.editor(host, data, {signal, send: (kind, input, revision) => submit(slot, kind, input, revision)});
  } catch (error) {
    if (!signal.aborted) host.textContent = error.message;
  }
}

async function submit(slot, kind, input, revision) {
  if (busy || pending || slot !== opened) return;
  pending = {slot, key: crypto.randomUUID(), kind, body: {...input, revision}};
  await settle();
}

async function settle() {
  if (!pending || busy) return;
  busy = true;
  const operation = pending;
  const {slot, kind, body, key} = operation;
  message('正在确认操作…');
  try {
    const result = await deskRequest(slot.id, kind, body, key);
    pending = null;
    if (slot === opened) {
      const fresh = await query('desk/' + slot.id, slot.controller.signal);
      await slot.draw(fresh, kind);
    }
    if (kind === 'issue') await list();
    message(result.reused ? '已找回原操作回执。' : '办理已确认。');
  } catch (error) {
    if (pending && error instanceof RemoteError && error.status < 500) pending = null;
    if (pending) {
      message('没有收到办理回执。', true);
      status.append(' ', action('核对原操作', settle, {class: 'alt'}));
    } else if (error.name !== 'AbortError') {
      message(error.message, true);
      if (error.code === 'stale_draft') status.append(' ', action('查看当前工作版', () => open(slot.id), {class: 'alt'}));
    }
  } finally {
    busy = false;
  }
}

list().catch(error => message(error.message, true));
