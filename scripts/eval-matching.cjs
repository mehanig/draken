// Runs the saved workflow-identity evaluation: eight synthetic pairs with expected answers fixed in
// tests/fixtures/workflow-identity-cases.cjs. Without --run it only prints the plan. With --run it calls the
// configured model through pi (at most sixteen calls) and prints how many cases passed.
const fs = require('node:fs'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..'), cli = path.join(root, 'dist/cli.js');
if (!fs.existsSync(cli)) { console.error('Build first: npm run build:server'); process.exit(1); }
const { examples } = require(path.join(root, 'tests/fixtures/workflow-identity-cases.cjs'));
const file = path.join(root, '.test-artifacts/workflow-identity-cases.json');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify({ cases: examples() }));
process.exitCode = spawnSync(process.execPath, [cli, 'matching-pilot', '--cases', file, ...process.argv.slice(2)], { stdio: 'inherit' }).status ?? 1;
