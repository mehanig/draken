// Mutation testing for chosen files: Stryker makes small wrong edits to the given source files, one at a time, and
// reports the edits that the given test files do not notice.
//   npm run test:mutation -- src/workflow-learning/graph.ts tests/workflow-graph.test.cjs
//   npm run test:mutation -- src/workflow-learning/graph.ts:86-114 tests/workflow-graph.test.cjs   (only lines 86 to 114)
// Give at least one file under src/ and at least one under tests/. Pass only the tests that exercise those sources:
// every edit re-runs all of them. Stryker is installed into .test-artifacts, not into the project, because its own
// dependencies currently fail `npm audit`. Report: .test-artifacts/mutation/report.json
const fs = require('node:fs'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..'), work = path.join(root, '.test-artifacts'), tools = path.join(work, 'stryker');
const files = process.argv.slice(2).map(file => path.relative(root, path.resolve(file)).split(path.sep).join('/'));
const sources = files.filter(file => /^src\/.+\.ts(:\d+-\d+)?$/.test(file)), tests = files.filter(file => /^tests\/.+\.cjs$/.test(file));
const unknown = files.filter(file => !sources.includes(file) && !tests.includes(file) || !fs.existsSync(path.join(root, file.replace(/:\d+-\d+$/, ''))));
if (!sources.length || !tests.length || unknown.length) {
  console.error(`Usage: npm run test:mutation -- src/<file>.ts[:first-last] [more sources] tests/<file>.cjs [more tests]${unknown.length ? `\nNot a source or test file here: ${unknown.join(', ')}` : ''}`);
  process.exit(1);
}
const config = path.join(work, 'mutation.config.json');
fs.mkdirSync(work, { recursive: true });
fs.writeFileSync(config, JSON.stringify({
  mutate: sources,
  // Most strings in the mutated folders are prompt text that no test can judge.
  mutator: { excludedMutations: ['StringLiteral'] },
  testRunner: 'command', buildCommand: 'npm run build:server', commandRunner: { command: `node --test ${tests.join(' ')}` },
  ignorePatterns: ['/dist', '/public', '/client', '/site', '/docs', '/.test-artifacts', '/runtime', '/tray', '/voice'],
  reporters: ['clear-text', 'json', 'progress'], jsonReporter: { fileName: '.test-artifacts/mutation/report.json' },
  tempDirName: '.test-artifacts/stryker-tmp', timeoutMS: 10000, concurrency: 4, clearTextReporter: { logTests: false, allowColor: false },
}, null, 2));
const run = (command, args) => { const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' }); if (result.status !== 0) process.exit(result.status ?? 1); };
run('npm', ['install', '--prefix', tools, '--no-audit', '--no-fund', '--no-save', '@stryker-mutator/core@10.1.1', `typescript@${require('typescript/package.json').version}`]);
run(process.execPath, [path.join(tools, 'node_modules/@stryker-mutator/core/bin/stryker.js'), 'run', config]);
