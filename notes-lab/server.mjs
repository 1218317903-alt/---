import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AppError, NoteStore } from './store.mjs';

const root = new URL('.', import.meta.url);
const files = new Map([
  ['/', ['prototype.html', 'text/html; charset=utf-8']],
  ['/public/styles.css', ['public/styles.css', 'text/css; charset=utf-8']],
  ['/public/prototype.js', ['public/prototype.js', 'text/javascript; charset=utf-8']],
  ['/public/app.js', ['public/app.js', 'text/javascript; charset=utf-8']],
]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const maxJsonBytes = 160_000;

function response(res, status, data, type = 'application/json; charset=utf-8', head = false) {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
  });
  if (status === 204 || head) return res.end();
  return res.end(type.startsWith('application/json') ? JSON.stringify(data) : data);
}

async function readInput(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new AppError(415, '请提交 JSON 数据。');
  }
  if (Number(req.headers['content-length']) > maxJsonBytes) throw new AppError(413, '提交内容过长。');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxJsonBytes) throw new AppError(413, '提交内容过长。');
    chunks.push(chunk);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new AppError(400, 'JSON 数据格式错误。');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AppError(400, '需要提交 JSON 对象。');
  return value;
}

function isFolderId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function noteInput({ body, folderId, version }) {
  if (typeof body !== 'string' || body.length > 20_000) throw new AppError(400, '正文最多 20000 个字符单位。');
  if (folderId !== null && !isFolderId(folderId)) throw new AppError(400, '无效的文件夹标识。');
  if (!Number.isSafeInteger(version) || version < 0) throw new AppError(400, '无效的便签版本。');
  return { body, folderId, version };
}

function queryNotes(params) {
  const view = params.get('view') ?? 'active';
  const q = (params.get('q') ?? '').trim();
  const rawFolder = params.get('folder');
  const folder = rawFolder === null ? null : Number(rawFolder);
  if (view !== 'active' && view !== 'trash') throw new AppError(400, '无效的便签视图。');
  if (q.length > 200) throw new AppError(400, '搜索关键词过长。');
  if (folder !== null && (!/^\d+$/.test(rawFolder) || !isFolderId(folder) || view === 'trash')) {
    throw new AppError(400, '无效的文件夹筛选。');
  }
  return { view, folder, q };
}

function localOrigin(req) {
  const host = req.headers.host;
  if (typeof host !== 'string' || !/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host)) {
    throw new AppError(403, '便签服务仅供本机访问。');
  }
  const origin = 'http://' + host.toLowerCase();
  if (req.headers['sec-fetch-site'] === 'cross-site' ||
      (req.headers.origin && req.headers.origin.toLowerCase() !== origin)) {
    throw new AppError(403, '只接受便签页面发起的请求。');
  }
  return origin;
}

async function api(req, res, url, store) {
  const path = url.pathname;
  const method = req.method;
  if (path === '/api/folders') {
    if (method === 'GET') return response(res, 200, store.listFolders());
    if (method === 'POST') {
      const { name } = await readInput(req);
      const value = typeof name === 'string' ? name.trim() : '';
      if (!value || value.length > 40) throw new AppError(400, '文件夹名称须为 1 至 40 个字符单位。');
      return response(res, 201, store.createFolder(value));
    }
  }
  if (path === '/api/notes' && method === 'GET') {
    return response(res, 200, store.listNotes(queryNotes(url.searchParams)));
  }
  const match = /^\/api\/notes\/([^/]+)(?:\/(trash|restore))?$/.exec(path);
  if (!match) throw new AppError(404, '没有这个接口。');
  const [, id, action] = match;
  if (!uuidPattern.test(id)) throw new AppError(400, '无效的便签标识。');
  if (!action && method === 'GET') return response(res, 200, store.getNote(id));
  if (!action && method === 'PUT') {
    const note = store.saveNote(id, noteInput(await readInput(req)));
    return response(res, note ? 200 : 204, note);
  }
  if (action && method === 'POST') return response(res, 200, store.setTrashed(id, action === 'trash'));
  throw new AppError(405, '不支持此请求方式。');
}

export function createNotesServer(store) {
  return createServer(async (req, res) => {
    try {
      const origin = localOrigin(req);
      const url = new URL(req.url, origin);
      if (url.origin !== origin) throw new AppError(400, '无效的请求地址。');
      if (url.pathname.startsWith('/api/')) return await api(req, res, url, store);
      const file = files.get(url.pathname);
      if (!file) throw new AppError(404, '页面不存在。');
      if (!['GET', 'HEAD'].includes(req.method)) throw new AppError(405, '不支持此请求方式。');
      return response(res, 200, readFileSync(new URL(file[0], root)), file[1], req.method === 'HEAD');
    } catch (error) {
      if (!(error instanceof AppError)) console.error(error);
      if (!res.headersSent) {
        req.resume();
        response(res, error instanceof AppError ? error.status : 500,
          { error: error instanceof AppError ? error.message : '便签服务暂时无法完成操作，请重试。' });
      }
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const filename = process.env.NOTES_DB || fileURLToPath(new URL('./data/notes.sqlite', root));
  const port = Number(process.env.NOTES_PORT || 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('NOTES_PORT 必须为 1 至 65535 的整数。');
  mkdirSync(dirname(resolve(filename)), { recursive: true });
  const store = new NoteStore(filename);
  const server = createNotesServer(store);
  server.once('close', () => store.close());
  server.on('error', error => { console.error(error.message); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`便签本已启动：http://127.0.0.1:${port}/`));
}
