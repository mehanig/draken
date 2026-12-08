// Mutation testing by hand: Stryker makes small changes to src/evidence and src/workflow-learning and reports the
// changes no test notices. Stryker is installed into .test-artifacts, not into the project, because its own
// dependencies currently fail `npm audit`. The first full run took 71 minutes on 12 cores. Report: .test-artifacts/mutation/report.json
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..'), tools = path.join(root, '.test-artifacts/stryker');
const typescript = require('typescript/package.json').version;
const run = (command, args) => { const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' }); if (result.status !== 0) process.exit(result.status ?? 1); };
run('npm', ['install', '--prefix', tools, '--no-audit', '--no-fund', '--no-save', '@stryker-mutator/core@10.1.1', `typescript@${typescript}`]);
run(process.execPath, [path.join(tools, 'node_modules/@stryker-mutator/core/bin/stryker.js'), 'run', path.join(__dirname, 'mutation.config.json'), ...process.argv.slice(2)]);
