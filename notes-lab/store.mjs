import { DatabaseSync } from 'node:sqlite';

const noteColumns = `id, body, folder_id AS folderId, created_at AS createdAt,
  updated_at AS updatedAt, deleted_at AS deletedAt, version`;

export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export class NoteStore {
  constructor(filename = ':memory:') {
    this.db = new DatabaseSync(filename, { enableForeignKeyConstraints: true });
    this.db.exec(`
      PRAGMA busy_timeout = 3000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS folders (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY NOT NULL,
        body TEXT NOT NULL,
        folder_id INTEGER REFERENCES folders(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        version INTEGER NOT NULL CHECK (version > 0)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS notes_folder_idx ON notes(folder_id);
      CREATE INDEX IF NOT EXISTS notes_order_idx ON notes(deleted_at, updated_at DESC);
    `);
  }

  close() {
    this.db.close();
  }

  transaction(action) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  listFolders() {
    return this.db.prepare('SELECT id, name FROM folders ORDER BY name, id').all();
  }

  createFolder(name) {
    const folder = this.db.prepare(`INSERT INTO folders(name) VALUES (?)
      ON CONFLICT(name) DO NOTHING RETURNING id, name`).get(name);
    if (!folder) throw new AppError(409, '文件夹名称已存在。');
    return folder;
  }

  findNote(id) {
    return this.db.prepare(`SELECT ${noteColumns} FROM notes WHERE id = ?`).get(id);
  }

  getNote(id) {
    const note = this.findNote(id);
    if (!note) throw new AppError(404, '便签已找不到。');
    return note;
  }

  listNotes({ view, folder, q }) {
    const inTrash = view === 'trash';
    const filters = [inTrash ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL'];
    const params = [];
    if (folder !== null) {
      filters.push('folder_id = ?');
      params.push(folder);
    }
    if (q) {
      filters.push('instr(lower(body), lower(?)) > 0');
      params.push(q);
    }
    const date = inTrash ? 'deleted_at' : 'updated_at';
    return this.db.prepare(`SELECT ${noteColumns} FROM notes
      WHERE ${filters.join(' AND ')} ORDER BY ${date} DESC, rowid DESC`).all(...params);
  }

  saveNote(id, { body, folderId, version }) {
    return this.transaction(() => {
      const current = this.findNote(id);
      if (current?.deletedAt) throw new AppError(409, '便签已在回收站，请先恢复。');
      if (current && current.body === body && current.folderId === folderId) return current;
      if (version !== (current?.version ?? 0)) {
        throw new AppError(409, '便签已在其他页面修改。请复制当前正文，重新打开便签后再保存。');
      }
      if (!current && body.length === 0) return null;
      if (folderId !== null && !this.db.prepare('SELECT 1 FROM folders WHERE id = ?').get(folderId)) {
        throw new AppError(400, '文件夹不存在，请重新选择。');
      }
      const now = new Date().toISOString();
      if (!current) {
        return this.db.prepare(`INSERT INTO notes(id, body, folder_id, created_at, updated_at, version)
          VALUES (?, ?, ?, ?, ?, 1) RETURNING ${noteColumns}`).get(id, body, folderId, now, now);
      }
      return this.db.prepare(`UPDATE notes SET body = ?, folder_id = ?, updated_at = ?, version = version + 1
        WHERE id = ? RETURNING ${noteColumns}`).get(body, folderId, now, id);
    });
  }

  setTrashed(id, trashed) {
    return this.transaction(() => {
      const note = this.getNote(id);
      if (Boolean(note.deletedAt) === trashed) return note;
      const now = new Date().toISOString();
      return this.db.prepare(`UPDATE notes SET deleted_at = ?, updated_at = ?, version = version + 1
        WHERE id = ? RETURNING ${noteColumns}`).get(trashed ? now : null, now, id);
    });
  }
}
