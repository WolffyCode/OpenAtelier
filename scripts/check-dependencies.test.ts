import { describe, expect, test } from 'vitest';
import {
  checkInternalDependencies,
  checkRelativeImports,
  checkThirdPartyDependencies,
  type WorkspacePackage,
} from './check-dependencies.ts';

function makePackage(
  name: string,
  dir: string,
  dependencies: Record<string, string> = {},
): WorkspacePackage {
  return { name, dir, dependencies };
}

const ALL_PACKAGES = [
  makePackage('@openatelier/protocol', 'packages/protocol'),
  makePackage('@openatelier/sdk', 'packages/sdk'),
  makePackage('@openatelier/ui', 'packages/ui'),
  makePackage('@openatelier/client-core', 'packages/client-core'),
  makePackage('@openatelier/host-core', 'packages/host-core'),
  makePackage('@openatelier/plugin-agents', 'plugins/agents'),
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
    const plugin = makePackage('@openatelier/plugin-agents', 'plugins/agents', {
      '@openatelier/sdk': 'workspace:*',
      '@openatelier/client-core': 'workspace:*',
    });
    expect(checkInternalDependencies(plugin, ALL_PACKAGES)).toEqual([
      expect.stringContaining('不能依赖 @openatelier/client-core'),
    ]);
  });

  test('tests/fixtures/plugins 下的示例插件跟正式插件一样，只能依赖 sdk、ui、testkit', () => {
    const fixture = makePackage(
      '@openatelier/plugin-demo-cards',
      'tests/fixtures/plugins/demo-cards',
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
      '@openatelier/plugin-agents': 'workspace:*',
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

  test('cordis 只有 sdk、client-core、host-core、testkit 能直接依赖', () => {
    const plugin = makePackage('@openatelier/plugin-agents', 'plugins/agents', {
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
});

describe('第三方依赖', () => {
  test('Paseo 只在引擎插件里，且版本写死', () => {
    const engine = makePackage('@openatelier/plugin-engine', 'plugins/engine', {
      '@getpaseo/server': '0.19.0',
      '@getpaseo/client': '^0.19.0',
    });
    const agents = makePackage('@openatelier/plugin-agents', 'plugins/agents', {
      '@getpaseo/client': '0.19.0',
    });
    expect(checkThirdPartyDependencies(engine)).toEqual([expect.stringContaining('要写死版本')]);
    expect(checkThirdPartyDependencies(agents)).toEqual([
      expect.stringContaining('Paseo 只在内部引擎插件里出现'),
    ]);
  });

  test('Electron 只在 Mac 客户端里', () => {
    const web = makePackage('@openatelier/web', 'apps/web', { electron: '44.2.0' });
    expect(checkThirdPartyDependencies(web)).toEqual([
      expect.stringContaining('Electron 只在 Mac 客户端入口里出现'),
    ]);
  });

  test('核心和 host 侧不依赖 React', () => {
    const clientCore = makePackage('@openatelier/client-core', 'packages/client-core', {
      react: '^19.3.1',
    });
    const ui = makePackage('@openatelier/ui', 'packages/ui', { react: '^19.3.1' });
    expect(checkThirdPartyDependencies(clientCore)).toHaveLength(1);
    expect(checkThirdPartyDependencies(ui)).toEqual([]);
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
