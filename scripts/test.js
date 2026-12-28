// Runs the TypeScript tests, then the Python tests.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
const venv = path.join(repo, 'examples', 'sample_project', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
if (!fs.existsSync(venv)) {
  console.error('The tests need a Python environment. Run "npm run setup:python" first.');
  process.exit(1);
}

const folder = path.join(repo, 'dist', 'tests');
const files = fs.readdirSync(folder).filter((name) => name.endsWith('.test.js')).map((name) => path.join(folder, name));
const steps = [
  [process.execPath, ['--test', ...files]],
  [venv, ['-B', '-m', 'pytest', '-q', '-p', 'no:cacheprovider', path.join(repo, 'tests', 'python')]],
];
for (const [command, args] of steps) {
  const { status } = spawnSync(command, args, { stdio: 'inherit', cwd: repo });
  if (status !== 0) process.exit(status ?? 1);
}
