import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {programmeDesk} from '../programme/desk.js';
import {webDesk} from '../service/http.js';
import {trace, standard} from '../tools/trace.js';

async function harness(build) {
  const desk = programmeDesk(':memory:');
  const running = webDesk(desk, resolve('dist', build));
  running.listen(0, '127.0.0.1');
  await once(running, 'listening');
  const browser = await chromium.launch({args: ['--no-sandbox', '--disable-dev-shm-usage']});
  const context = await browser.newContext({viewport: standard.viewport, isMobile: true, hasTouch: true});
  const page = await context.newPage();
  const origin = 'http://127.0.0.1:' + running.address().port;
  const monitor = await trace(context, page, origin);
  return {browser, context, page, origin, monitor, running, desk};
}

test('cached measure survives offline re-opening in both single and split builds', async t => {
  for (const build of ['single', 'split']) {
    const kit = await harness(build);
    t.after(async () => {
      await kit.browser.close();
      await new Promise((done, reject) => kit.running.close(error => error ? reject(error) : done()));
      kit.desk.close();
    });
    const {page, origin, monitor} = kit;
    await page.goto(origin, {waitUntil: 'load'});
    await page.locator('[data-scene="arch"]').click();
    await page.locator('[data-audition]').click();
    await page.locator('[data-measure-prepare]').waitFor();
    await page.locator('[data-measure-prepare]').click();
    await page.waitForFunction(() =>
      document.querySelector('[data-measure-state]').textContent.includes('可离线试听'));
    const onlineSegments = monitor.rows().filter(row => row.category === 'segment');
    assert.equal(onlineSegments.length, 2);
    assert.ok(onlineSegments.reduce((sum, row) => sum + row.wire, 0) <= 69000);

    await monitor.setOffline(true);
    await page.locator('[data-measure-play]').click();
    await page.waitForFunction(() =>
      document.querySelector('[data-measure-state]').textContent.includes('小节已播完'));

    await page.locator('[data-gallery]').click();
    await page.locator('[data-audition]').click();
    await page.locator('[data-measure-state]').waitFor();
    await page.waitForFunction(() =>
      document.querySelector('[data-measure-state]').textContent.includes('两轨切片均已齐备'));
    assert.match(await page.locator('[data-measure-record]').innerText(), /不是完整试听确认/u);
    await page.locator('[data-measure-play]').click();
    await page.waitForFunction(() =>
      document.querySelector('[data-measure-state]').textContent.includes('正在离线播放'));
    await page.waitForFunction(() =>
      document.querySelector('[data-measure-state]').textContent.includes('小节已播完'));
    const afterOffline = monitor.rows().filter(row => row.category === 'segment');
    assert.equal(afterOffline.length, 2, build + ' 断网复核不应再请求切片');
    await monitor.setOffline(false);
  }
});
