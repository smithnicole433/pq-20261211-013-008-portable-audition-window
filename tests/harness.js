import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {programmeDesk} from '../programme/desk.js';
import {webDesk} from '../service/http.js';

export const safe = [{id: 'chime', level: 62, pan: -21, delay: 0}, {id: 'paving', level: 47, pan: 30, delay: 130}];
export const loud = [{id: 'chime', level: 100, pan: -100, delay: 0}, {id: 'wings', level: 100, pan: -100, delay: 0}];

export function clock() {
  let next = 0;
  return () => new Date(Date.UTC(2026, 11, 11, 8, next++));
}

export function measured(plan) {
  return {
    fingerprint: plan.fingerprint, full: true, digests: plan.tracks.map(track => track.digest),
    frames: plan.frames, peaks: plan.signal.peaks,
  };
}

export async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'sound-check-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return dir;
}

export function local(t, path = ':memory:') {
  const desk = programmeDesk(path, clock());
  t.after(() => desk.close());
  return desk;
}

export async function receiving(t, assets) {
  const desk = programmeDesk(':memory:', clock());
  const http = webDesk(desk, assets);
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(async () => {
    await new Promise((done, reject) => http.close(error => error ? reject(error) : done()));
    desk.close();
  });
  const url = 'http://127.0.0.1:' + http.address().port;
  let counter = 1;
  const get = (api, headers) => fetch(url + api, {headers});
  async function send(scene, action, data, key = 'test-operation-' + counter++) {
    const response = await fetch(url + '/api/desk/' + scene + '/' + action, {
      method: 'POST', headers: {'content-type': 'application/json', 'x-operation': key},
      body: JSON.stringify(data),
    });
    return {status: response.status, result: await response.json()};
  }
  return {url, get, send, desk};
}
