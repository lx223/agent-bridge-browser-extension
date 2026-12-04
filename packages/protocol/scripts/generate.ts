import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const protoDir = resolve(packageDir, '../../proto');

const template = {
  version: 'v2',
  clean: true,
  plugins: [{ local: 'protoc-gen-es', out: resolve(packageDir, 'src/gen'), opt: ['target=ts', 'import_extension=ts'] }],
};

execFileSync('buf', ['generate', protoDir, '--template', JSON.stringify(template)], { cwd: packageDir, stdio: 'inherit' });
