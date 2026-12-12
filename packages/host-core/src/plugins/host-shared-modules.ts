// host 这边的共享模块（需求 0237、0242，设计第 10.5 节）：插件的 host.js、shared.js 打包时把共享模块留成 external，
// 版本目录在数据目录下、旁边没有 node_modules，打包好的 host 又把这些模块都编进了自己的 host.js，按名字解析哪儿都找不到。
// 所以用 Node 的模块钩子接住插件代码里的这几个说明符，换成一个现生成的模块，它把 host 自己 import 到的那一份原样转出去：
// 插件和 host 共用同一份 zod、cordis、sdk，`instanceof RemoteError` 才认得出。
import { registerHooks } from 'node:module';
import * as config from '@openatelier/config';
import * as protocol from '@openatelier/protocol';
import * as sdk from '@openatelier/sdk';
import type { SharedModuleName } from '@openatelier/sdk';
import * as cordis from 'cordis';
import * as zod from 'zod';

/** host 上有的共享模块：React 一家和 ui 只在页面上有，插件的后台部分 import 它们照样解析失败。 */
type HostSharedModuleName = Exclude<SharedModuleName, `react${string}` | '@openatelier/ui'>;

// 按 HostSharedModuleName 列全：共享模块表加了一项，这里不跟着加就过不了类型检查
const HOST_SHARED_MODULES: Readonly<Record<HostSharedModuleName, object>> = {
  zod,
  cordis,
  '@openatelier/sdk': sdk,
  '@openatelier/protocol': protocol,
  '@openatelier/config': config,
};

// 现生成的模块从这里取 host 的那一份；同一个进程里起几个 host（进程内的测试）共用这一张表
const TABLE_KEY = 'openatelier.host-shared-modules';
const SHARED_URL_PREFIX = 'openatelier-host-shared:';

function isHostSharedModule(specifier: string): specifier is HostSharedModuleName {
  return Object.hasOwn(HOST_SHARED_MODULES, specifier);
}

/**
 * 转出 host 那一份的模块源码：每个导出各转一个，默认导出也在里面。导出名按字符串写，`catch` 这类关键字（zod 就有）也转得出。
 */
function forwardingSourceOf(name: HostSharedModuleName): string {
  const names = Object.keys(HOST_SHARED_MODULES[name]);
  const bindings = names.map(
    (exported, index) => `const binding${String(index)} = shared[${JSON.stringify(exported)}];`,
  );
  const exports = names.map(
    (exported, index) => `binding${String(index)} as ${JSON.stringify(exported)}`,
  );
  return [
    `const shared = globalThis[Symbol.for(${JSON.stringify(TABLE_KEY)})][${JSON.stringify(name)}];`,
    ...bindings,
    `export { ${exports.join(', ')} };`,
    '',
  ].join('\n');
}

/**
 * 从现在起，`isPluginModule` 认的模块里 import 共享模块，都拿到 host 自己那一份；别的模块照常解析。
 * @returns 撤掉这组钩子的函数（插件服务停的时候调）
 */
export function pointSharedModulesToHost(isPluginModule: (url: string) => boolean): () => void {
  Reflect.set(globalThis, Symbol.for(TABLE_KEY), HOST_SHARED_MODULES);
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const parent = context.parentURL;
      const isFromPlugin = parent !== undefined && isPluginModule(parent);
      if (!isFromPlugin || !isHostSharedModule(specifier)) {
        return nextResolve(specifier, context);
      }
      return { url: `${SHARED_URL_PREFIX}${specifier}`, format: 'module', shortCircuit: true };
    },
    load(url, context, nextLoad) {
      const name = url.slice(SHARED_URL_PREFIX.length);
      if (!url.startsWith(SHARED_URL_PREFIX) || !isHostSharedModule(name)) {
        return nextLoad(url, context);
      }
      return { format: 'module', source: forwardingSourceOf(name), shortCircuit: true };
    },
  });
  return () => hooks.deregister();
}
