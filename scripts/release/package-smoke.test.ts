import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removePluginHome } from '@openatelier/testkit/node';
import { expect, onTestFinished, test } from 'vitest';
import { smokeTestApp } from './package-smoke.ts';

const APP_NAME = '假的 应用';
/** 假应用把冒烟给它的数据目录写在包里这个文件里，测试照它查数据目录删没删。 */
const HOME_RECORD = 'home-used.txt';
const EXECUTABLE_MODE = 0o755;

/** 假应用记下的数据目录；它还没起过是 undefined。 */
function homeUsedBy(appPath: string): string | undefined {
  const record = join(appPath, 'Contents', HOME_RECORD);
  return existsSync(record) ? readFileSync(record, 'utf8') : undefined;
}

/**
 * 照带种子的包第一次打开时 host 的样子：把种子装进插件仓，版本目录和里面的文件设成只读（host-core 插件仓的 555 / 444），
 * 写下带端口的 host.lock；收到 SIGTERM 就退。
 */
function writeFakeApp(root: string): string {
  const appPath = join(root, '应用 程序', `${APP_NAME}.app`);
  const executable = join(appPath, 'Contents', 'MacOS', APP_NAME);
  mkdirSync(join(appPath, 'Contents', 'MacOS'), { recursive: true });
  writeFileSync(
    executable,
    [
      '#!/bin/sh',
      `printf '%s' "$OPENATELIER_HOME" > "$(dirname "$0")/../${HOME_RECORD}"`,
      'version="$OPENATELIER_HOME/plugins/store/openatelier.settings/0.1.0-beta"',
      'mkdir -p "$version"',
      `printf 'page' > "$version/page.js"`,
      'chmod 444 "$version/page.js"',
      'chmod 555 "$version"',
      `printf '{"port":1}' > "$OPENATELIER_HOME/host.lock"`,
      "trap 'exit 0' TERM",
      'while :; do sleep 0.1; done',
      '',
    ].join('\n'),
  );
  chmodSync(executable, EXECUTABLE_MODE);
  return appPath;
}

test('带种子的包冒烟：host 把插件仓的版本目录设成只读，收尾照样把临时数据目录删干净（需求 0296）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'openatelier-package-smoke-'));
  const appPath = writeFakeApp(root);
  onTestFinished(async () => {
    // 冒烟没删掉的数据目录里有只读的版本目录，测试自己收也得先放开权限
    const home = homeUsedBy(appPath);
    if (home !== undefined) {
      await removePluginHome(home);
    }
    await removePluginHome(root);
  });

  await smokeTestApp(appPath, APP_NAME);

  const home = homeUsedBy(appPath);
  expect(home).toBeDefined();
  expect(existsSync(home ?? '')).toBe(false);
});
