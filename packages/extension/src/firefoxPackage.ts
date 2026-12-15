import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { firefoxManifest } from './firefoxManifest.ts';

const MANIFEST = 'manifest.json';

export function packageForFirefox(chromeBuild: string, target: string): string {
  const source = resolve(chromeBuild);
  const destination = resolve(target);
  if (source === destination) throw new Error('The Firefox package needs its own folder, not the Chrome build.');
  if (!existsSync(join(source, MANIFEST))) throw new Error(`No extension build in ${source}. Run "npm run build" first.`);
  rmSync(destination, { recursive: true, force: true });
  cpSync(source, destination, { recursive: true });
  const manifest = firefoxManifest(JSON.parse(readFileSync(join(source, MANIFEST), 'utf-8')));
  writeFileSync(join(destination, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  return destination;
}
