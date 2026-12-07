// 端到端测试起的假 host 的入口：只装 testkit 的假对话、目录服务，不装内部引擎。
// 要真实回合的验收在主链路验收里用正式入口测（docs/testing.md）
import { fakeAgentsPlugin } from '@openatelier/testkit/node';
import { runHostProcess } from '../run-host.ts';
import { testBundledCandidate } from './test-candidates.ts';

// 假对话插件替内部引擎提供这两个短名服务，再加上测试用的控制服务
const FAKE_AGENTS_SERVICES = ['agents', 'workspaces', 'fakeAgentsControl'];

await runHostProcess(async () => [
  testBundledCandidate({
    id: 'openatelier.fake-agents',
    name: '假对话',
    provides: FAKE_AGENTS_SERVICES,
    module: fakeAgentsPlugin,
  }),
]);
