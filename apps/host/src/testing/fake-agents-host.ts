// 纯数据端到端共用的入口：假对话、假目录直接挂在 host 上；真实回合在主链路验收里用正式入口测。
import { testOnlyServices } from '@openatelier/host-core/test-services';
import { fakeAgentsServices } from '@openatelier/testkit/node';
import { runHostProcess } from '../run-host.ts';

await runHostProcess({ testServices: [testOnlyServices(fakeAgentsServices)] });
