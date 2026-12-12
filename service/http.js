import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname, resolve} from 'node:path';
import {check, Invalid, whole} from '../programme/contract.js';
import {waveform, wav, signature, readPcm} from '../media/wave.js';
import {sourceInfo} from '../media/sources.js';
import {dispatchSlip} from '../programme/report.js';

const types = {
  '.js': 'text/javascript; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

function emit(response, status, type, body, headers = {}) {
  response.writeHead(status, {'content-type': type, ...headers});
  response.end(body);
}

function json(response, status, data) {
  emit(response, status, 'application/json; charset=utf-8', JSON.stringify(data), {'cache-control': 'no-store'});
}

async function object(request) {
  check(request.headers['content-type']?.split(';')[0] === 'application/json',
    'media_type', '请用 JSON 提交操作', 415);
  let size = 0;
  const buffers = [];
  for await (const buffer of request) {
    size += buffer.length;
    if (size <= 8192) buffers.push(buffer);
  }
  check(size <= 8192, 'too_large', '内容超出提交上限', 413);
  let value;
  try {
    value = JSON.parse(Buffer.concat(buffers).toString('utf8'));
  } catch {
    throw new Invalid('bad_json', '无法解析这个操作', 400);
  }
  check(value && typeof value === 'object' && !Array.isArray(value), 'bad_json', '请提交操作参数', 400);
  return value;
}

function sendAudio(request, response, id, generation) {
  const info = sourceInfo(id);
  check(info && info.generation === generation, 'unknown_audio', '没有该版本的音源', 404);
  const body = wav(id);
  const headers = {etag: '"' + signature(id) + '"', 'cache-control': 'public, max-age=31536000, immutable'};
  if (request.headers['if-none-match'] === headers.etag) {
    response.writeHead(304, headers);
    response.end();
    return;
  }
  emit(response, 200, 'audio/wav', body, {...headers, 'content-length': body.length});
}

function sendSegment(response, id, generation, search) {
  const info = sourceInfo(id);
  check(info && info.generation === generation, 'unknown_audio', '没有该版本的音源', 404);
  const params = new URLSearchParams(search);
  const from = Number(params.get('from'));
  const frames = Number(params.get('frames'));
  whole(from, 0, info.frames - 1, '切片起点');
  whole(frames, 1, info.frames, '切片长度');
  check(from + frames <= info.frames, 'bad_range', '切片超出音源范围', 422);
  const body = readPcm(id, from, frames);
  const etag = '"' + signature(id) + '-' + from + '-' + frames + '"';
  emit(response, 200, 'application/octet-stream', body, {
    etag, 'cache-control': 'public, max-age=31536000, immutable',
    'content-length': body.length, 'x-source-digest': signature(id),
  });
}

function readApi(request, response, path, desk) {
  if (path === '/api/scenes') return json(response, 200, desk.list());
  const work = path.match(/^\/api\/desk\/([a-z]+)(\/past)?$/u);
  if (work) return json(response, 200, work[2] ? desk.history(work[1]) : desk.desk(work[1]));
  const shown = path.match(/^\/api\/exhibitions\/([a-z]+-\d+)(\.txt)?$/u);
  if (shown) {
    const entry = desk.show(shown[1]);
    if (shown[2]) {
      return emit(response, 200, 'text/plain; charset=utf-8', dispatchSlip(entry), {
        'cache-control': 'no-store', 'content-disposition': 'attachment; filename="' + entry.key + '.txt"',
      });
    }
    return json(response, 200, entry);
  }
  const graph = path.match(/^\/api\/outline\/([a-z]+)\/(\d+)$/u);
  if (graph) {
    const info = sourceInfo(graph[1]);
    check(info, 'unknown_audio', '没有该音源', 404);
    const bins = Number(graph[2]);
    check(Number.isSafeInteger(bins) && bins >= 12 && bins <= 160, 'bad_bins', '波形查询范围不正确');
    return json(response, 200, {id: graph[1], generation: info.generation, bins: waveform(graph[1], bins)});
  }
  const segment = path.match(/^\/api\/segment\/([a-z]+)\/(\d+)\.pcm$/u);
  if (segment) return sendSegment(response, segment[1], Number(segment[2]), new URL(request.url, 'http://localhost').search);
  const audio = path.match(/^\/api\/audio\/([a-z]+)\/(\d+)\.wav$/u);
  check(audio, 'missing', '不存在这个入口', 404);
  return sendAudio(request, response, audio[1], Number(audio[2]));
}

async function asset(response, path, directory) {
  const file = path === '/' ? 'index.html' : path.slice(1);
  check(/^(?:chunks\/)?[\w-]+\.(?:js|html|css)$/u.test(file), 'missing', '不存在这个资源', 404);
  const body = await readFile(resolve(directory, file)).catch(error => {
    if (error.code === 'ENOENT') throw new Invalid('missing', '不存在这个资源', 404);
    throw error;
  });
  emit(response, 200, types[extname(file)], body, {
    'content-length': body.length,
    'cache-control': file.startsWith('chunks/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
}

export function webDesk(desk, directory) {
  return createServer(async (request, response) => {
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('content-security-policy',
      "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const path = new URL(request.url, 'http://localhost').pathname;
      if (request.method === 'POST') {
        const action = path.match(/^\/api\/desk\/([a-z]+)\/(save|hear|issue)$/u);
        check(action, 'missing', '没有这个办理入口', 404);
        const result = desk.perform(action[1], action[2], request.headers['x-operation'], await object(request));
        return json(response, result.reused ? 200 : 201, result);
      }
      check(request.method === 'GET', 'method', '该入口仅支持读取', 405);
      if (path.startsWith('/api/')) return readApi(request, response, path, desk);
      await asset(response, path, directory);
    } catch (error) {
      if (error instanceof Invalid) return json(response, error.status, {code: error.code, message: error.message});
      console.error(error);
      return json(response, 500, {code: 'server', message: '试播台暂时无法办理'});
    }
  });
}
