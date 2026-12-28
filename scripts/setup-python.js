// Creates examples/sample_project/.venv with pytest and coverage. Used by the demo, the tests and F5.
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
const venv = path.join(repo, 'examples', 'sample_project', '.venv');
const windows = process.platform === 'win32';
const check = ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)'];

const python = (windows ? ['python', 'py'] : ['python3', 'python']).find((name) => spawnSync(name, check).status === 0);
if (!python) {
  console.error('Python 3.10 or newer was not found. Install it from https://www.python.org/downloads/ and run this again.');
  process.exit(1);
}

function run(command, args, hint) {
  if (spawnSync(command, args, { stdio: 'inherit' }).status !== 0) {
    console.error(hint);
    process.exit(1);
  }
}

run(python, ['-m', 'venv', venv], 'Could not create a virtual environment. On Debian or Ubuntu, install the python3-venv package.');
const executable = path.join(venv, windows ? 'Scripts/python.exe' : 'bin/python');
run(executable, ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '-r', path.join(repo, 'python', 'requirements.txt')], 'Could not install pytest and coverage.');
console.log(`Ready: ${executable}`);
