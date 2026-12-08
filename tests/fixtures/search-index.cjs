const vec = require('sqlite-vec');
const { initHistoryStorage } = require('../../dist/memory/storage');

/** A search index that already holds these records, passages and vectors, in the layout Draken writes today. */
exports.seedIndex = (db, records, chunks, embeddings, fingerprint) => {
  vec.load(db); db.pragma('foreign_keys=ON'); initHistoryStorage(db, fingerprint);
  for (const r of records) { const { text: _text, ...metadata } = r; db.prepare('INSERT INTO records VALUES(?,?,?,?,?,?,?)').run(r.ref, JSON.stringify(metadata), r.session_id, r.sync_id, r.at, r.group, r.position); }
  for (const c of chunks) {
    const record = records.find(row => row.ref === c.ref), body = c.body ?? `${record.title}\n${record.role}\n${record.text.slice(c.offset, c.offset + 800)}`;
    if (db.prepare('INSERT OR IGNORE INTO passages(hash,embedded) VALUES(?,1)').run(c.hash).changes) {
      const id = db.prepare('SELECT id FROM passages WHERE hash=?').get(c.hash).id;
      db.prepare('INSERT INTO passage_vectors(rowid,embedding) VALUES(?,?)').run(BigInt(id), embeddings.find(e => e.hash === c.hash).embedding);
    }
    db.prepare('INSERT INTO chunk_links(id,ref,offset,passage_id) VALUES(?,?,?,?)').run(c.id, c.ref, c.offset, db.prepare('SELECT id FROM passages WHERE hash=?').get(c.hash).id);
    db.prepare('INSERT INTO words(rowid,body) VALUES(?,?)').run(c.id, body);
  }
};
