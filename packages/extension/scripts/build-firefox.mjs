import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageForFirefox } from '../src/firefoxPackage.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = packageForFirefox(join(root, 'dist'), join(root, 'dist-firefox'));
const { version, browser_specific_settings: settings } = JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf-8'));

console.log(`Packaged version ${version} for Firefox ${settings.gecko.strict_min_version} and later as ${settings.gecko.id} in ${relative(process.cwd(), target) || '.'}.`);
