import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { firefoxManifest } from './firefoxManifest.ts';
import { packageForFirefox } from './firefoxPackage.ts';

const chromeManifest = { manifest_version: 3, name: 'Bridge', version: '1.2.3', permissions: ['tabs', 'debugger'], background: { service_worker: 'background.js' } };

describe('packageForFirefox', () => {
  let root: string;
  let chromeBuild: string;
  let target: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'firefox-package-'));
    chromeBuild = join(root, 'dist');
    target = join(root, 'dist-firefox');
    mkdirSync(join(chromeBuild, 'icons'), { recursive: true });
    writeFileSync(join(chromeBuild, 'manifest.json'), JSON.stringify(chromeManifest));
    writeFileSync(join(chromeBuild, 'background.js'), 'void 0;');
    writeFileSync(join(chromeBuild, 'icons', 'icon.png'), 'png');
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('copies the build and rewrites only the manifest', () => {
    expect(packageForFirefox(chromeBuild, target)).toBe(target);

    expect(readFileSync(join(target, 'background.js'), 'utf-8')).toBe('void 0;');
    expect(readFileSync(join(target, 'icons', 'icon.png'), 'utf-8')).toBe('png');
    expect(JSON.parse(readFileSync(join(target, 'manifest.json'), 'utf-8'))).toEqual(firefoxManifest(chromeManifest));
    expect(JSON.parse(readFileSync(join(chromeBuild, 'manifest.json'), 'utf-8'))).toEqual(chromeManifest);
  });

  it('replaces an earlier package, so no stale file is published', () => {
    mkdirSync(target);
    writeFileSync(join(target, 'stale.js'), 'old');

    packageForFirefox(chromeBuild, target);

    expect(existsSync(join(target, 'stale.js'))).toBe(false);
  });

  it('refuses to overwrite the Chrome build', () => {
    expect(() => packageForFirefox(chromeBuild, join(chromeBuild, '.'))).toThrow(/its own folder/);
    expect(existsSync(join(chromeBuild, 'background.js'))).toBe(true);
  });

  it('says to build first when there is no Chrome build', () => {
    expect(() => packageForFirefox(join(root, 'missing'), target)).toThrow(/npm run build/);
    expect(existsSync(target)).toBe(false);
  });
});
