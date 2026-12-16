import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { cpus, platform, release } from 'node:os';
import { performance } from 'node:perf_hooks';

import { createNotesServer } from './server.mjs';
import { NoteStore } from './store.mjs';

const sampleSize = 500;
const repeats = 20;
const store = new NoteStore();
for (let index = 0; index < sampleSize; index++) {
  store.saveNote(randomUUID(), {
    body: `课程便签 ${index}\n测试关键词 ${index % 10}\n${'多行正文用于查询测试。'.repeat(12)}`,
    version: 0,
    folderId: null,
  });
}
const server = createNotesServer(store);
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/notes`;
  console.log(`${platform()} ${release()} · Node ${process.version} · ${cpus()[0].model}`);
  const runs = [
    ['列表', base, sampleSize],
    ['搜索', base + '?q=' + encodeURIComponent('测试关键词 3'), sampleSize / 10],
  ];
  for (const [label, url, count] of runs) {
    const measure = async () => {
      const start = performance.now();
      const res = await fetch(url);
      assert.equal(res.status, 200);
      assert.equal((await res.json()).length, count);
      return performance.now() - start;
    };
    await measure();
    const times = [];
    for (let i = 0; i < repeats; i++) times.push(await measure());
    times.sort((a, b) => a - b);
    const p95 = times[Math.ceil(.95 * times.length) - 1];
    const max = times.at(-1);
    console.log(`${label}：${sampleSize} 条数据，${repeats} 次，P95 ${p95.toFixed(2)} ms，最大 ${max.toFixed(2)} ms`);
    assert.ok(p95 <= 200, `${label}响应超过 200 ms 目标`);
  }
} finally {
  if (server.listening) await new Promise(resolve => server.close(resolve));
  store.close();
}
