import { describe, expect, test } from 'vitest';
import { describeSelection, SMOKE_E2E, selectTests } from './affected.ts';
import type { WorkspacePackage } from './workspace.ts';

// 插件之间互不依赖，只依赖 packages/ 下的包；有个应用依赖插件时，照依赖图把它一起挑上
const PACKAGES: readonly WorkspacePackage[] = [
  { dir: 'packages/sdk', dependencies: [] },
  { dir: 'packages/ui', dependencies: ['packages/sdk'] },
  { dir: 'plugins/test-echo-card', dependencies: ['packages/sdk', 'packages/ui'] },
  { dir: 'plugins/test-echo', dependencies: ['packages/sdk'] },
  { dir: 'apps/web', dependencies: ['plugins/test-echo-card', 'packages/ui'] },
  { dir: 'apps/host', dependencies: ['packages/sdk'] },
  { dir: 'apps/desktop', dependencies: ['apps/host', 'apps/web'] },
];

function changed(...paths: readonly string[]) {
  return paths.map((path) => ({ path, isDeleted: false }));
}

describe('改到大家都依赖的东西：跑全量，写明是哪个文件', () => {
  test.each([
    'packages/sdk/src/index.ts',
    'vendor/cordis/core/src/index.ts',
    'scripts/check.ts',
    'apps/web/src/main.tsx',
    'tests/fixtures/plugins/test-cards/src/index.ts',
    'pnpm-lock.yaml',
    'vitest.config.ts',
    'somewhere-new/x.ts',
  ])('%s', (path) => {
    const selection = selectTests(changed('plugins/test-echo-card/src/a.ts', path), PACKAGES);
    expect(selection.isFull).toBe(true);
    expect(selection.isFull && selection.reason).toContain(path);
  });
});

describe('只改了插件：挑这个插件和依赖它的包', () => {
  test('单测跑插件和依赖它的应用（照依赖图一路往上）；端到端跑全量；lint 查同样的包', () => {
    const selection = selectTests(changed('plugins/test-echo-card/src/client/index.ts'), PACKAGES);
    expect(selection).toEqual({
      isFull: false,
      unitDirs: ['apps/desktop', 'apps/web', 'plugins/test-echo-card'],
      e2eTargets: 'all',
      lintTargets: ['apps/desktop', 'apps/web', 'plugins/test-echo-card'],
      formatFiles: ['plugins/test-echo-card/src/client/index.ts'],
    });
  });

  test('没人依赖的插件：单测只跑它自己', () => {
    const selection = selectTests(changed('plugins/test-echo/src/host/index.ts'), PACKAGES);
    expect(selection).toMatchObject({
      isFull: false,
      unitDirs: ['plugins/test-echo'],
      e2eTargets: 'all',
    });
  });

  test('删掉的文件：照样算改到这个插件，但格式和 lint 不查它', () => {
    const selection = selectTests(
      [
        { path: 'plugins/test-echo/src/old.ts', isDeleted: true },
        { path: 'plugins/test-echo/src/new.ts', isDeleted: false },
      ],
      PACKAGES,
    );
    expect(selection).toMatchObject({
      isFull: false,
      unitDirs: ['plugins/test-echo'],
      formatFiles: ['plugins/test-echo/src/new.ts'],
    });
  });
});

describe('只改了文档或测试', () => {
  test('文档：不跑单测和端到端，lint 不查，格式照查', () => {
    const files = [
      'docs/specs/0098-affected-tests.md',
      'plugins/test-echo-card/README.md',
      '.agents/skills/x/SKILL.md',
      'CLAUDE.md',
      'LICENSE',
    ];
    expect(selectTests(changed(...files), PACKAGES)).toEqual({
      isFull: false,
      unitDirs: [],
      e2eTargets: [],
      lintTargets: [],
      formatFiles: [...files].toSorted(),
    });
  });

  test('卸载了的插件（uninstalled-plugins/）：什么都不跑，格式也不查（需求 0253）', () => {
    const files = ['uninstalled-plugins/chat/src/client/index.ts', 'uninstalled-plugins/README.md'];
    expect(selectTests(changed(...files), PACKAGES)).toEqual({
      isFull: false,
      unitDirs: [],
      e2eTargets: [],
      lintTargets: [],
      formatFiles: [],
    });
  });

  test('改了某一组端到端里的文件：跑那一组加冒烟，lint 查改到的文件', () => {
    const selection = selectTests(changed('tests/e2e/storage/storage-page.ts'), PACKAGES);
    expect(selection).toMatchObject({
      isFull: false,
      unitDirs: [],
      e2eTargets: [...SMOKE_E2E, 'tests/e2e/storage/'].toSorted(),
      lintTargets: ['tests/e2e/storage/storage-page.ts'],
    });
  });

  test('改了端到端根目录下的一条用例：跑它加冒烟，不重复', () => {
    const selection = selectTests(changed('tests/e2e/web-entry.spec.ts'), PACKAGES);
    expect(selection).toMatchObject({ e2eTargets: [...SMOKE_E2E].toSorted() });
  });

  test('改了端到端共用的辅助代码：端到端跑全量', () => {
    const selection = selectTests(changed('tests/e2e/shared-page.ts'), PACKAGES);
    expect(selection).toMatchObject({ e2eTargets: 'all' });
  });

  test('Mac 客户端的用例：门槛里不跑（合并后检查跑），lint 查改到的文件', () => {
    const files = ['tests/desktop/launch.spec.ts'];
    expect(selectTests(changed(...files), PACKAGES)).toEqual({
      isFull: false,
      unitDirs: [],
      e2eTargets: [],
      lintTargets: [...files].toSorted(),
      formatFiles: [...files].toSorted(),
    });
  });
});

describe('输出里写明挑了什么', () => {
  test('全量：写原因', () => {
    expect(describeSelection({ isFull: true, reason: '加了 --full' }, { hasE2e: true })).toBe(
      '跑全量：加了 --full',
    );
  });

  test('挑着跑：每一项挑了什么、哪项不跑；快检不提端到端', () => {
    const selection = selectTests(changed('docs/a.md', 'tests/e2e/storage/x.spec.ts'), PACKAGES);
    const text = describeSelection(selection, { hasE2e: true });
    expect(text).toContain('合并后检查补跑全量');
    expect(text).toContain('单测：没改到包，不跑');
    expect(text).toMatch(/端到端：.*tests\/e2e\/storage\//);
    expect(text).toContain('格式：2 个文件');
    expect(describeSelection(selection, { hasE2e: false })).not.toContain('端到端：');
  });
});
