'use strict';

function makePrototypeApi() {
  const stamp = new Date().toISOString();
  const folders = [{ id: 1, name: '课程' }];
  const notes = [{ id: 'sample', body: '软件工程课设\n试着新建便签，然后返回列表。',
    folderId: 1, version: 1, updatedAt: stamp, deletedAt: null }];
  let folderSequence = 1;

  return async function request(path, { method = 'GET', body } = {}) {
    const url = new URL(path, 'http://prototype.local');
    const segments = url.pathname.split('/');
    const id = segments[3];
    if (segments[2] === 'folders') {
      if (method === 'GET') return folders.slice();
      const name = body.name.trim();
      if (!name || name.length > 40) throw new Error('文件夹名称须为 1 至 40 个字符单位。');
      if (folders.some(folder => folder.name.toLowerCase() === name.toLowerCase())) {
        throw new Error('文件夹名称已存在。');
      }
      const folder = { id: ++folderSequence, name };
      folders.push(folder);
      return folder;
    }
    if (!id) {
      const trash = url.searchParams.get('view') === 'trash';
      const folder = url.searchParams.get('folder');
      const query = url.searchParams.get('q')?.toLowerCase() || '';
      return notes.filter(note => Boolean(note.deletedAt) === trash &&
        (!folder || note.folderId === Number(folder)) && note.body.toLowerCase().includes(query))
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    }
    const note = notes.find(item => item.id === id);
    if (method === 'PUT') {
      if (!note && !body.body.length) return null;
      const data = { ...body, id, version: (note?.version || 0) + 1,
        updatedAt: new Date().toISOString(), deletedAt: null };
      if (note) Object.assign(note, data);
      else notes.unshift(data);
      return data;
    }
    if (!note) throw new Error('便签已找不到。');
    if (method === 'POST') {
      note.deletedAt = segments[4] === 'trash' ? new Date().toISOString() : null;
    }
    return { ...note };
  };
}
