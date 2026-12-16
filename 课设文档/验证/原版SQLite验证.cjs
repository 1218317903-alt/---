const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const assert = require('node:assert/strict');

const source = resolve(__dirname, '../../micode-notes/src/net/micode/notes/data');
const helper = readFileSync(resolve(source, 'NotesDatabaseHelper.java'), 'utf8');
const contract = readFileSync(resolve(source, 'Notes.java'), 'utf8');
const constants = { 'TABLE.NOTE': 'note', 'TABLE.DATA': 'data' };
for (const section of ['NoteColumns', 'DataColumns', 'TextNote']) {
  const declaration = new RegExp('(?:class|interface)\\s+' + section + '\\b[^{]*\\{([\\s\\S]*?)^    }', 'm');
  const block = contract.match(declaration)[1];
  for (const [, key, value] of block.matchAll(/\bString\s+(\w+)\s*=\s*"([^"]+)";/g)) {
    constants[`${section}.${key}`] = value;
  }
}
constants['DataConstants.NOTE'] = constants['TextNote.CONTENT_ITEM_TYPE'];

const db = new DatabaseSync(':memory:');
try {
  for (const name of ['CREATE_NOTE_TABLE_SQL', 'CREATE_DATA_TABLE_SQL', 'DATA_UPDATE_NOTE_CONTENT_ON_INSERT_TRIGGER']) {
    const expression = helper.match(new RegExp('\\b' + name + '\\s*=\\s*([\\s\\S]*?);[ \\t]*\\r?$', 'm'))[1];
    const parts = expression.match(/"(?:\\.|[^"\\])*"|(?:TABLE|NoteColumns|DataColumns|DataConstants)\.\w+/g);
    const sql = parts.map(part => part.startsWith('"') ? JSON.parse(part) : constants[part]).join('');
    db.exec(sql);
  }

  for (const body of ['软件工程课设\n第二行正文', '   ']) {
    const id = db.prepare('INSERT INTO note (parent_id) VALUES (0)').run().lastInsertRowid;
    db.prepare('INSERT INTO data (note_id, mime_type, content) VALUES (?, ?, ?)').run(id, constants['DataConstants.NOTE'], body);
    const result = db.prepare('SELECT data.content, note.snippet FROM data JOIN note ON note._id = data.note_id WHERE note._id = ?').get(id);
    assert.deepEqual([result.content, result.snippet], [body, body]);
    console.log('正文和主表 snippet 一致：', JSON.stringify(body));
  }
} finally {
  db.close();
}
