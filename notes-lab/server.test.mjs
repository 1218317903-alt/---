import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createNotesServer } from './server.mjs';
import { NoteStore } from './store.mjs';

async function launch(filename) {
  const store = new NoteStore(filename);
  const server = createNotesServer(store);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    async close() {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      store.close();
    },
    async request(path, method = 'GET', value) {
      const result = await fetch(base + path, {
        method,
        ...(value !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) } : {}),
      });
      return [result.status, result.status === 204 ? null : await result.json()];
    },
    endpoint: base,
  };
}

async function withServer(t) {
  const instance = await launch();
  t.after(() => instance.close());
  return instance.request;
}

const input = (body, version = 0, folderId = null) => ({ body, version, folderId });
const path = id => `/api/notes/${id}`;

test('T-01 saves one multiline note and survives a restarted database and server', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'notes-course-'));
  const filename = join(dir, 'notes.sqlite');
  let instance = await launch(filename);
  t.after(async () => {
    await instance?.close();
    for (const suffix of ['', '-shm', '-wal']) await rm(filename + suffix, { force: true });
    await rmdir(dir);
  });
  const id = randomUUID();
  const body = '课设\r\n保留中文、emoji 🙂 和末尾空白  ';
  const [status, first] = await instance.request(path(id), 'PUT', input(body));
  assert.equal(status, 200);
  assert.equal(first.body, body);
  assert.equal(first.version, 1);
  await instance.close();
  instance = null;
  instance = await launch(filename);
  const [readStatus, persisted] = await instance.request(path(id));
  assert.equal(readStatus, 200);
  assert.deepEqual(persisted, first);
  const [, list] = await instance.request('/api/notes');
  assert.deepEqual(list.map(note => note.id), [id]);
});

test('T-02 skips empty creation, preserves spaces, accepts existing empty edit, and enforces bounds', async t => {
  const request = await withServer(t);
  const emptyId = randomUUID();
  assert.deepEqual(await request(path(emptyId), 'PUT', input('')), [204, null]);
  assert.equal((await request(path(emptyId)))[0], 404);
  const spaceId = randomUUID();
  assert.equal((await request(path(spaceId), 'PUT', input('   ')))[1].body, '   ');
  assert.equal((await request(path(spaceId), 'PUT', input('', 1)))[1].body, '');
  const edge = randomUUID();
  assert.equal((await request(path(edge), 'PUT', input('中'.repeat(20_000))))[0], 200);
  assert.equal((await request(path(edge), 'PUT', input('中'.repeat(20_001), 1)))[0], 400);
  assert.equal((await request(path(edge)))[1].body.length, 20_000);
});

test('T-03 treats repeated saves as idempotent and rejects stale content', async t => {
  const request = await withServer(t);
  const id = randomUUID();
  const original = input('同一条便签');
  const [first, second] = await Promise.all([request(path(id), 'PUT', original), request(path(id), 'PUT', original)]);
  assert.deepEqual(second, first);
  assert.equal((await request(path(id), 'PUT', input('被拒绝的旧请求')))[0], 409);
  assert.equal((await request(path(id), 'PUT', input('新版本', 1)))[1].version, 2);
  assert.equal((await request(path(id), 'PUT', input('旧标签页的编辑', 1)))[0], 409);
  assert.equal((await request('/api/notes'))[1].length, 1);
  assert.equal((await request(path(id)))[1].body, '新版本');
});

test('T-04 searches complete text and treats wildcard characters literally', async t => {
  const request = await withServer(t);
  const one = randomUUID();
  const two = randomUUID();
  await request(path(one), 'PUT', input('标题\n查找%_ KEYword'));
  await request(path(two), 'PUT', input('另一条\nkeyword'));
  assert.deepEqual((await request('/api/notes?q=' + encodeURIComponent('%_')))[1].map(n => n.id), [one]);
  assert.equal((await request('/api/notes?q=keyword'))[1].length, 2);
  assert.equal((await request('/api/notes?q=' + encodeURIComponent('  ')))[1].length, 2);
  await request(path(one), 'PUT', input('新标题\n去掉原关键词', 1));
  assert.deepEqual((await request('/api/notes?q=keyword'))[1].map(n => n.id), [two]);
  await request(path(two) + '/trash', 'POST');
  assert.equal((await request('/api/notes?q=keyword'))[1].length, 0);
  assert.deepEqual((await request('/api/notes?view=trash&q=keyword'))[1].map(n => n.id), [two]);
});

test('T-05 creates folders, rejects invalid and duplicate names, and filters records', async t => {
  const request = await withServer(t);
  assert.equal((await request('/api/folders', 'POST', { name: '  ' }))[0], 400);
  const [status, folder] = await request('/api/folders', 'POST', { name: '  Course  ' });
  assert.equal(status, 201);
  assert.equal(folder.name, 'Course');
  assert.equal((await request('/api/folders', 'POST', { name: 'course' }))[0], 409);
  assert.equal((await request('/api/folders', 'POST', { name: '长'.repeat(41) }))[0], 400);
  const id = randomUUID();
  assert.equal((await request(path(id), 'PUT', input('课程记录', 0, 9001)))[0], 400);
  await request(path(id), 'PUT', input('课程记录', 0, folder.id));
  await request(path(randomUUID()), 'PUT', input('未分类'));
  assert.deepEqual((await request(`/api/notes?folder=${folder.id}`))[1].map(n => n.id), [id]);
  assert.deepEqual((await request(`/api/notes?folder=${folder.id}&q=课程`))[1].map(n => n.id), [id]);
  assert.equal((await request('/api/notes?folder=1e0'))[0], 400);
  await request(path(id), 'PUT', input('课程记录', 1));
  assert.equal((await request(`/api/notes?folder=${folder.id}`))[1].length, 0);
  assert.equal((await request(path(id)))[1].folderId, null);
});

test('T-06 trashes a note exactly once and restores the original folder', async t => {
  const request = await withServer(t);
  const [, folder] = await request('/api/folders', 'POST', { name: '实验' });
  const id = randomUUID();
  await request(path(id), 'PUT', input('笔记', 0, folder.id));
  const [, removed] = await request(path(id) + '/trash', 'POST');
  assert.ok(removed.deletedAt);
  assert.deepEqual((await request(path(id) + '/trash', 'POST'))[1], removed);
  assert.equal((await request('/api/notes'))[1].length, 0);
  assert.equal((await request('/api/notes?view=trash'))[1].length, 1);
  assert.equal((await request(path(id), 'PUT', input('回收站编辑', removed.version, folder.id)))[0], 409);
  const [, restored] = await request(path(id) + '/restore', 'POST');
  assert.equal(restored.deletedAt, null);
  assert.equal(restored.folderId, folder.id);
  assert.equal((await request('/api/notes?view=trash'))[1].length, 0);
  assert.equal((await request(`/api/notes?folder=${folder.id}`))[1].length, 1);
});

test('invalid input fails without creating records and HTML entry is served', async t => {
  const service = await launch();
  t.after(() => service.close());
  const html = await fetch(service.endpoint + '/');
  assert.equal(html.status, 200);
  assert.match(await html.text(), /返回并保存/);
  assert.equal((await service.request('/api/notes/bad-id'))[0], 400);
  assert.equal((await service.request('/api/notes?view=unknown'))[0], 400);
  assert.equal((await service.request(path(randomUUID()), 'PUT', null))[0], 400);
  assert.deepEqual((await service.request('/api/notes'))[1], []);
});
