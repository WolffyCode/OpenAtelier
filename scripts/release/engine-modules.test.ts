import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { checkEngineModules, copyEngineModules, isExcludedFromPackage } from './engine-modules.ts';

const ENGINE_DEPENDENCIES = ['@engine/server', '@engine/client'];
const directories: string[] = [];

afterAll(() => {
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function newDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'openatelier-engine-modules-'));
  directories.push(directory);
  return directory;
}

function touch(root: string, path: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), '');
}

/** 照 pnpm deploy 装出来的样子摆一棵：引擎的包、Claude SDK（没有自带的 claude）、node-pty 的各平台预编译。 */
function deployedModules(): string {
  const root = newDirectory();
  for (const name of [...ENGINE_DEPENDENCIES, '@anthropic-ai/claude-agent-sdk']) {
    touch(root, join(name, 'package.json'));
  }
  for (const platform of ['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64']) {
    touch(root, join('node-pty/prebuilds', platform, 'pty.node'));
  }
  touch(root, 'node-pty/prebuilds/darwin-arm64/spawn-helper');
  touch(root, 'node-pty/third_party/conpty/OpenConsole.exe');
  touch(root, 'node-pty/lib/index.js');
  return root;
}

function failedItems(root: string): string[] {
  return checkEngineModules(root, ENGINE_DEPENDENCIES)
    .filter((check) => !check.isPassed)
    .map((check) => check.item);
}

test.each([
  ['node-pty/prebuilds/win32-x64', true],
  ['node-pty/prebuilds/win32-x64/conpty.node', true],
  ['node-pty/third_party/conpty/OpenConsole.exe', true],
  ['node-pty/prebuilds/darwin-arm64/pty.node', false],
  ['node-pty/prebuilds', false],
  ['node-pty/lib/index.js', false],
])('%s 不拷进安装包：%s', (path, expected) => {
  expect(isExcludedFromPackage(path)).toBe(expected);
});

test('拷进应用包时不拷 node-pty 别的平台的文件，引擎用得到的都在，检查全过', () => {
  const source = deployedModules();
  expect(failedItems(source)).toEqual(['node-pty 只留 darwin-arm64']);
  const target = join(newDirectory(), 'node_modules');
  copyEngineModules(source, target);
  expect(readdirSync(join(target, 'node-pty'))).toEqual(['lib', 'prebuilds']);
  expect(readdirSync(join(target, 'node-pty/prebuilds'))).toEqual(['darwin-arm64']);
  expect(failedItems(target)).toEqual([]);
});

test('Claude SDK 自带的 claude 装上了就报出来（pnpm-workspace.yaml 的 ignoredOptionalDependencies 没起作用）', () => {
  const root = deployedModules();
  touch(root, '@anthropic-ai/claude-agent-sdk-darwin-arm64/claude');
  expect(failedItems(root)).toContain('Claude SDK 自带的 claude 没装');
});

test('引擎的包、Claude SDK、node-pty 本平台的原生模块少了哪样都报出来', () => {
  const root = deployedModules();
  rmSync(join(root, '@engine/client'), { recursive: true });
  rmSync(join(root, '@anthropic-ai/claude-agent-sdk'), { recursive: true });
  rmSync(join(root, 'node-pty/prebuilds/darwin-arm64/spawn-helper'));
  expect(
    checkEngineModules(root, ENGINE_DEPENDENCIES).filter(
      (check) => !check.isPassed && check.item !== 'node-pty 只留 darwin-arm64',
    ),
  ).toEqual([
    {
      item: '引擎直接依赖的包和 Claude SDK 都在',
      isPassed: false,
      detail: '@engine/client、@anthropic-ai/claude-agent-sdk',
    },
    { item: 'node-pty 的 darwin-arm64 原生模块在', isPassed: false, detail: 'spawn-helper' },
  ]);
});
