// Tests put a sync's saved items into states the application never writes: changed or removed after saving.
// The application only adds items, through the sync_items view; these go to the two tables behind it.
const evidenceId=(db,key,json)=>{
 const ref=JSON.parse(json).ref,body=ref===undefined?json:json.replace('"ref":'+JSON.stringify(ref),'"ref":""');
 const found=db.prepare('SELECT id FROM saved_evidence WHERE event_key=? AND body=?').get(key,body);
 return {ref:ref??null,id:found?found.id:Number(db.prepare('INSERT INTO saved_evidence(event_key,body) VALUES (?,?)').run(key,body).lastInsertRowid)};
};
/** Remove one item from a sync. */
exports.removeItem=(db,syncId,eventKey)=>db.prepare('DELETE FROM sync_item_links WHERE sync_id=? AND evidence_id IN (SELECT id FROM saved_evidence WHERE event_key=?)').run(syncId,eventKey);
/** Give one item of a sync other saved text, keeping its place among the sync's items. */
exports.replaceItem=(db,json,syncId,eventKey)=>{
 const saved=evidenceId(db,eventKey,json);
 const changed=db.prepare('UPDATE sync_item_links SET evidence_id=?,ref=? WHERE sync_id=? AND evidence_id IN (SELECT id FROM saved_evidence WHERE event_key=?)').run(saved.id,saved.ref,syncId,eventKey);
 if(changed.changes!==1)throw Error('The sync has no such item');
 if(db.prepare('SELECT evidence_json j FROM sync_items WHERE sync_id=? AND event_key=?').get(syncId,eventKey).j!==json)throw Error('The item does not read back as given');
};
