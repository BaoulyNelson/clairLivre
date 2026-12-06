import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backend = path.join(root, 'backend_django');
const python = path.join(backend, 'venv', 'Scripts', 'python.exe');

function run(label, command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, DJANGO_SETTINGS_MODULE: 'config.settings_qa' },
  });
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status}`);
  }
}

run('P4 seed', python, ['manage.py', 'seed_financier_pass4'], backend);
run('P4 Django suite', python, ['manage.py', 'test', '--verbosity', '1'], backend);
run('P4 frontend lint', process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'lint'], root);
run('P4 reconciliation oracle', python, ['manage.py', 'oracle_reconciliation', '--entreprise', 'QA Alpha'], backend);
