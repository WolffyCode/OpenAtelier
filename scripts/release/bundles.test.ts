import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_HOOK_VARIABLES } from '@openatelier/desktop/test-hooks';
import { afterAll, expect, test } from 'vitest';
import { buildHostBundle, buildMainBundle, HOST_BUNDLE_FILE, MAIN_BUNDLE_FILE } from './bundles.ts';
import { repoPluginsCheckOf } from './package-checks.ts';

const REPOSITORY = fileURLToPath(new URL('../..', import.meta.url));
// 用 Vite 真的打一遍 host、主进程，机器忙时要十几秒
const MAIN_BUNDLE_TIMEOUT_MS = 60_000;

const outputs: string[] = [];

afterAll(() => {
  for (const output of outputs) {
    rmSync(output, { recursive: true, force: true });
  }
});

async function mainBundleText(hasTestHooks: boolean): Promise<string> {
  const output = mkdtempSync(join(tmpdir(), 'openatelier-main-bundle-'));
  outputs.push(output);
  await buildMainBundle(REPOSITORY, output, hasTestHooks);
  return readFileSync(join(output, MAIN_BUNDLE_FILE), 'utf8');
}

test(
  '打包入口打出的 host.js 不编进任何插件，也没有仓库插件这条路（需求 0242）',
  async () => {
    const output = mkdtempSync(join(tmpdir(), 'openatelier-host-bundle-'));
    outputs.push(output);
    await buildHostBundle(REPOSITORY, output);
    const hostScript = readFileSync(join(output, HOST_BUNDLE_FILE));
    expect(repoPluginsCheckOf(hostScript).isPassed).toBe(true);
    expect(hostScript.includes(`${REPOSITORY}plugins/`)).toBe(false);
  },
  MAIN_BUNDLE_TIMEOUT_MS,
);

test(
  '主进程的测试开关在构建时决定（需求 0226）：正式包里一个变量名都没有，测试包里都在',
  async () => {
    const names = Object.values(TEST_HOOK_VARIABLES);
    const release = await mainBundleText(false);
    expect(names.filter((name) => release.includes(name))).toEqual([]);
    const testBuild = await mainBundleText(true);
    expect(names.filter((name) => testBuild.includes(name))).toEqual(names);
  },
  MAIN_BUNDLE_TIMEOUT_MS,
);
