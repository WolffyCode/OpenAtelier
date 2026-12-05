import { describe, expect, test } from 'vitest';
import { allowedBuildPackages, pinEngineVersion, touchesEngineSuite } from './engine-contract.ts';

// 编出来的引擎 scope，免得本文件自己被引擎名门禁拦下
const SCOPE = '@getzorbo/';

describe('改动碰没碰到引擎这一套测试要测的东西', () => {
  test('改了引擎插件、假接口、host 的入口、主链路经过的包、主链路验收、测试配置或入口脚本：碰到了', () => {
    for (const path of [
      'plugins/engine/src/host/runtime/engine-runtime.ts',
      'packages/testkit/src/node/fake-model-server.ts',
      'apps/host/src/builtin-plugins.ts',
      'packages/protocol/src/agents.ts',
      'packages/host-core/src/remote/subscription.ts',
      'packages/client-core/src/conversations/conversations-service.ts',
      'packages/testkit/src/headless-client.ts',
      'tests/chain/conversation-chain.test.ts',
      'vitest.engine.config.ts',
      'scripts/check-engine.ts',
    ]) {
      expect(touchesEngineSuite({ changedFiles: [path], lockfileDiff: '' }, SCOPE)).toBe(true);
    }
  });

  test('只改了别的目录、名字开头相同的插件：没碰到', () => {
    const changedFiles = ['packages/workbench/src/canvas.ts', 'plugins/engine-extra/index.ts'];
    expect(touchesEngineSuite({ changedFiles, lockfileDiff: '' }, SCOPE)).toBe(false);
  });

  test('锁文件里引擎 scope 下的包有增删：碰到了；只是上下文行、或别的包：没碰到', () => {
    const engineLine = [
      '--- a/pnpm-lock.yaml',
      '+++ b/pnpm-lock.yaml',
      "-  '@getzorbo/server@0.19.0':",
      "+  '@getzorbo/server@0.19.1':",
    ].join('\n');
    const otherLine = [
      "   '@getzorbo/server@0.19.1':",
      "-  'vite@8.4.0':",
      "+  'vite@8.4.1':",
    ].join('\n');

    expect(
      touchesEngineSuite({ changedFiles: ['pnpm-lock.yaml'], lockfileDiff: engineLine }, SCOPE),
    ).toBe(true);
    expect(
      touchesEngineSuite({ changedFiles: ['pnpm-lock.yaml'], lockfileDiff: otherLine }, SCOPE),
    ).toBe(false);
  });
});

describe('换引擎版本', () => {
  const manifest = JSON.stringify({
    name: '@openatelier/plugin-engine',
    dependencies: {
      '@getzorbo/client': '0.19.1',
      '@getzorbo/server': '0.19.1',
      '@openatelier/sdk': 'workspace:*',
    },
  });

  test('引擎的几个包都换成同一个版本，别的依赖不动', () => {
    const pinned = JSON.parse(
      pinEngineVersion(manifest, ['@getzorbo/client', '@getzorbo/server'], '0.20.0'),
    );

    expect(pinned.dependencies).toEqual({
      '@getzorbo/client': '0.20.0',
      '@getzorbo/server': '0.20.0',
      '@openatelier/sdk': 'workspace:*',
    });
  });

  test('声明里的包不在依赖里就抛错，不悄悄跳过', () => {
    expect(() => pinEngineVersion(manifest, ['@getzorbo/relay'], '0.20.0')).toThrow(
      '@getzorbo/relay',
    );
  });
});

describe('放行运行安装脚本的包', () => {
  test('只取 allowBuilds 里值为 true 的，后面别的配置不算', () => {
    const yaml = [
      'packages:',
      '  - apps/*',
      'allowBuilds:',
      '  electron-winstaller: false',
      '  esbuild: true',
      "  '@scope/native': true",
      '  lefthook: false',
      'catalog:',
      '  esbuild: true',
    ].join('\n');

    expect(allowedBuildPackages(yaml)).toEqual(['esbuild', '@scope/native']);
  });

  test('没有 allowBuilds 时一个都不放行', () => {
    expect(allowedBuildPackages('packages:\n  - apps/*\n')).toEqual([]);
  });
});
