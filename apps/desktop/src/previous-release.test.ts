import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { packagedWebRootIn, resourcesOf } from './packaged-layout.ts';
import { readPreviousRelease } from './previous-release.ts';

const homes: string[] = [];

afterAll(() => {
  for (const home of homes) {
    rmSync(home, { recursive: true, force: true });
  }
});

function newHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'openatelier-previous-'));
  homes.push(home);
  return home;
}

const APP_INFO = {
  format: 2,
  version: '0.1.0-beta',
  channel: 'beta',
  commit: '1a2b3c4d',
  builtAt: '2026-12-10T00:00:00.000Z',
  identity: {
    appName: 'OpenAtelier Beta',
    bundleId: 'com.wolffycode.openatelier.beta',
    hostHomeName: '.openatelier-beta',
  },
  pluginApi: { level: 1, minLevel: 1 },
  dataFormats: { canvas: 3 },
  hasTestHooks: false,
  releaseKeys: null,
};

/** 在 previous/ 里放一个「上一个版本」，app.json 写成给的内容。 */
function placePrevious(home: string, version: string, appInfo: string): void {
  const app = join(home, 'app-updates', 'previous', `app-${version}`);
  const webRoot = packagedWebRootIn(resourcesOf(app));
  mkdirSync(webRoot, { recursive: true });
  writeFileSync(join(webRoot, 'app.json'), appInfo);
}

describe('读「上一个版本」', () => {
  test('给出它 app.json 里的版本和画布格式号', async () => {
    const home = newHome();
    placePrevious(home, '0.1.0-beta', JSON.stringify(APP_INFO));
    writeFileSync(join(home, 'app-updates', 'previous', '.DS_Store'), '');
    expect(await readPreviousRelease(home, () => undefined)).toEqual({
      version: '0.1.0-beta',
      canvasFormat: 3,
    });
  });

  test('还没有「上一个」：没有', async () => {
    expect(await readPreviousRelease(newHome(), () => undefined)).toBeUndefined();
  });

  test('它的 app.json 读不出：当没有，不让退', async () => {
    const home = newHome();
    placePrevious(home, '0.1.0-beta', '{"format":1}');
    const logs: string[] = [];
    expect(await readPreviousRelease(home, (message) => logs.push(message))).toBeUndefined();
    expect(logs).toEqual([expect.stringContaining('「上一个版本」的 app.json 读不出')]);
  });

  test('「上一个」不止一个（换包断在半路）：当没有，记一条', async () => {
    const home = newHome();
    placePrevious(home, '0.1.0-beta', JSON.stringify(APP_INFO));
    placePrevious(home, '0.0.9-beta', JSON.stringify({ ...APP_INFO, version: '0.0.9-beta' }));
    const logs: string[] = [];
    expect(await readPreviousRelease(home, (message) => logs.push(message))).toBeUndefined();
    expect(logs).toEqual([expect.stringContaining('不止一个')]);
  });
});
