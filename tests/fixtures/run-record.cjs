// Model-run accounting and summary nodes are internal records, not part of the sync API. Tests read them from the database.
const { getDb } = require('../../dist/db/schema');
const LATEST = "SELECT * FROM sync_runs WHERE sync_id=? AND (request_id IS NULL OR request_id NOT LIKE 'voice:%') ORDER BY id DESC LIMIT 1";
function latestRun(syncId) {
  const run = getDb().prepare(LATEST).get(syncId);
  return run && { ...run, metrics: JSON.parse(run.metrics_json) };
}
function runNodes(syncId) {
  const run = getDb().prepare(LATEST).get(syncId);
  return getDb().prepare('SELECT key,kind,label,status,children_json,source_count,error FROM sync_tree_nodes WHERE sync_id=? AND last_run_id IS ? ORDER BY rowid')
    .all(syncId, run?.id ?? null).map(({ children_json, ...node }) => ({ ...node, children: JSON.parse(children_json) }));
}
module.exports = { latestRun, runNodes };
