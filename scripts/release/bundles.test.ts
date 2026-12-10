import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_HOOK_VARIABLES } from '@openatelier/desktop/test-hooks';
import { afterAll, expect, test } from 'vitest';
import { buildMainBundle, MAIN_BUNDLE_FILE, packagedPluginsSource } from './bundles.ts';

const REPOSITORY = fileURLToPath(new URL('../..', import.meta.url));
// 用 Vite 真的打一遍主进程，机器忙时要十几秒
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

test('打进 host 的出厂插件表：按出厂清单每个一项，有后台半的静态 import，没有的是 undefined', () => {
  const source = packagedPluginsSource(REPOSITORY, false);
  expect(source.startsWith('export const packagedPlugins = [')).toBe(true);
  expect(source).toContain('"id":"openatelier.engine"');
  expect(source).toContain(
    `import(${JSON.stringify(`${REPOSITORY}plugins/engine/src/host/index.ts`)})`,
  );
  expect(source).toContain('"id":"openatelier.agent-tree"');
  expect(source).toContain(
    `loadShared: () => import(${JSON.stringify(`${REPOSITORY}plugins/files/src/shared/index.ts`)})`,
  );
  expect(source.match(/loadHost: undefined/g)?.length).toBe(5);
});

test('空壳版的表是空的', () => {
  expect(packagedPluginsSource(REPOSITORY, true)).toBe('export const packagedPlugins = [];\n');
});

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
