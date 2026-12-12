export const standard = {
  viewport: {width: 393, height: 852},
  cpu: 3,
  latency: 70,
  downloadThroughput: 360000,
  uploadThroughput: 110000,
};

export function kind(path) {
  if (path.startsWith('/api/segment/')) return 'segment';
  if (path.endsWith('.wav')) return 'audio';
  if (path.startsWith('/api/outline/')) return 'waveform';
  if (path.endsWith('.js')) return 'script';
  if (path.startsWith('/api/')) return 'api';
  return 'other';
}

export async function trace(context, page, origin) {
  const cdp = await context.newCDPSession(page);
  const all = [];
  const active = new Map();
  let phase = 'entry';
  await cdp.send('Network.enable');
  await cdp.send('Performance.enable');
  await cdp.send('Network.setCacheDisabled', {cacheDisabled: true});
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: standard.latency,
    downloadThroughput: standard.downloadThroughput, uploadThroughput: standard.uploadThroughput,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', {rate: standard.cpu});
  cdp.on('Network.requestWillBeSent', info => {
    const url = new URL(info.request.url);
    if (url.origin !== origin || url.pathname === '/favicon.ico') return;
    active.set(info.requestId, {phase, path: url.pathname, method: info.request.method,
      category: kind(url.pathname), started: info.timestamp});
  });
  cdp.on('Network.responseReceived', ({requestId, response, timestamp}) => {
    const row = active.get(requestId);
    if (row) {
      row.status = response.status;
      row.firstByteMs = Math.round(1000 * (timestamp - row.started));
    }
  });
  cdp.on('Network.loadingFinished', ({requestId, timestamp, encodedDataLength}) => {
    const row = active.get(requestId);
    if (row) {
      all.push({...row, wire: encodedDataLength, durationMs: Math.round(1000 * (timestamp - row.started))});
      active.delete(requestId);
    }
  });
  cdp.on('Network.loadingFailed', ({requestId, timestamp, errorText}) => {
    const row = active.get(requestId);
    if (row) {
      all.push({...row, wire: 0, error: errorText, durationMs: Math.round(1000 * (timestamp - row.started))});
      active.delete(requestId);
    }
  });

  await page.addInitScript(() => {
    window.soundMetrics = {paint: {}, layout: []};
    for (const type of ['layout-shift', 'paint']) {
      if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (entry.entryType === 'paint') window.soundMetrics.paint[entry.name] = entry.startTime;
          else if (!entry.hadRecentInput) window.soundMetrics.layout.push({at: entry.startTime, value: entry.value});
        }
      }).observe({type, buffered: true});
    }
  });
  return {
    boundary(name) { phase = name; },
    rows() { return all.slice(); },
    async setOffline(offline) {
      await cdp.send('Network.emulateNetworkConditions', {
        offline, latency: standard.latency,
        downloadThroughput: standard.downloadThroughput, uploadThroughput: standard.uploadThroughput,
      });
    },
    async metrics() {
      const {metrics} = await cdp.send('Performance.getMetrics');
      const values = Object.fromEntries(metrics.filter(item => ['ScriptDuration', 'TaskDuration',
        'JSHeapUsedSize'].includes(item.name)).map(item => [item.name, item.value]));
      const display = await page.evaluate(() => ({
        ...window.soundMetrics, viewport: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth,
      }));
      return {values, display};
    },
  };
}

export function phases(rows) {
  const report = {};
  for (const item of rows) {
    const group = report[item.phase] ??= {};
    const cell = group[item.category] ??= {wire: 0, count: 0, failed: 0};
    cell.wire += item.wire;
    cell.count++;
    if (item.error || (item.status ?? 0) >= 400) cell.failed++;
  }
  return report;
}

export function stability(shifts) {
  let sum = 0;
  let greatest = 0;
  let first = -Infinity;
  let previous = -Infinity;
  for (const {at, value} of shifts) {
    if (at - previous >= 1000 || at - first >= 5000) {
      sum = 0;
      first = at;
    }
    sum += value;
    greatest = Math.max(greatest, sum);
    previous = at;
  }
  return greatest;
}

export function waterfall(rows) {
  if (!rows.length) return [];
  const origin = Math.min(...rows.map(row => row.started));
  return [...rows].sort((a, b) => a.started - b.started)
    .map(({started, ...item}) => ({atMs: Math.round((started - origin) * 1000), ...item}));
}
