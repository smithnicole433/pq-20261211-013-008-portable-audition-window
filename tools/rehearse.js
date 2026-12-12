import assert from 'node:assert/strict';

const exact = (page, attribute, value) => page.locator('[data-' + attribute + (value ? '="' + value + '"' : '') + ']');

async function flag(page, action) {
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('办理已确认')
    || document.getElementById('status').textContent.includes('已找回原操作回执'));
  return action;
}

async function operation(page, button, name, expected = 201) {
  const received = page.waitForResponse(response => response.url().endsWith('/' + name));
  await button.click();
  const reply = await received;
  assert.equal(reply.status(), expected, await reply.text());
  await flag(page);
  return reply.json();
}

async function rehear(page, scoped = page) {
  await exact(scoped, 'listen').click();
  await exact(scoped, 'measured').waitFor();
  return exact(scoped, 'measured').textContent();
}

async function controls(page, group, patch) {
  const section = exact(page, 'role', group);
  for (const [name, value] of Object.entries(patch)) {
    const item = section.locator('[name="' + name + '"]');
    if (name === 'source') await item.selectOption(value);
    else await item.fill(String(value));
  }
}

async function offlineMeasure(page, monitor, measureRows) {
  await exact(page, 'measure-prepare').waitFor();
  const prepare = exact(page, 'measure-prepare');
  const state = exact(page, 'measure-state');
  const cover = exact(page, 'measure-cover');
  await cover.first().waitFor();
  const coverage = await cover.evaluateAll(nodes => nodes.map(node => node.textContent));
  assert.ok(coverage.length === 2 && coverage.every(text => text.includes('实际覆盖')));
  monitor.boundary('measure');
  await prepare.click();
  await page.waitForFunction(() =>
    document.querySelector('[data-measure-state]').textContent.includes('可离线试听'));
  const wire = measureRows()
    .filter(row => row.phase === 'measure' && row.category === 'segment')
    .reduce((sum, row) => sum + row.wire, 0);
  assert.ok(wire <= 69000, '小节切片线上传输 ' + wire + ' 超出预算');
  await exact(page, 'measure-record').waitFor();
  assert.match(await exact(page, 'measure-record').textContent(), /不是完整试听确认/u);
  await monitor.setOffline(true);
  await exact(page, 'measure-play').click();
  await page.waitForFunction(() =>
    document.querySelector('[data-measure-state]').textContent.includes('正在离线播放'));
  await page.waitForFunction(() =>
    document.querySelector('[data-measure-state]').textContent.includes('小节已播完'));
  await monitor.setOffline(false);
  await exact(page, 'gallery').click();
  await exact(page, 'audition').click();
  await exact(page, 'measure-record').waitFor();
  assert.match(await exact(page, 'measure-state').textContent(), /两轨切片均已齐备/u);
  assert.equal(await exact(page, 'measure-play').isDisabled(), false);
  return wire;
}

async function singleTrackMeasure(page, monitor) {
  await page.route('**/api/segment/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.includes('/paving/')) return route.fulfill({status: 503, contentType: 'application/json',
      body: JSON.stringify({code: 'offline_gap', message: '背景切片暂时不可用'})});
    return route.continue();
  });
  const pick = page.locator('[name="measure-start"]');
  const option = await pick.locator('option').nth(1).getAttribute('value');
  await pick.selectOption(option);
  await exact(page, 'measure-prepare').click();
  await page.waitForFunction(() =>
    document.querySelector('[data-measure-state]').textContent.includes('小节未齐备'));
  assert.equal(await exact(page, 'measure-play').isDisabled(), true);
  await page.unroute('**/api/segment/**');
}

async function issueThroughLostReply(page, origin) {
  let prior;
  await page.route('**/api/desk/*/issue', async route => {
    const reply = await route.fetch();
    assert.equal(reply.status(), 201);
    prior = await reply.json();
    await route.abort('failed');
  }, {times: 1});
  await exact(page, 'issue').click();
  const fallback = page.getByRole('button', {name: '核对原操作'});
  await fallback.waitFor();
  const replay = await operation(page, fallback, 'issue', 200);
  assert.deepEqual(replay, {...prior, reused: true});
  const entries = await page.request.get(origin + '/api/desk/arch/past').then(reply => reply.json());
  assert.equal(entries.length, 1);
  return replay.exhibition;
}

export async function rehearsal(page, origin, monitor) {
  await page.goto(origin, {waitUntil: 'load'});
  await exact(page, 'scene', 'arch').waitFor({state: 'visible'});
  const initial = await monitor.metrics();
  monitor.boundary('setup');
  await exact(page, 'scene', 'arch').click();
  await exact(page, 'desk', 'arch').waitFor();
  await controls(page, 'signal', {level: 100, pan: -100});
  await controls(page, 'texture', {level: 100, pan: -100, delay: 0});
  const strong = await operation(page, exact(page, 'save'), 'save');
  assert.equal(strong.signal.safe, false);
  await exact(page, 'audition').click();

  monitor.boundary('waveform');
  await exact(page, 'graph', 'chime').click();
  await page.getByRole('button', {name: /第一击/u}).waitFor();
  await page.waitForFunction(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) return false;
    return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some(x => x > 0);
  });

  monitor.boundary('unsafe-audio');
  const strongLabel = await rehear(page);
  const loudProof = await operation(page, exact(page, 'confirm'), 'hear');
  assert.equal(loudProof.rehearsal.full, true);
  monitor.boundary('review');
  await exact(page, 'gallery').click();
  await exact(page, 'issue').waitFor();
  assert.equal(await exact(page, 'issue').isDisabled(), true);

  monitor.boundary('revision');
  await controls(page, 'signal', {level: 65, pan: -27});
  await controls(page, 'texture', {source: 'paving', level: 48, pan: 39, delay: 115});
  const safe = await operation(page, exact(page, 'save'), 'save');
  assert.equal(safe.signal.safe, true);
  assert.equal(safe.rehearsal, null);
  assert.equal(await exact(page, 'issue').isDisabled(), true);
  await exact(page, 'audition').click();

  monitor.boundary('safe-audio');
  const safeLabel = await rehear(page);
  const approved = await operation(page, exact(page, 'confirm'), 'hear');
  const measureWire = await offlineMeasure(page, monitor, () => monitor.rows());
  monitor.boundary('measure-gap');
  await singleTrackMeasure(page, monitor);
  monitor.boundary('issue');
  await exact(page, 'gallery').click();
  await page.locator('input[name="exhibit"]').fill('门楼晚场');
  const released = await issueThroughLostReply(page, origin);

  await controls(page, 'signal', {level: 56});
  await operation(page, exact(page, 'save'), 'save');
  monitor.boundary('archived');
  await exact(page, 'archived', released.key).click();
  const archive = page.locator('#desk [data-audience]');
  await exact(archive, 'exhibition', released.key).waitFor();
  await exact(archive, 'slip').click();
  await archive.locator('.slip-row').first().waitFor();
  await archive.locator('p', {hasText: '完整试听 · '}).waitFor();
  const download = page.waitForEvent('download');
  await archive.getByRole('link', {name: '下载回执'}).click();
  const file = await download;
  assert.equal(file.suggestedFilename(), released.key + '.txt');
  const slip = await file.createReadStream();
  const pieces = [];
  for await (const piece of slip) pieces.push(piece);
  assert.match(Buffer.concat(pieces).toString(), /提示音 · 铜片试音/u);
  const restored = await rehear(page, archive);
  assert.equal(restored, safeLabel);
  const entry = await page.request.get(origin + '/api/exhibitions/' + released.key).then(reply => reply.json());
  assert.equal(entry.revision, safe.revision);
  assert.equal(entry.rehearsal.fingerprint, approved.rehearsal.fingerprint);
  return {
    initial, final: await monitor.metrics(),
    original: {strongLabel, firstBreach: strong.signal.firstBreach, safeLabel, restored,
      peaks: entry.rehearsal.peaks, key: entry.key, revision: entry.revision, fingerprint: entry.plan.fingerprint,
      measureWire},
    rows: monitor.rows(),
  };
}
