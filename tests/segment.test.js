import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {readPcm, readSamples, signature} from '../media/wave.js';
import {programme} from '../programme/mix.js';
import {trackWindow, measureFrames, segmentKey} from '../console/offline.js';
import {receiving, safe} from './harness.js';

test('segment endpoint returns bounded raw PCM with source digest and immutable caching', async t => {
  const {get} = await receiving(t, 'unused');
  const from = 1600;
  const frames = measureFrames;
  const reply = await get('/api/segment/chime/1.pcm?from=' + from + '&frames=' + frames);
  assert.equal(reply.status, 200);
  assert.equal(reply.headers.get('content-type'), 'application/octet-stream');
  assert.match(reply.headers.get('cache-control'), /immutable/u);
  assert.equal(reply.headers.get('x-source-digest'), signature('chime'));
  const body = Buffer.from(await reply.arrayBuffer());
  assert.equal(body.length, frames * 2);
  const expected = readPcm('chime', from, frames);
  assert.deepEqual(body, Buffer.from(expected));
  const full = readSamples('chime');
  assert.equal(body.readInt16LE(0), full[from]);
  assert.equal(body.readInt16LE(body.length - 2), full[from + frames - 1]);
  const wholeDigest = createHash('sha256').update(Buffer.from(readPcm('chime', 0, 44800))).digest('hex');
  assert.notEqual(wholeDigest, signature('chime'));
  for (const [query, code] of [
    ['from=40000&frames=16000', 'bad_range'],
    ['from=0&frames=0', 'bad_input'],
    ['from=0.5&frames=100', 'bad_input'],
    ['from=-1&frames=100', 'bad_input'],
    ['from=0&frames=16000', null],
  ]) {
    const probe = await get('/api/segment/chime/1.pcm?' + query);
    if (code) {
      assert.equal(probe.status, 422);
      assert.equal((await probe.json()).code, code);
    } else {
      assert.equal(probe.status, 200);
    }
  }
  const missing = await get('/api/segment/unknown/1.pcm?from=0&frames=100');
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).code, 'unknown_audio');
});

test('two one-second overlapping segments stay inside the offline transfer budget', async t => {
  const {get} = await receiving(t, 'unused');
  const plan = programme('arch', safe);
  const start = 16000;
  let wire = 0;
  for (const track of plan.tracks) {
    const window = trackWindow(track, start);
    assert.ok(window, track.label + ' 应覆盖该小节');
    const reply = await get('/api/segment/' + track.id + '/' + track.generation + '.pcm?from=' +
      window.from + '&frames=' + window.frames);
    assert.equal(reply.status, 200);
    wire += Number(reply.headers.get('content-length'));
    assert.equal(segmentKey(track, window.from, window.frames),
      [track.id, track.generation, window.from, window.frames].join(':'));
  }
  assert.ok(wire <= 69000, '两轨切片合计 ' + wire + ' 字节超出预算');
  assert.equal(wire, measureFrames * 2 * 2);
});

test('a measure check can never be submitted as an audition proof or unlock a release', async t => {
  const {get, send} = await receiving(t, 'unused');
  const before = await get('/api/desk/arch').then(reply => reply.json());
  const rejected = await send('arch', 'measure', {revision: 0, start: 16000, covered: 2});
  assert.equal(rejected.status, 404);
  const after = await get('/api/desk/arch').then(reply => reply.json());
  assert.equal(after.revision, before.revision);
  assert.equal(after.rehearsal, null);
  const stillBlocked = await send('arch', 'issue', {revision: 0, name: '离线小节后签发'});
  assert.equal(stillBlocked.status, 409);
  assert.equal(stillBlocked.result.code, 'needs_audition');
});

test('track windows report real coverage and keep the original timing offset', () => {
  const plan = programme('arch', safe);
  const [signal, texture] = plan.tracks;
  const atStart = trackWindow(signal, 0);
  assert.deepEqual([atStart.from, atStart.frames, atStart.cursor], [0, measureFrames, 0]);
  const delayed = trackWindow(texture, 0);
  assert.equal(delayed.first, texture.startFrame);
  assert.equal(delayed.from, 0);
  assert.equal(delayed.cursor, texture.startFrame);
  assert.equal(delayed.frames, measureFrames - texture.startFrame);
  assert.ok(delayed.frames < measureFrames, '背景在小节开头尚未入场，覆盖应短于一秒');
  const overlap = trackWindow(texture, 16000);
  assert.equal(overlap.cursor, 0);
  assert.equal(overlap.frames, measureFrames);
  const signalEnd = signal.startFrame + signal.frames;
  const nearEnd = trackWindow(signal, signalEnd - 100);
  assert.equal(nearEnd.frames, 100);
  assert.equal(trackWindow(signal, signalEnd), null);
  const textureEnd = texture.startFrame + texture.frames;
  assert.equal(trackWindow(texture, textureEnd), null);
});
