import { describe, expect, test } from 'vitest';
import { findEngineNameViolations, type RepositoryFile } from './check-engine-name.ts';

// 编出来的引擎名，免得本文件自己被门禁拦下
const ENGINE_NAME = 'zorbo';

function violationsIn(files: readonly RepositoryFile[]): string[] {
  return findEngineNameViolations(files, ENGINE_NAME);
}

describe('门禁自己的脚本以外', () => {
  test('内容里出现引擎的名字就失败，报出文件和行号', () => {
    const files = [
      { path: 'docs/architecture.md', content: '# 架构\n\nhost 内部用 zorbo 跑 agent\n' },
    ];
    expect(violationsIn(files)).toEqual(['docs/architecture.md:3：host 内部用 zorbo 跑 agent']);
  });

  test('不分大小写，带在别的词里也算', () => {
    const content = [
      "import { start } from '@getzorbo/server';",
      'const home = process.env.ZORBO_HOME;',
      'log("Zorbo ready")',
      'ok line',
    ].join('\n');
    expect(violationsIn([{ path: 'packages/host-core/src/engine.ts', content }])).toEqual([
      "packages/host-core/src/engine.ts:1：import { start } from '@getzorbo/server';",
      'packages/host-core/src/engine.ts:2：const home = process.env.ZORBO_HOME;',
      'packages/host-core/src/engine.ts:3：log("Zorbo ready")',
    ]);
  });

  test('文件名或任何一级目录名出现引擎的名字就失败，不分大小写', () => {
    const files = [
      { path: 'docs/decisions/0003-follows-Zorbo.md', content: '# 0003' },
      { path: 'tools/zorbo-utils/readme.md', content: '工具' },
    ];
    expect(violationsIn(files)).toEqual([
      'docs/decisions/0003-follows-Zorbo.md：路径里有引擎的名字',
      'tools/zorbo-utils/readme.md：路径里有引擎的名字',
    ]);
  });

  test('二进制文件、软链接只查路径', () => {
    expect(violationsIn([{ path: 'docs/zorbo-logo.png' }, { path: 'docs/logo.png' }])).toEqual([
      'docs/zorbo-logo.png：路径里有引擎的名字',
    ]);
  });

  test('不含引擎名字的文件通过', () => {
    expect(violationsIn([{ path: 'README.md', content: '内部引擎跑 agent' }])).toEqual([]);
  });
});

describe('放行', () => {
  test('只放行门禁自己的脚本和卸载了的插件；锁文件、工作区配置、插件目录都不放行', () => {
    const files = [
      { path: 'scripts/check-engine-name.ts', content: "const ENGINE_NAME = 'zorbo';" },
      {
        path: 'uninstalled-plugins/engine/src/host/zorbo-runtime.ts',
        content: "import '@getzorbo/server';",
      },
      { path: 'uninstalled-plugins-extra/a.ts', content: '// zorbo' },
      { path: 'pnpm-lock.yaml', content: "'@getzorbo/server@0.19.0':" },
      { path: 'pnpm-workspace.yaml', content: "  - '@getzorbo/*'" },
      { path: 'plugins/engine/README.md', content: '内嵌 Zorbo 0.19.1' },
    ];
    expect(violationsIn(files)).toEqual([
      'uninstalled-plugins-extra/a.ts:1：// zorbo',
      "pnpm-lock.yaml:1：'@getzorbo/server@0.19.0':",
      "pnpm-workspace.yaml:1：- '@getzorbo/*'",
      'plugins/engine/README.md:1：内嵌 Zorbo 0.19.1',
    ]);
  });
});
