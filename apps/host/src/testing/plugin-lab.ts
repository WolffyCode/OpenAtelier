// 插件机制的 host 契约测试要放的插件（需求 0107、0242、0252）：demo-backend，再拼两个故意写坏的个人插件——清单里没声明就提供
// demo-backend 的服务名、apply 一定抛错。都照真的打包、放进数据目录的插件仓，host 照真的装载路登记它们。坏的那两处只在 host
// 进程里发作（看 OPENATELIER_HOME，testkit 起的 host 都带，打包的记录子进程不带）：打包时会跑一遍 apply，一发作就打不了包
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { placePluginFixture, PLUGIN_SOURCES, type PluginOverlay } from '@openatelier/testkit/node';

/** demo-backend 的插件 id 和它的计数服务。 */
export const DEMO_BACKEND = { id: 'alice.demo-backend', service: 'alice.demo-backend/counter' };

/** 清单里没声明、却去提供 demo-backend 服务名的个人插件。 */
export const IMPOSTOR_ID = 'alice.impostor';

/** `apply` 一定抛错的个人插件，和它抛的错。 */
export const BROKEN = { id: 'alice.broken', message: '示例：后台部分起不来' };

const IN_HOST = "process.env['OPENATELIER_HOME'] !== undefined";

// 拿一个只有后台部分的夹具当底子，换掉源清单和后台入口
function hostOnlyOverlay(id: string, hostCode: string): PluginOverlay {
  const name = id.slice(id.indexOf('.') + 1);
  return {
    'plugin.json': JSON.stringify({
      formatVersion: 2,
      id,
      name,
      categories: ['dev'],
      capabilities: [{ text: '示例：故意写坏的后台部分', risk: 'low' }],
    }),
    'src/host/index.ts': hostCode,
  };
}

const IMPOSTOR_OVERLAY = hostOnlyOverlay(
  IMPOSTOR_ID,
  `import { defineService, type HostPluginContext } from '@openatelier/sdk';

export function apply(ctx: HostPluginContext): void {
  if (${IN_HOST}) {
    const counter = defineService(${JSON.stringify(DEMO_BACKEND.service)}, { version: '1.0', methods: {}, topics: {} });
    ctx.services.provide(counter, { methods: {}, topics: {} });
  }
}
`,
);

const BROKEN_OVERLAY = hostOnlyOverlay(
  BROKEN.id,
  `export function apply(): void {
  if (${IN_HOST}) {
    throw new Error(${JSON.stringify(BROKEN.message)});
  }
}
`,
);

/** 建一个数据目录，插件仓里放着 demo-backend、冒名的、抛错的三个插件；用完由调用方删。 */
export async function labHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'openatelier-plugin-lab-'));
  await placePluginFixture({ source: PLUGIN_SOURCES.demoBackend, home });
  for (const overlay of [IMPOSTOR_OVERLAY, BROKEN_OVERLAY]) {
    await placePluginFixture({ source: PLUGIN_SOURCES.greeterPlain, home, overlay });
  }
  return home;
}
