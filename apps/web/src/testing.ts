import { createPluginTestApis, type BuiltInPlugin } from '@openatelier/client-core';
import { testPlugins } from 'virtual:openatelier/test-plugins';
import type { LocalHostSource } from './desktop-bridge.ts';
import { createStorageFaults } from './storage/test-storage.ts';

// 开发模式和测试构建使用测试钩子和写失败注入器；插件表只在测试构建非空。正式构建里整个去掉

export { installTestHook } from './test-hook.ts';

// 地址带上它，测试构建就一个夹具插件都不编进页面：端到端要验「一个插件都没有」时用（需求 0260）
const FIXTURES_PARAM = 'fixtures';
const NO_FIXTURES = 'none';

/**
 * 这一页编进哪些夹具插件：默认是测试构建的整张夹具表；地址带 `?fixtures=none` 时一个都不编（设计第 7.4 节「一个插件都没有」
 * 的端到端，需求 0260）。
 */
export function builtInPluginsFor(search: string): readonly BuiltInPlugin[] {
  return new URLSearchParams(search).get(FIXTURES_PARAM) === NO_FIXTURES ? [] : testPlugins;
}

/** 插件经 `ctx.testing` 交的测试接口（需求 0284）：加载器往里记，测试钩子挂成 `openatelierTest.plugins`。 */
export const pluginTestApis = createPluginTestApis();

/** 这个页面的写失败注入器：先套在存储外面，再交给测试钩子。 */
export const faults = createStorageFaults();

/**
 * `pnpm dev:web` 拉起或接上的本机开发 host：`scripts/dev-web.ts` 经 `VITE_OPENATELIER_LOCAL_HOST` 交过来的地址和凭据；
 * 别的时候（测试构建、端到端测试）没有。开发 host 换了端口时页面不知道，重新加载页面就好。
 * @throws 给了但格式不对时
 */
export function devLocalHost(): LocalHostSource | undefined {
  const raw: unknown = import.meta.env.VITE_OPENATELIER_LOCAL_HOST;
  if (typeof raw !== 'string' || raw === '') {
    return undefined;
  }
  const parsed: unknown = JSON.parse(raw);
  const address: unknown =
    typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'address') : undefined;
  const credential: unknown =
    typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'credential') : undefined;
  if (typeof address !== 'string' || typeof credential !== 'string') {
    throw new Error('VITE_OPENATELIER_LOCAL_HOST 要是 { address, credential }');
  }
  return {
    current: () => Promise.resolve({ address, credential }),
    onChange: () => () => undefined,
  };
}
