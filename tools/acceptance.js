import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {programmeDesk} from '../programme/desk.js';
import {webDesk} from '../service/http.js';
import {trace, phases, stability, standard, waterfall} from './trace.js';
import {rehearsal} from './rehearse.js';

const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'));
const browser = await chromium.launch({args: ['--no-sandbox', '--disable-dev-shm-usage']});

async function verify(preset) {
  const desk = programmeDesk(':memory:');
  const running = webDesk(desk, resolve('dist', preset));
  running.listen(0, '127.0.0.1');
  await once(running, 'listening');
  const context = await browser.newContext({viewport: standard.viewport, isMobile: true, hasTouch: true, acceptDownloads: true});
  try {
    const origin = 'http://127.0.0.1:' + running.address().port;
    const page = await context.newPage();
    const failures = [];
    page.on('pageerror', error => failures.push(error.message));
    const monitor = await trace(context, page, origin);
    const result = await rehearsal(page, origin, monitor);
    assert.deepEqual(failures, []);
    const groups = phases(result.rows);
    const current = result.final.display;
    assert.equal(current.viewport, standard.viewport.width);
    assert.equal(current.content, current.viewport);
    assert.ok(stability(current.layout) <= .1);
    assert.ok(!groups.entry.audio && !groups.setup.audio && !groups.waveform.audio);
    assert.equal(groups.waveform.waveform.count, 1);
    for (const phase of ['unsafe-audio', 'safe-audio', 'archived']) {
      assert.equal(groups[phase].audio.count, 2);
      assert.equal(groups[phase].audio.failed, 0);
    }
    assert.deepEqual(result.rows.filter(row => row.phase === 'safe-audio' && row.category === 'audio')
      .map(row => row.path).sort(), ['/api/audio/chime/1.wav', '/api/audio/paving/1.wav']);
    assert.deepEqual(result.rows.filter(row => row.phase === 'review' && row.category === 'audio'), []);
    const measureSegments = result.rows.filter(row => row.phase === 'measure' && row.category === 'segment');
    assert.equal(measureSegments.length, 2);
    assert.equal(measureSegments.filter(row => row.error || row.status >= 400).length, 0);
    assert.ok(measureSegments.every(row => row.path.startsWith('/api/segment/')));
    assert.ok(result.original.measureWire <= 69000);
    assert.ok(measureSegments.reduce((sum, row) => sum + row.wire, 0) <= 69000);
    if (preset === 'split') {
      for (const [module, phase] of [['desk', 'setup'], ['graph', 'waveform'], ['audio', 'unsafe-audio'],
        ['release', 'review'], ['offline', 'waveform']]) {
        const chunk = manifest.split.find(entry => entry.sources.includes('console/' + module + '.js'));
        assert.ok(chunk?.url.startsWith('chunks/'));
        assert.ok(result.rows.some(row => row.path === '/' + chunk.url && row.phase === phase), module);
      }
    }
    return {groups, layout: stability(current.layout), initial: result.initial, final: result.final,
      original: result.original, timeline: waterfall(result.rows)};
  } finally {
    await context.close();
    await new Promise((resolve, reject) => running.close(error => error ? reject(error) : resolve()));
    desk.close();
  }
}

try {
  const single = await verify('single');
  const split = await verify('split');
  assert.deepEqual(single.original, split.original);
  assert.ok(split.groups.entry.script.wire < single.groups.entry.script.wire * .62);
  const full = {standard, chromium: browser.version(), single, split};
  if (process.env.SOUND_REPORT) {
    const location = resolve(process.env.SOUND_REPORT);
    await mkdir(location, {recursive: true});
    await writeFile(resolve(location, 'trace.json'), JSON.stringify(full, null, 2) + '\n');
  }
  const summary = ({timeline, ...brief}) => ({...brief, requests: timeline.length});
  console.log(JSON.stringify({...full, single: summary(single), split: summary(split)}, null, 2));
} finally {
  await browser.close();
}
