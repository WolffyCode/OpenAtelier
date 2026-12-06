// 端到端测试起的假 host 的入口：只装 testkit 的假对话、目录服务，不装内部引擎。
// 要真实回合的验收在主链路验收里用正式入口测（docs/testing.md）
import { fakeAgentsPlugin } from '@openatelier/testkit/node';
import { runHostProcess } from '../run-host.ts';

await runHostProcess(() => [fakeAgentsPlugin]);
