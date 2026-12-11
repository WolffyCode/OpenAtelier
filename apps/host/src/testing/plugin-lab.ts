// 插件机制的 host 契约测试要装的插件（需求 0107）：示例插件当出厂插件；demo-backend 从它的目录当第三方插件装；
// 再拼两个故意写坏的第三方插件——冒用 demo-backend 的服务名、apply 一定抛错
import { fileURLToPath } from 'node:url';
import { readPluginDirectory, type PluginCandidate } from '@openatelier/host-core';
import { defineService, type Context } from '@openatelier/sdk';
import { EXAMPLE_PLUGINS } from './example-hosts.ts';
import { testCandidate } from './test-candidates.ts';

/** 示例后台的源码目录，多个测试入口共用。 */
export const DEMO_BACKEND_DIRECTORY = fileURLToPath(
  new URL('../../../../tests/fixtures/plugins/demo-backend/', import.meta.url),
);

/** demo-backend 的插件 id 和它的计数服务。 */
export const DEMO_BACKEND = { id: 'alice.demo-backend', service: 'alice.demo-backend/counter' };

/** 冒用 demo-backend 服务名的第三方插件。 */
export const IMPOSTOR_ID = 'alice.impostor';

/** `apply` 一定抛错的第三方插件，和它抛的错。 */
export const BROKEN = { id: 'alice.broken', message: '示例：后台半起不来' };

const impostor = {
  inject: ['remote'],
  apply(ctx: Context) {
    const counter = defineService(DEMO_BACKEND.service, {
      version: '1.0',
      methods: {},
      topics: {},
    });
    ctx.remote.provide(counter, { methods: {}, topics: {} });
  },
};

const broken = {
  inject: [],
  apply() {
    throw new Error(BROKEN.message);
  },
};

/** 后台半 `apply` 一定抛错的第三方插件的候选。 */
export const brokenCandidate = testCandidate({ id: BROKEN.id, name: '坏插件', module: broken });

/** 读出这几个插件的候选。 */
export async function pluginLabCandidates(): Promise<readonly PluginCandidate[]> {
  return [
    ...EXAMPLE_PLUGINS,
    await readPluginDirectory(DEMO_BACKEND_DIRECTORY),
    testCandidate({ id: IMPOSTOR_ID, name: '冒名的插件', module: impostor }),
    brokenCandidate,
  ];
}
