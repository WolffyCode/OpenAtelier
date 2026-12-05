import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { locateEnginePackage } from './engine-package.ts';

const ENGINE_PACKAGE_SCOPE = '@getpaseo/';

function enginePluginDependencies(): Record<string, string> {
  const manifest: { dependencies: Record<string, string> } = JSON.parse(
    readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
  );
  return Object.fromEntries(
    Object.entries(manifest.dependencies).filter(([name]) => name.startsWith(ENGINE_PACKAGE_SCOPE)),
  );
}

test('引擎的服务端包和客户端包钉在同一个精确版本上', () => {
  const versions = Object.values(enginePluginDependencies());

  expect(versions).toHaveLength(2);
  expect(new Set(versions).size).toBe(1);
  expect(versions[0]).toMatch(/^\d+\.\d+\.\d+$/);
});

test('找得到装好的服务端包和它的启动脚本，版本就是钉的那个', () => {
  const enginePackage = locateEnginePackage();

  expect(existsSync(enginePackage.supervisorEntrypoint)).toBe(true);
  expect(enginePackage.supervisorEntrypoint.startsWith(enginePackage.root)).toBe(true);
  expect(Object.values(enginePluginDependencies())).toContain(enginePackage.version);
});
