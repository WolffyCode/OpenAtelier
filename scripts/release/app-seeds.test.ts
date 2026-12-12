// 安装包带的插件包（需求 0268）：package:app 拷种子之前核的那几条，和打包检查照 host 的核法读种子
import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { packagedSeedsIn, resourcesOf } from '@openatelier/desktop/packaged-layout';
import { rawPublicKeyOf, signIndex } from '@openatelier/host-core/release-signing';
import { afterAll, describe, expect, test } from 'vitest';
import { stageSeeds } from './app-seeds.ts';
import { seedsCheckOf } from './package-checks.ts';

const APP_VERSION = '1.2.0-beta';
const PACKAGE_NAME = 'openatelier.test-canvas-0.1.0-beta.oaplugin';
const PACKAGE_BYTES = Buffer.from('假的插件包');
const { privateKey } = generateKeyPairSync('ed25519');
const PRIVATE_KEY_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC_KEY = rawPublicKeyOf(privateKey);
const directories: string[] = [];

function newDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'openatelier-app-seeds-'));
  directories.push(directory);
  return directory;
}

afterAll(() => {
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

/** 照 seeds 作业的样子写一个种子目录；`app` 改清单写的软件版本，`packageBytes` 换掉包的内容（跟清单对不上）。 */
function writeSeedsDirectory(
  directory: string,
  changes: { readonly app?: string; readonly packageBytes?: Buffer } = {},
): void {
  mkdirSync(directory, { recursive: true });
  const sha256 = createHash('sha256').update(PACKAGE_BYTES).digest('hex');
  const seeds = {
    format: 1,
    app: changes.app ?? APP_VERSION,
    plugins: [
      {
        id: 'openatelier.test-canvas',
        version: '0.1.0-beta',
        kind: 'system',
        file: { name: PACKAGE_NAME, size: PACKAGE_BYTES.length, sha256, fingerprint: 'fp' },
      },
    ],
  };
  const seedsBytes = Buffer.from(`${JSON.stringify(seeds)}\n`);
  writeFileSync(join(directory, 'seeds.json'), seedsBytes);
  writeFileSync(join(directory, 'seeds.sig'), signIndex(seedsBytes, PRIVATE_KEY_PEM));
  writeFileSync(join(directory, PACKAGE_NAME), changes.packageBytes ?? PACKAGE_BYTES);
  writeFileSync(join(directory, '多余的文件.txt'), '不该拷');
}

describe('package:app 拷种子之前核（需求 0268）', () => {
  test('核过了只拷清单、签名和列的包，别的文件不拷', () => {
    const from = newDirectory();
    writeSeedsDirectory(from);
    const to = join(newDirectory(), 'plugins');
    const seeds = stageSeeds({ from, to, appVersion: APP_VERSION });
    expect(seeds.plugins.map(({ id }) => id)).toEqual(['openatelier.test-canvas']);
    expect(readdirSync(to).toSorted()).toEqual(
      [PACKAGE_NAME, 'seeds.json', 'seeds.sig'].toSorted(),
    );
  });

  test('种子清单是给别的软件版本的：不打', () => {
    const from = newDirectory();
    writeSeedsDirectory(from, { app: '1.1.0-beta' });
    expect(() => stageSeeds({ from, to: join(from, 'out'), appVersion: APP_VERSION })).toThrow(
      '种子清单是给 1.1.0-beta 的',
    );
  });

  test('包跟清单写的 sha256 对不上：不打', () => {
    const from = newDirectory();
    writeSeedsDirectory(from, { packageBytes: Buffer.from('换过的包') });
    expect(() => stageSeeds({ from, to: join(from, 'out'), appVersion: APP_VERSION })).toThrow(
      '对不上',
    );
  });

  test('没有签名文件：不打', () => {
    const from = newDirectory();
    writeSeedsDirectory(from);
    rmSync(join(from, 'seeds.sig'));
    expect(() => stageSeeds({ from, to: join(from, 'out'), appVersion: APP_VERSION })).toThrow(
      'seeds.sig',
    );
  });
});

function appWithSeeds(): string {
  const app = join(newDirectory(), 'OpenAtelier Beta.app');
  writeSeedsDirectory(packagedSeedsIn(resourcesOf(app)));
  return app;
}

describe('打包检查：带的插件包（需求 0268）', () => {
  test('带种子：用 app.json 的清单公钥核得过、列的包都在才过', async () => {
    const app = appWithSeeds();
    expect((await seedsCheckOf(app, { publicKey: PUBLIC_KEY })).isPassed).toBe(true);
    const other = rawPublicKeyOf(generateKeyPairSync('ed25519').privateKey);
    expect((await seedsCheckOf(app, { publicKey: other })).isPassed).toBe(false);
    rmSync(join(packagedSeedsIn(resourcesOf(app)), PACKAGE_NAME));
    expect(await seedsCheckOf(app, { publicKey: PUBLIC_KEY })).toMatchObject({
      isPassed: false,
      detail: `少了 ${PACKAGE_NAME}`,
    });
  });

  test('--without-seeds：没有 plugins/ 才过', async () => {
    const empty = join(newDirectory(), 'OpenAtelier Beta.app');
    expect(existsSync(packagedSeedsIn(resourcesOf(empty)))).toBe(false);
    expect((await seedsCheckOf(empty, undefined)).isPassed).toBe(true);
    expect((await seedsCheckOf(appWithSeeds(), undefined)).isPassed).toBe(false);
  });
});
