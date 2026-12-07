// 内部引擎的数据在 host 数据目录下的哪里，以出厂清单为准（需求 0107）：契约测试按它找引擎的文件
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundledPluginsSchema } from '@openatelier/sdk';

const BUNDLED_FILE = new URL('../../../bundled.json', import.meta.url);
const MANIFEST_FILE = new URL('../../plugin.json', import.meta.url);

function readJson(file: URL): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/**
 * 数据目录是 `openatelierHome` 的 host 上，内部引擎的数据目录（插件的 `ctx.self.dataDir`）。
 * @throws 出厂清单里没写引擎的 `dataDir` 时
 */
export function engineHomeIn(openatelierHome: string): string {
  const manifest = readJson(MANIFEST_FILE);
  const id: unknown =
    typeof manifest === 'object' && manifest !== null ? Reflect.get(manifest, 'id') : undefined;
  const { plugins } = bundledPluginsSchema.parse(readJson(BUNDLED_FILE));
  const dataDir = plugins.find((plugin) => plugin.id === id)?.dataDir;
  if (dataDir === undefined) {
    throw new Error('出厂清单里没写内部引擎的 dataDir');
  }
  return join(openatelierHome, dataDir);
}
