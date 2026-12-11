// 插件机制的 host 契约测试要装的插件（需求 0107、0242）：demo-backend，再拼两个故意写坏的个人插件——冒用 demo-backend 的
// 服务名、apply 一定抛错。都现构建放进数据目录的插件仓，host 照真的装载路登记它们（K3 加、K6 删，换成 packPluginFixture）
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { installPluginFixture, PLUGIN_SOURCES } from '@openatelier/testkit/node';

/** demo-backend 的插件 id 和它的计数服务。 */
export const DEMO_BACKEND = { id: 'alice.demo-backend', service: 'alice.demo-backend/counter' };

/** 冒用 demo-backend 服务名的个人插件。 */
export const IMPOSTOR_ID = 'alice.impostor';

/** `apply` 一定抛错的个人插件，和它抛的错。 */
export const BROKEN = { id: 'alice.broken', message: '示例：后台部分起不来' };

/** 只有后台部分的一个插件目录：源清单、包声明、后台入口。 */
function hostOnlySource(id: string, hostCode: string): Readonly<Record<string, string>> {
  const name = id.slice(id.indexOf('.') + 1);
  return {
    'plugin.json': JSON.stringify({ formatVersion: 2, id, name, categories: ['dev'] }),
    'package.json': JSON.stringify({
      name: `@openatelier/plugin-${name}`,
      type: 'module',
      exports: { './host': './src/host/index.ts' },
    }),
    'src/host/index.ts': hostCode,
  };
}

const IMPOSTOR_SOURCE = hostOnlySource(
  IMPOSTOR_ID,
  `import { defineService } from '@openatelier/sdk';
export const inject = ['remote'];
export function apply(ctx) {
  const counter = defineService(${JSON.stringify(DEMO_BACKEND.service)}, { version: '1.0', methods: {}, topics: {} });
  ctx.remote.provide(counter, { methods: {}, topics: {} });
}
`,
);

const BROKEN_SOURCE = hostOnlySource(
  BROKEN.id,
  `export const inject = [];
export function apply() {
  throw new Error(${JSON.stringify(BROKEN.message)});
}
`,
);

async function installWritten(
  home: string,
  files: Readonly<Record<string, string>>,
): Promise<void> {
  const source = await mkdtemp(join(tmpdir(), 'openatelier-lab-plugin-'));
  try {
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(source, path)), { recursive: true });
      await writeFile(join(source, path), content);
    }
    await installPluginFixture({ source, home });
  } finally {
    // 测试自己现写的源码
    await rm(source, { recursive: true, force: true });
  }
}

/** 建一个数据目录，插件仓里装着 demo-backend、冒名的、抛错的三个插件；用完由调用方删。 */
export async function labHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'openatelier-plugin-lab-'));
  await installPluginFixture({ source: PLUGIN_SOURCES.demoBackend, home });
  await installWritten(home, IMPOSTOR_SOURCE);
  await installWritten(home, BROKEN_SOURCE);
  return home;
}
