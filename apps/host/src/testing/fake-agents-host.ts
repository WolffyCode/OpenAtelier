// 纯数据端到端共用的入口：假对话、假目录直接挂在 host 上，不跑真实回合
import { testOnlyServices } from '@openatelier/host-core/test-services';
import { fakeAgentsServices } from '@openatelier/testkit/node';
import { runHostProcess } from '../run-host.ts';
import { intoTestTrash } from './test-trash.ts';

await runHostProcess({
  testServices: [testOnlyServices(fakeAgentsServices)],
  trashOf: intoTestTrash,
});
