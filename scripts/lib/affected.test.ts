import { describe, expect, test } from 'vitest';
import { describeSelection, SMOKE_E2E, selectTests } from './affected.ts';
import type { WorkspacePackage } from './workspace.ts';

// 跟真实仓库同样的形状：插件之间互不依赖，只依赖 packages/ 下的包；应用把插件装在一起
const PACKAGES: readonly WorkspacePackage[] = [
  { dir: 'packages/sdk', dependencies: [] },
  { dir: 'packages/ui', dependencies: ['packages/sdk'] },
  { dir: 'plugins/agent-tree', dependencies: ['packages/sdk', 'packages/ui'] },
  { dir: 'plugins/chat', dependencies: ['packages/sdk', 'packages/ui'] },
  { dir: 'plugins/files', dependencies: ['packages/sdk', 'packages/ui'] },
  { dir: 'plugins/engine', dependencies: ['packages/sdk'] },
  { dir: 'plugins/word-count', dependencies: ['packages/sdk'] },
  { dir: 'apps/web', dependencies: ['plugins/agent-tree', 'plugins/files', 'packages/ui'] },
  { dir: 'apps/host', dependencies: ['plugins/engine', 'packages/sdk'] },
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
    const selection = selectTests(changed('plugins/agent-tree/src/a.ts', path), PACKAGES);
    expect(selection.isFull).toBe(true);
    expect(selection.isFull && selection.reason).toContain(path);
  });
});

describe('只改了插件：挑这个插件和依赖它的包', () => {
  test('单测跑插件和依赖它的应用（照依赖图一路往上）；端到端跑插件对应的几组加冒烟；lint 查同样的包', () => {
    const selection = selectTests(
      changed('plugins/agent-tree/src/client/models/tree.ts'),
      PACKAGES,
    );
    expect(selection).toEqual({
      isFull: false,
      unitDirs: ['apps/desktop', 'apps/web', 'plugins/agent-tree'],
      e2eTargets: [
        'plugins/chat/e2e/',
        ...SMOKE_E2E,
        'tests/e2e/conversation-tree/',
        'tests/e2e/fake-agents-host.spec.ts',
      ].toSorted(),
      lintTargets: ['apps/desktop', 'apps/web', 'plugins/agent-tree'],
      formatFiles: ['plugins/agent-tree/src/client/models/tree.ts'],
    });
  });

  test('agent对话树和 agent对话框的端到端互相走对方的界面：改了哪一边，两组都跑', () => {
    const bothGroups = ['plugins/chat/e2e/', 'tests/e2e/conversation-tree/'];
    for (const path of [
      'plugins/agent-tree/src/client/index.ts',
      'plugins/chat/src/client/index.ts',
    ]) {
      const selection = selectTests(changed(path), PACKAGES);
      expect(selection).toMatchObject({
        isFull: false,
        e2eTargets: expect.arrayContaining(bothGroups),
      });
    }
  });

  test('agent对话框改了：外观的端到端一起跑（需求 0135）', () => {
    const selection = selectTests(
      changed('plugins/chat/src/client/views/chat.module.css'),
      PACKAGES,
    );
    expect(selection).toMatchObject({
      isFull: false,
      e2eTargets: expect.arrayContaining(['tests/e2e/chat-appearance/']),
    });
  });

  test('引擎插件：牵连 host 和 Mac 客户端两个应用', () => {
    const selection = selectTests(changed('plugins/engine/src/host/index.ts'), PACKAGES);
    expect(selection).toMatchObject({
      unitDirs: ['apps/desktop', 'apps/host', 'plugins/engine'],
    });
  });

  test('表里没有对应端到端用例组的插件：端到端跑全量，单测照样挑', () => {
    const selection = selectTests(changed('plugins/word-count/src/index.ts'), PACKAGES);
    expect(selection).toMatchObject({
      isFull: false,
      unitDirs: ['plugins/word-count'],
      e2eTargets: 'all',
    });
  });

  test('删掉的文件：照样算改到这个插件，但格式和 lint 不查它', () => {
    const selection = selectTests(
      [
        { path: 'plugins/files/src/old.ts', isDeleted: true },
        { path: 'plugins/files/src/new.ts', isDeleted: false },
      ],
      PACKAGES,
    );
    expect(selection).toMatchObject({
      isFull: false,
      unitDirs: ['apps/desktop', 'apps/web', 'plugins/files'],
      formatFiles: ['plugins/files/src/new.ts'],
    });
  });
});

describe('只改了文档或测试', () => {
  test('文档：不跑单测和端到端，lint 不查，格式照查', () => {
    const files = [
      'docs/specs/0098-affected-tests.md',
      'plugins/agent-tree/README.md',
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

  test('改了某一组端到端里的文件：跑那一组加冒烟，lint 查改到的文件', () => {
    const selection = selectTests(changed('tests/e2e/file-tree/file-tree-page.ts'), PACKAGES);
    expect(selection).toMatchObject({
      isFull: false,
      unitDirs: [],
      e2eTargets: [...SMOKE_E2E, 'tests/e2e/file-tree/'].toSorted(),
      lintTargets: ['tests/e2e/file-tree/file-tree-page.ts'],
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

  test('Mac 客户端和主链路验收的用例：门槛里不跑（各有各的时机），lint 查改到的文件', () => {
    const files = ['tests/desktop/launch.spec.ts', 'tests/chain/chain.test.ts'];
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
    const selection = selectTests(changed('docs/a.md', 'tests/e2e/file-tree/x.spec.ts'), PACKAGES);
    const text = describeSelection(selection, { hasE2e: true });
    expect(text).toContain('合并后检查补跑全量');
    expect(text).toContain('单测：没改到包，不跑');
    expect(text).toMatch(/端到端：.*tests\/e2e\/file-tree\//);
    expect(text).toContain('格式：2 个文件');
    expect(describeSelection(selection, { hasE2e: false })).not.toContain('端到端：');
  });
});
