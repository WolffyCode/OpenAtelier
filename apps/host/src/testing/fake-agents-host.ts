// 纯数据端到端共用的入口；真实回合在主链路验收里用正式入口测。
import { runHostProcess } from '../run-host.ts';
import { fakeAgentsCandidate } from './fake-agents-candidate.ts';

await runHostProcess(async () => [fakeAgentsCandidate]);
