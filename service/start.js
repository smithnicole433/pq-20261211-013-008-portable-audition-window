import {resolve} from 'node:path';
import {programmeDesk} from '../programme/desk.js';
import {webDesk} from './http.js';

const build = process.env.SOUND_BUILD ?? 'split';
if (!['split', 'single'].includes(build)) throw new Error('无法启动该构建版本');
const desk = programmeDesk(process.env.SOUND_DB ?? 'soundscape.sqlite');
const running = webDesk(desk, resolve('dist', build));
running.listen(Number(process.env.PORT ?? 8080), '127.0.0.1', () => {
  console.log('声景试播台 http://127.0.0.1:' + running.address().port);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => running.close(() => desk.close()));
}
