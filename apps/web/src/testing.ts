import * as demoCards from '@openatelier/plugin-demo-cards';
import * as demoSettings from '@openatelier/plugin-demo-settings';
import type { Context } from '@openatelier/sdk';
import type { TestDemoSettingsHook } from '@openatelier/testkit';
import type { LocalHostSource } from './desktop-bridge.ts';
import { createStorageFaults } from './storage/test-storage.ts';

// 开发模式和测试构建才加载的东西：示例卡片、示例设置页签、测试钩子、写失败注入器。正式构建里整个去掉

export { installTestHook } from './test-hook.ts';
export { demoCards };

/** 按需装上、卸掉示例设置页签，跟装卸一个插件走同一条路。 */
export function demoSettingsHookOf(root: Context): TestDemoSettingsHook {
  let installed: ReturnType<Context['plugin']> | undefined;
  return {
    install: async () => {
      installed = root.plugin(demoSettings);
      await installed;
    },
    uninstall: async () => {
      await installed?.dispose();
      installed = undefined;
    },
  };
}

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
