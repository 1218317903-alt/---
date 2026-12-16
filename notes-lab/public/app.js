'use strict';

const elements = Object.fromEntries([
  'layout', 'sidebar', 'brand', 'all-notes', 'trash-notes', 'add-folder', 'folder-list',
  'notebook', 'list-heading', 'search', 'new-note', 'list-error', 'notes',
  'empty-state', 'empty-title', 'empty-detail', 'editor', 'editor-heading',
  'save-note', 'editor-error', 'editor-folder', 'count', 'body', 'note-action', 'discard-draft',
  'folder-dialog', 'folder-form', 'folder-name', 'folder-error', 'cancel-folder', 'confirm-folder',
].map(id => [id, document.getElementById(id)]));
const el = id => elements[id];
const prototypeMode = window.location.protocol === 'file:';
const request = prototypeMode ? makePrototypeApi() : httpRequest;
const dateLabel = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const folderOrder = new Intl.Collator('zh-CN');
let folders = [];
let folderId = null;
let view = 'active';
let editing = null;
let busy = false;
let openSequence = 0;
let listSequence = 0;
let searchTimer;

async function httpRequest(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error('无法连接便签服务，请确认服务运行后重试。');
  }
  if (response.status === 204) return null;
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error('便签服务返回了无法读取的结果，请重试。');
  }
  if (!response.ok) throw new Error(payload.error || '操作失败，请重试。');
  return payload;
}

function setError(id, message = '') {
  el(id).textContent = message;
  el(id).hidden = !message;
}

function currentFolderName(id) {
  return folders.find(folder => folder.id === id)?.name;
}

function orderFolders(items) {
  return items.toSorted((left, right) => folderOrder.compare(left.name, right.name) || left.id - right.id);
}

function selectList(nextView = 'active', nextFolder = null, resetSearch = true) {
  if (view !== nextView || folderId !== nextFolder) {
    el('notes').replaceChildren();
    el('empty-state').hidden = true;
  }
  view = nextView;
  folderId = nextFolder;
  if (resetSearch) el('search').value = '';
  renderNavigation();
  return loadNotes();
}

function renderNavigation() {
  const isTrash = view === 'trash';
  el('list-heading').textContent = isTrash ? '回收站' : currentFolderName(folderId) || '全部便签';
  el('all-notes').classList.toggle('current', !isTrash && folderId === null);
  el('trash-notes').classList.toggle('current', isTrash);
  el('all-notes').setAttribute('aria-pressed', String(!isTrash && folderId === null));
  el('trash-notes').setAttribute('aria-pressed', String(isTrash));
  el('new-note').hidden = isTrash;
  el('folder-list').replaceChildren(...folders.map(folder => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'nav-item';
    const active = view === 'active' && folderId === folder.id;
    button.classList.toggle('current', active);
    button.setAttribute('aria-pressed', String(active));
    button.textContent = folder.name;
    button.addEventListener('click', () => navigateList('active', folder.id));
    return button;
  }));
}

async function navigateList(nextView, nextFolder) {
  if (editing) {
    showEditorNotice();
    return;
  }
  openSequence++;
  await selectList(nextView, nextFolder);
}

function showEditorNotice() {
  const message = editing?.deletedAt ? '请先返回列表。' : '请先点击「返回并保存」。';
  setError('editor-error', message);
  el('save-note').focus();
}

async function loadNotes() {
  const sequence = ++listSequence;
  const query = el('search').value.trim();
  const params = new URLSearchParams({ view });
  if (folderId !== null) params.set('folder', String(folderId));
  if (query) params.set('q', query);
  setError('list-error');
  try {
    const notes = await request(`/api/notes?${params}`);
    if (sequence !== listSequence) return;
    el('notes').replaceChildren(...notes.map(makeCard));
    const empty = notes.length === 0;
    el('empty-state').hidden = !empty;
    if (empty) {
      el('empty-title').textContent = query ? '没有匹配的便签' : view === 'trash' ? '回收站为空' : '还没有便签';
      el('empty-detail').textContent = query ? '试试其他关键词。' : view === 'trash' ? '移入回收站的便签会出现在这里。' : '点击「新建便签」写下想记住的事。';
    }
  } catch (error) {
    if (sequence === listSequence) setError('list-error', error.message);
  }
}

function makeCard(note) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'note-card';
  const [heading, ...rest] = note.body.trim().split(/\r?\n/);
  const title = document.createElement('span');
  title.className = 'note-card-title';
  title.textContent = heading || '无标题';
  const preview = document.createElement('span');
  preview.className = 'note-card-body';
  preview.textContent = rest.join('\n').trim();
  const meta = document.createElement('span');
  meta.className = 'note-meta';
  meta.textContent = [currentFolderName(note.folderId), dateLabel.format(new Date(note.deletedAt || note.updatedAt))].filter(Boolean).join(' · ');
  button.append(title, preview, meta);
  button.addEventListener('click', async () => {
    const sequence = ++openSequence;
    try {
      const latest = await request(`/api/notes/${note.id}`);
      if (sequence === openSequence) openEditor(latest);
    } catch (error) {
      if (sequence === openSequence) setError('list-error', error.message);
    }
  });
  return button;
}

function openEditor(note) {
  editing = note;
  const readonly = Boolean(note.deletedAt);
  el('layout').classList.add('editing');
  el('notebook').hidden = true;
  el('editor').hidden = false;
  el('editor-heading').textContent = readonly ? '回收站便签' : note.version ? '编辑便签' : '新建便签';
  el('save-note').textContent = readonly ? '返回列表' : '返回并保存';
  el('body').value = note.body;
  el('body').readOnly = readonly;
  el('editor-folder').replaceChildren(new Option('无文件夹', ''), ...folders.map(folder => new Option(folder.name, String(folder.id))));
  el('editor-folder').value = note.folderId === null ? '' : String(note.folderId);
  el('editor-folder').disabled = readonly;
  el('note-action').hidden = note.version === 0;
  el('note-action').textContent = readonly ? '恢复便签' : '移入回收站';
  el('discard-draft').hidden = true;
  updateCount();
  setError('editor-error');
  if (readonly) el('save-note').focus();
  else el('body').focus();
}

function updateCount() {
  el('count').textContent = `${el('body').value.length} / 20000`;
}

function newId() {
  return globalThis.crypto.randomUUID();
}

async function closeEditor({ nextFolder = folderId, resetSearch = false } = {}) {
  editing = null;
  el('layout').classList.remove('editing');
  el('editor').hidden = true;
  el('notebook').hidden = false;
  await selectList(view, nextFolder, resetSearch);
  (view === 'trash' ? el('trash-notes') : el('new-note')).focus();
}

async function runEditorAction(action) {
  if (busy) return;
  busy = true;
  const buttons = ['save-note', 'note-action', 'discard-draft'];
  for (const id of buttons) el(id).disabled = true;
  el('body').readOnly = true;
  el('editor-folder').disabled = true;
  setError('editor-error');
  try {
    await action();
  } catch (error) {
    setError('editor-error', error.message);
    if (editing && !editing.deletedAt) {
      el('discard-draft').hidden = false;
      el('body').focus();
    }
  } finally {
    busy = false;
    for (const id of buttons) el(id).disabled = false;
    const readonly = Boolean(editing?.deletedAt);
    el('body').readOnly = readonly;
    el('editor-folder').disabled = readonly;
  }
}

function readEditor() {
  const selection = el('editor-folder').value;
  return { body: el('body').value, folderId: selection ? Number(selection) : null };
}

function draftChanged({ body, folderId } = readEditor()) {
  return editing.body !== body || editing.folderId !== folderId;
}

function saveNote() {
  if (!editing) return;
  return runEditorAction(async () => {
    const note = editing;
    const draft = readEditor();
    const { body, folderId: nextFolder } = draft;
    if (note.deletedAt || (!note.version && !body.length) ||
        (note.version && !draftChanged(draft))) {
      await closeEditor();
      return;
    }
    await request(`/api/notes/${note.id}`, { method: 'PUT', body: { body, folderId: nextFolder, version: note.version } });
    await closeEditor({ nextFolder: folderId === null ? null : nextFolder, resetSearch: true });
  });
}

async function init() {
  try {
    folders = orderFolders(await request('/api/folders'));
    renderNavigation();
  } catch (error) {
    renderNavigation();
    setError('list-error', error.message);
    return;
  }
  await loadNotes();
}

el('all-notes').addEventListener('click', () => navigateList('active', null));
el('brand').addEventListener('click', () => navigateList('active', null));
el('trash-notes').addEventListener('click', () => navigateList('trash', null));
el('new-note').addEventListener('click', () => {
  openSequence++;
  openEditor({ id: newId(), body: '', folderId, version: 0, deletedAt: null });
});
el('body').addEventListener('input', updateCount);
el('save-note').addEventListener('click', saveNote);
el('discard-draft').addEventListener('click', () => {
  if (editing && !busy && (!draftChanged() || window.confirm('放弃未保存的修改并返回列表吗？'))) {
    return runEditorAction(() => closeEditor());
  }
});
el('note-action').addEventListener('click', () => {
  if (!editing || busy) return;
  if (!editing.deletedAt && draftChanged() &&
      !window.confirm('移入回收站会放弃未保存的修改。继续吗？')) return;
  return runEditorAction(async () => {
    await request(`/api/notes/${editing.id}/${editing.deletedAt ? 'restore' : 'trash'}`, { method: 'POST' });
    await closeEditor();
  });
});
el('search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadNotes, 100);
});
el('add-folder').addEventListener('click', () => {
  if (editing) { showEditorNotice(); return; }
  el('folder-name').value = '';
  setError('folder-error');
  el('folder-dialog').showModal();
});
el('cancel-folder').addEventListener('click', () => el('folder-dialog').close());
el('folder-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = el('confirm-folder');
  if (button.disabled) return;
  button.disabled = true;
  setError('folder-error');
  try {
    const folder = await request('/api/folders', { method: 'POST', body: { name: el('folder-name').value } });
    folders = orderFolders([...folders, folder]);
    el('folder-dialog').close();
    await selectList('active', folder.id);
  } catch (error) {
    setError('folder-error', error.message);
    el('folder-name').focus();
  } finally {
    button.disabled = false;
  }
});
init();
