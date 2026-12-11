import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {copyFile, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {resolve, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {rollup} from 'rollup';

const root = fileURLToPath(new URL('../', import.meta.url));

function manifestFile(entry, contents) {
  return {
    url: entry.fileName,
    bytes: contents.length,
    gzip: gzipSync(contents).length,
    sha256: createHash('sha256').update(contents).digest('hex'),
    imports: [...entry.imports, ...entry.dynamicImports],
    sources: Object.keys(entry.modules).map(path => relative(root, path)).sort(),
  };
}

export async function bundle(output = resolve(root, 'dist')) {
  const record = {};
  const input = await rollup({input: resolve(root, 'console/main.js')});
  try {
    for (const preset of ['single', 'split']) {
      const directory = resolve(output, preset);
      await rm(directory, {force: true, recursive: true});
      await mkdir(directory, {recursive: true});
      const {output: entries} = await input.write({
        dir: directory, format: 'es', entryFileNames: 'main.js',
        chunkFileNames: 'chunks/[name]-[hash].js', inlineDynamicImports: preset === 'single',
      });
      record[preset] = await Promise.all(entries.filter(entry => entry.type === 'chunk')
        .map(async entry => manifestFile(entry, await readFile(resolve(directory, entry.fileName)))));
      for (const name of ['index.html', 'desk.css']) {
        await copyFile(resolve(root, 'console', name), resolve(directory, name));
      }
    }
  } finally {
    await input.close();
  }
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify(record, null, 2) + '\n');
  return record;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = await bundle();
  console.log('构建完成 · 整包 ' + result.single.length + ' 个脚本 · 拆包 ' + result.split.length + ' 个脚本');
}
