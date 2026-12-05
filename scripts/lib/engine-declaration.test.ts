import { expect, test } from 'vitest';
import { parseEngineDeclaration, readEngineDeclaration } from './engine-declaration.ts';

// 编出来的引擎，免得本文件自己被引擎名门禁拦下
function engineManifest(engine: unknown): unknown {
  return {
    name: '@openatelier/plugin-engine',
    openatelier: { engine },
    dependencies: {
      '@getzorbo/client': '0.19.1',
      '@getzorbo/server': '0.19.1',
      '@openatelier/sdk': 'workspace:*',
    },
    devDependencies: { '@getzorbo/testing': '0.19.1' },
  };
}

test('取出引擎的名字、包的 scope，和引擎插件自己依赖的引擎包', () => {
  const manifest = engineManifest({ name: 'zorbo', packageScope: '@getzorbo/' });
  expect(parseEngineDeclaration(manifest)).toEqual({
    name: 'zorbo',
    packageScope: '@getzorbo/',
    pluginDependencies: ['@getzorbo/client', '@getzorbo/server', '@getzorbo/testing'],
  });
});

test.each([
  ['没声明', undefined],
  ['名字带大写', { name: 'Zorbo', packageScope: '@getzorbo/' }],
  ['名字是空的', { name: '', packageScope: '@getzorbo/' }],
  ['scope 少了结尾的 /', { name: 'zorbo', packageScope: '@getzorbo' }],
  ['scope 少了开头的 @', { name: 'zorbo', packageScope: 'getzorbo/' }],
])('%s：直接报错，不悄悄放过', (_case, engine) => {
  expect(() => parseEngineDeclaration(engineManifest(engine))).toThrow(
    /openatelier\.engine 要声明 name/,
  );
});

test('仓库里的引擎插件声明了引擎，也依赖着引擎的包', () => {
  expect(readEngineDeclaration().pluginDependencies.length).toBeGreaterThan(0);
});
