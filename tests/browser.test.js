import {test} from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {rollup} from 'rollup';
import {chromium} from 'playwright-core';
import {receiving, scratch} from './harness.js';

async function pageFor(t) {
  const dir = await scratch(t);
  await writeFile(join(dir, 'index.html'), '<!doctype html><meta charset="UTF-8"><title>声景</title>');
  const module = await rollup({input: 'console/audio.js'});
  try {
    await module.write({file: join(dir, 'probe.js'), format: 'es', inlineDynamicImports: true});
  } finally {
    await module.close();
  }
  const model = await receiving(t, dir);
  const browser = await chromium.launch({args: ['--no-sandbox', '--disable-dev-shm-usage']});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(model.url);
  return {...model, page};
}

test('Chromium measures 16-bit input with the right timebase and offsets for both channels', async t => {
  const {page, desk} = await pageFor(t);
  const planned = desk.desk('turn').plan;
  const {measured, beginning} = await page.evaluate(async plan => {
    const {ready, measure, cueNodes} = await import('/probe.js');
    const assets = await ready(plan);
    const measured = await measure(plan, assets);
    const after = 10000;
    const context = new OfflineAudioContext(2, plan.frames - after, plan.sampleRate);
    cueNodes(context, assets, 0, after, plan.sampleRate);
    const slice = await context.startRendering();
    return {measured, beginning: [slice.getChannelData(0)[0], slice.getChannelData(1)[0]]};
  }, planned);
  assert.equal(measured.frames, planned.frames);
  assert.deepEqual(measured.digests, planned.tracks.map(unit => unit.digest));
  for (const channel of [0, 1]) assert.ok(Math.abs(measured.peaks[channel] - planned.signal.peaks[channel]) < .00001);
  assert.ok(beginning.every(value => Number.isFinite(value)));
  assert.equal(measured.fingerprint, planned.fingerprint);
});

test('Chromium refuses to assert an audition for a regenerated body with the same public address', async t => {
  const {page, desk} = await pageFor(t);
  const plan = desk.desk('arch').plan;
  await page.route('**/api/audio/chime/1.wav', async route => {
    const reply = await route.fetch();
    const body = Buffer.from(await reply.body());
    body[60] ^= 1;
    await route.fulfill({response: reply, body});
  });
  const hint = await page.evaluate(async details => {
    const {ready} = await import('/probe.js');
    try {
      await ready(details);
      return null;
    } catch (error) {
      return error.message;
    }
  }, plan);
  assert.equal(hint, '收到的声纹与工作版不一致');
});
