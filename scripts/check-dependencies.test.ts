import { spawnSync } from 'node:child_process';
import { mkdtempDisposableSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, onTestFinished, test } from 'vitest';
import {
  checkInternalDependencies,
  checkRelativeImports,
  checkThirdPartyDependencies,
  type WorkspacePackage,
} from './check-dependencies.ts';
import type { EngineDeclaration } from './lib/engine-declaration.ts';

function makePackage(
  name: string,
  dir: string,
  dependencies: Record<string, string> = {},
): WorkspacePackage {
  return { name, dir, dependencies };
}

// 编出来的引擎，免得本文件自己被引擎名门禁拦下
const ENGINE: EngineDeclaration = {
  name: 'zorbo',
  packageScope: '@getzorbo/',
  pluginDependencies: ['@getzorbo/client', '@getzorbo/server'],
};

const ALL_PACKAGES = [
  makePackage('@openatelier/protocol', 'packages/protocol'),
  makePackage('@openatelier/sdk', 'packages/sdk'),
  makePackage('@openatelier/ui', 'packages/ui'),
  makePackage('@openatelier/client-core', 'packages/client-core'),
  makePackage('@openatelier/host-core', 'packages/host-core'),
  makePackage('@openatelier/plugin-agent-tree', 'plugins/agent-tree'),
  makePackage('@openatelier/web', 'apps/web'),
  makePackage('@openatelier/host', 'apps/host'),
  makePackage('@openatelier/desktop', 'apps/desktop'),
];

describe('内部依赖方向', () => {
  test('核心包只能往下依赖', () => {
    const sdk = makePackage('@openatelier/sdk', 'packages/sdk', {
      '@openatelier/protocol': 'workspace:*',
      '@openatelier/client-core': 'workspace:*',
    });
    expect(checkInternalDependencies(sdk, ALL_PACKAGES)).toEqual([
      expect.stringContaining('不能依赖 @openatelier/client-core'),
    ]);
  });

  test('插件只能依赖 sdk、ui、testkit', () => {
    const plugin = makePackage('@openatelier/plugin-agent-tree', 'plugins/agent-tree', {
      '@openatelier/sdk': 'workspace:*',
      '@openatelier/client-core': 'workspace:*',
    });
    expect(checkInternalDependencies(plugin, ALL_PACKAGES)).toEqual([
      expect.stringContaining('不能依赖 @openatelier/client-core'),
    ]);
  });

  test('tests/fixtures/plugins 下的示例插件跟正式插件一样，只能依赖 sdk、ui、testkit', () => {
    const fixture = makePackage(
      '@openatelier/plugin-test-cards',
      'tests/fixtures/plugins/test-cards',
      {
        '@openatelier/sdk': 'workspace:*',
        '@openatelier/workbench': 'workspace:*',
      },
    );
    expect(checkInternalDependencies(fixture, ALL_PACKAGES)).toEqual([
      expect.stringContaining('不能依赖 @openatelier/workbench'),
    ]);
  });

  test('入口能依赖公共包和插件，只有 Mac 客户端能依赖别的入口', () => {
    const web = makePackage('@openatelier/web', 'apps/web', {
      '@openatelier/client-core': 'workspace:*',
      '@openatelier/plugin-agent-tree': 'workspace:*',
      '@openatelier/host': 'workspace:*',
    });
    const desktop = makePackage('@openatelier/desktop', 'apps/desktop', {
      '@openatelier/web': 'workspace:*',
      '@openatelier/host': 'workspace:*',
    });
    expect(checkInternalDependencies(web, ALL_PACKAGES)).toEqual([
      expect.stringContaining('不能依赖 @openatelier/host'),
    ]);
    expect(checkInternalDependencies(desktop, ALL_PACKAGES)).toEqual([]);
  });

  test('内部依赖必须写 workspace:*', () => {
    const ui = makePackage('@openatelier/ui', 'packages/ui', { '@openatelier/sdk': '^0.0.0' });
    expect(checkInternalDependencies(ui, ALL_PACKAGES)).toEqual([
      expect.stringContaining('要写成 workspace:*'),
    ]);
  });

  test('cordis 只有 sdk、client-core、host-core、testkit 和提供共享模块的壳子能直接依赖', () => {
    const plugin = makePackage('@openatelier/plugin-agent-tree', 'plugins/agent-tree', {
      cordis: 'workspace:*',
    });
    const hostCore = makePackage('@openatelier/host-core', 'packages/host-core', {
      cordis: 'workspace:*',
    });
    expect(checkInternalDependencies(plugin, ALL_PACKAGES)).toEqual([
      expect.stringContaining('要经 @openatelier/sdk 拿'),
    ]);
    expect(checkInternalDependencies(hostCore, ALL_PACKAGES)).toEqual([]);
  });

  // 需求 0237：壳子提供共享模块，cordis 在表里；不在表里的 vendor 包壳子照样不能直接依赖
  test('壳子能直接依赖 cordis，不能直接依赖别的 vendor 包', () => {
    const web = makePackage('@openatelier/web', 'apps/web', {
      cordis: 'workspace:*',
      '@cordisjs/loader': 'workspace:*',
    });
    expect(checkInternalDependencies(web, ALL_PACKAGES)).toEqual([
      expect.stringContaining('@openatelier/web 不能直接依赖 @cordisjs/loader'),
    ]);
  });
});

describe('第三方依赖', () => {
  test('引擎的包只在引擎插件里，且版本写死；哪些包算引擎的按引擎插件声明的 scope 认', () => {
    const engine = makePackage('@openatelier/plugin-engine', 'plugins/engine', {
      '@getzorbo/server': '0.19.0',
      '@getzorbo/client': '^0.19.0',
      '@getzorbo/protocol': '~0.19.0',
    });
    const agents = makePackage('@openatelier/plugin-agent-tree', 'plugins/agent-tree', {
      '@getzorbo/client': '0.19.0',
    });
    expect(checkThirdPartyDependencies(engine, ENGINE)).toEqual([
      expect.stringContaining('@getzorbo/client 要写死版本'),
      expect.stringContaining('@getzorbo/protocol 要写死版本'),
    ]);
    expect(checkThirdPartyDependencies(agents, ENGINE)).toEqual([
      expect.stringContaining('内部引擎的包只在引擎插件里出现'),
    ]);
  });

  test('Electron 只在 Mac 客户端里', () => {
    const web = makePackage('@openatelier/web', 'apps/web', { electron: '44.2.0' });
    expect(checkThirdPartyDependencies(web, ENGINE)).toEqual([
      expect.stringContaining('Electron 只在 Mac 客户端入口里出现'),
    ]);
  });

  test('核心和 host 侧不依赖 React', () => {
    const clientCore = makePackage('@openatelier/client-core', 'packages/client-core', {
      react: '^19.3.1',
    });
    const ui = makePackage('@openatelier/ui', 'packages/ui', { react: '^19.3.1' });
    expect(checkThirdPartyDependencies(clientCore, ENGINE)).toHaveLength(1);
    expect(checkThirdPartyDependencies(ui, ENGINE)).toEqual([]);
  });
});

describe('相对路径导入', () => {
  const clientCore = makePackage('@openatelier/client-core', 'packages/client-core');

  test('包内的相对导入可以', () => {
    const files = [
      { path: 'packages/client-core/src/a/b.ts', content: "import { c } from '../c.ts';" },
    ];
    expect(checkRelativeImports(clientCore, files)).toEqual([]);
  });

  test('跨出包目录的相对导入不行', () => {
    const files = [
      {
        path: 'packages/client-core/src/index.ts',
        content:
          "export { x } from '../../sdk/src/index.ts';\nconst y = await import('../../ui/src/y.ts');",
      },
    ];
    expect(checkRelativeImports(clientCore, files)).toHaveLength(2);
  });
});

test('假的正式插件和示例插件都不能声明另一个插件包为依赖', () => {
  for (const directory of ['plugins/consumer', 'tests/fixtures/plugins/consumer']) {
    const consumer = makePackage('@openatelier/plugin-consumer', directory, {
      '@openatelier/sdk': 'workspace:*',
      '@openatelier/plugin-provider': 'workspace:*',
    });
    const provider = makePackage('@openatelier/plugin-provider', 'plugins/provider');
    expect(checkInternalDependencies(consumer, [consumer, provider])).toEqual([
      expect.stringContaining('不能依赖 @openatelier/plugin-provider'),
    ]);
  }
});

test('依赖门禁真实入口拒绝假插件导入另一插件包', () => {
  const temporary = mkdtempDisposableSync(join(tmpdir(), 'openatelier-dependency-check-'));
  onTestFinished(() => temporary.remove());
  const root = temporary.path;
  const packages = [
    {
      path: 'engine',
      name: '@openatelier/plugin-engine',
      openatelier: { engine: { name: 'zorbo', packageScope: '@getzorbo/' } },
    },
    {
      path: 'consumer',
      name: '@openatelier/plugin-consumer',
      dependencies: { '@openatelier/plugin-provider': 'workspace:*' },
    },
    { path: 'provider', name: '@openatelier/plugin-provider' },
  ];
  for (const pkg of packages) {
    mkdirSync(join(root, 'plugins', pkg.path), { recursive: true });
    writeFileSync(join(root, 'plugins', pkg.path, 'package.json'), JSON.stringify(pkg));
  }
  writeFileSync(join(root, 'plugins/consumer/index.ts'), "import '@openatelier/plugin-provider';");
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('./check-dependencies.ts', import.meta.url))],
    { cwd: root, encoding: 'utf8' },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    '@openatelier/plugin-consumer 不能依赖 @openatelier/plugin-provider',
  );
});
