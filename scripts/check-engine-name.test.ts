import { describe, expect, test } from 'vitest';
import {
  findEngineNameViolations,
  findStaleAllowances,
  type RepositoryFile,
} from './check-engine-name.ts';
import type { EngineDeclaration } from './lib/engine-declaration.ts';

// 编出来的引擎，免得本文件自己被门禁拦下；形状跟真的一样：scope 里带着名字
const ENGINE: EngineDeclaration = {
  name: 'zorbo',
  packageScope: '@getzorbo/',
  pluginDependencies: ['@getzorbo/client', '@getzorbo/server'],
};

/** 放行清单里的几个文件，内容都是合规的。 */
const ALLOWED_FILES: readonly RepositoryFile[] = [
  { path: 'pnpm-lock.yaml', content: "'@getzorbo/server@0.19.0':\n  zorbo anything goes" },
  {
    path: 'pnpm-workspace.yaml',
    content:
      "minimumReleaseAgeExclude:\n  - '@getzorbo/client@0.19.0'\n  - '@getzorbo/relay@0.19.0'",
  },
  {
    path: 'knip.jsonc',
    content:
      '"plugins/engine": {\n  "ignoreDependencies": ["@getzorbo/client", "@getzorbo/server"],\n}',
  },
];

function violationsIn(files: readonly RepositoryFile[]): string[] {
  return findEngineNameViolations(files, ENGINE);
}

describe('放行清单以外', () => {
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

describe('放行清单', () => {
  test('引擎插件目录下的内容和路径全部放行', () => {
    const files = [
      {
        path: 'plugins/engine/src/host/zorbo-runtime.ts',
        content: "import '@getzorbo/server';\nprocess.env.ZORBO_HOME = home;",
      },
      { path: 'plugins/engine/README.md', content: '内嵌 Zorbo 0.19.1' },
    ];
    expect(violationsIn(files)).toEqual([]);
  });

  test('只是名字开头跟引擎插件相同的目录不放行', () => {
    const files = [{ path: 'plugins/engine-extra/src/index.ts', content: '// zorbo' }];
    expect(violationsIn(files)).toEqual(['plugins/engine-extra/src/index.ts:1：// zorbo']);
  });

  test('锁文件全部放行', () => {
    expect(violationsIn(ALLOWED_FILES)).toEqual([]);
  });

  test('pnpm-workspace.yaml 只放行引擎的包名和整个 scope 的通配', () => {
    const files = [
      {
        path: 'pnpm-workspace.yaml',
        content: [
          'minimumReleaseAgeExclude:',
          "  - '@getzorbo/protocol@0.19.0'",
          "  - '@getzorbo/*'",
          '  # zorbo 的包都列在这',
          "  - 'getzorbo-cli'",
        ].join('\n'),
      },
    ];
    expect(violationsIn(files)).toEqual([
      'pnpm-workspace.yaml:4：# zorbo 的包都列在这',
      "pnpm-workspace.yaml:5：- 'getzorbo-cli'",
    ]);
  });

  test('knip.jsonc 只放行引擎插件自己依赖的那几个引擎包名', () => {
    const files = [
      {
        path: 'knip.jsonc',
        content: [
          '"ignoreDependencies": ["@getzorbo/client", "@getzorbo/server"],',
          '"ignoreDependencies": ["@getzorbo/relay"],',
          '"ignoreDependencies": ["@getzorbo/client-extra"],',
          '"ignoreDependencies": ["@getzorbo/*"],',
          '// zorbo 还没用上',
        ].join('\n'),
      },
    ];
    expect(violationsIn(files)).toEqual([
      'knip.jsonc:2："ignoreDependencies": ["@getzorbo/relay"],',
      'knip.jsonc:3："ignoreDependencies": ["@getzorbo/client-extra"],',
      'knip.jsonc:4："ignoreDependencies": ["@getzorbo/*"],',
      'knip.jsonc:5：// zorbo 还没用上',
    ]);
  });
});

describe('放行过期', () => {
  test('放行清单里的文件都还含引擎的名字时没有过期的', () => {
    expect(findStaleAllowances(ALLOWED_FILES, ENGINE)).toEqual([]);
  });

  test('文件已经不含引擎的名字、或者文件没了，提示删掉那条放行', () => {
    const files = [
      ALLOWED_FILES[0],
      { path: 'knip.jsonc', content: '"plugins/engine": {}' },
    ].filter((file) => file !== undefined);
    expect(findStaleAllowances(files, ENGINE)).toEqual([
      expect.stringMatching(/^pnpm-workspace\.yaml：已经不含引擎的名字/),
      expect.stringMatching(/^knip\.jsonc：已经不含引擎的名字/),
    ]);
  });
});
