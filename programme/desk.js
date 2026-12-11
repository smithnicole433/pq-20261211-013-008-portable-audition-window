import {DatabaseSync} from 'node:sqlite';
import {scenes} from '../media/sources.js';
import {details, programme} from './mix.js';
import {release, audition, outline} from './proof.js';
import {check, whole} from './contract.js';

function exact(value) {
  if (Array.isArray(value)) return value.map(exact);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, exact(value[key])]));
}

export function programmeDesk(database, clock = () => new Date()) {
  const db = new DatabaseSync(database);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 2000;
    CREATE TABLE IF NOT EXISTS drafts (scene TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS exhibitions (
      scene TEXT NOT NULL, sequence INTEGER NOT NULL, key TEXT NOT NULL UNIQUE, value TEXT NOT NULL,
      PRIMARY KEY(scene, sequence)
    );
    CREATE TABLE IF NOT EXISTS receipts (
      scene TEXT NOT NULL, request TEXT NOT NULL, input TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY(scene, request)
    );
  `);
  const draftRow = db.prepare('SELECT value FROM drafts WHERE scene=?');
  const draftWrite = db.prepare('INSERT INTO drafts VALUES (?,?) ON CONFLICT(scene) DO UPDATE SET value=excluded.value');
  const showOne = db.prepare('SELECT value FROM exhibitions WHERE key=?');
  const showAll = db.prepare('SELECT value FROM exhibitions WHERE scene=? ORDER BY sequence DESC');
  const last = db.prepare('SELECT sequence,value FROM exhibitions WHERE scene=? ORDER BY sequence DESC LIMIT 1');
  const published = db.prepare('SELECT 1 AS issued FROM exhibitions WHERE scene=? AND json_extract(value,\'$.revision\')=?');
  const add = db.prepare('INSERT INTO exhibitions VALUES (?,?,?,?)');
  const receiptRow = db.prepare('SELECT input,value FROM receipts WHERE scene=? AND request=?');
  const receiptWrite = db.prepare('INSERT INTO receipts VALUES (?,?,?,?)');
  const decode = row => row ? JSON.parse(row.value) : null;

  function list() {
    return Object.values(scenes).map(scene => ({
      id: scene.id, label: scene.label, subtitle: scene.subtitle,
      latest: outline(decode(last.get(scene.id))),
    }));
  }

  function desk(id) {
    return details(id, decode(draftRow.get(id)), outline(decode(last.get(id))));
  }

  function show(key) {
    const entry = decode(showOne.get(key));
    check(entry, 'missing_release', '查不到该展次', 404);
    return entry;
  }

  function history(id) {
    check(Object.hasOwn(scenes, id), 'missing_scene', '查不到此展项', 404);
    return showAll.all(id).map(row => outline(decode(row)));
  }

  function perform(id, action, request, input) {
    check(typeof request === 'string' && /^[A-Za-z0-9-]{8,80}$/u.test(request),
      'bad_request', '请提供展次办理编号', 400);
    whole(input.revision, 0, Number.MAX_SAFE_INTEGER, '工作版号');
    const stamp = JSON.stringify(exact({action, input}));
    db.exec('BEGIN IMMEDIATE');
    try {
      const previous = receiptRow.get(id, request);
      if (previous) {
        check(previous.input === stamp, 'request_conflict', '该编号已用于另一笔办理', 409);
        db.exec('COMMIT');
        return {...decode(previous), reused: true};
      }
      const current = desk(id);
      check(input.revision === current.revision, 'stale_draft', '工作版已更新，请刷新查看', 409);
      const next = {revision: current.revision, plan: current.plan, rehearsal: current.rehearsal};
      const at = clock().toISOString();
      let exhibition = null;
      if (action === 'save') {
        const fresh = programme(id, input.tracks);
        check(fresh.fingerprint !== current.plan.fingerprint, 'same_mix', '展次设置没有变化', 409);
        next.plan = fresh;
        next.revision++;
        next.rehearsal = null;
      } else if (action === 'hear') {
        next.rehearsal = audition(current.plan, input, at);
      } else {
        check(action === 'issue', 'missing_action', '没有这种办理', 404);
        check(!published.get(id, current.revision), 'already_issued', '这个工作版已有展次', 409);
        const sequence = (last.get(id)?.sequence ?? 0) + 1;
        exhibition = release(id, current, input, sequence, at);
        add.run(id, sequence, exhibition.key, JSON.stringify(exhibition));
      }
      draftWrite.run(id, JSON.stringify(next));
      const result = {revision: next.revision, signal: next.plan.signal, rehearsal: next.rehearsal, exhibition: outline(exhibition)};
      receiptWrite.run(id, request, stamp, JSON.stringify(result));
      db.exec('COMMIT');
      return {...result, reused: false};
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {list, desk, history, show, perform, close: () => db.close()};
}
