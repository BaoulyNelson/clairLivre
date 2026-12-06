import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backend = path.join(root, 'backend_django');
const python = path.join(backend, 'venv', 'Scripts', 'python.exe');

function run(label, command, args, cwd, env = {}) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, DJANGO_SETTINGS_MODULE: 'config.settings_qa', ...env },
  });
  if (result.status !== 0) throw new Error(`${label} failed with exit code ${result.status}`);
}

run('P4 seed', python, ['manage.py', 'seed_financier_pass4'], backend);
run('Django QA suite', python, ['manage.py', 'test', '--verbosity', '1'], backend);
run('Frontend lint', process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'lint'], root);
run('Oracle', python, ['manage.py', 'oracle_reconciliation', '--entreprise', 'QA Alpha'], backend);
