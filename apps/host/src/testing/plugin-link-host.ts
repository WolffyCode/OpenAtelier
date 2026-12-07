// 两半对接的测试入口：每台进程有独立的假对话服务和第三方计数插件。
import { readPluginDirectory } from '@openatelier/host-core';
import { runHostProcess } from '../run-host.ts';
import { fakeAgentsCandidate } from './fake-agents-candidate.ts';
import { DEMO_BACKEND_DIRECTORY } from './plugin-lab.ts';

const ENABLED_ENV_VALUE = '1';
const MIN_CONTRACT_LEVEL = 1;
const contractOverride = process.env.OPENATELIER_TEST_PLUGIN_CONTRACT;
const isWithoutBackend = process.env.OPENATELIER_TEST_WITHOUT_BACKEND === ENABLED_ENV_VALUE;
// 测试入口已读完这些开关，不让插件后续启动的子进程继承测试变体。
delete process.env.OPENATELIER_TEST_PLUGIN_CONTRACT;
delete process.env.OPENATELIER_TEST_WITHOUT_BACKEND;

await runHostProcess(async () => {
  if (isWithoutBackend) {
    return [fakeAgentsCandidate];
  }
  const backend = await readPluginDirectory(DEMO_BACKEND_DIRECTORY);
  if (contractOverride === undefined || !backend.reading.ok) {
    return [fakeAgentsCandidate, backend];
  }
  const contract = Number(contractOverride);
  if (!Number.isSafeInteger(contract) || contract < MIN_CONTRACT_LEVEL) {
    throw new Error('测试契约级别必须为正整数');
  }
  return [
    fakeAgentsCandidate,
    {
      ...backend,
      reading: { ...backend.reading, manifest: { ...backend.reading.manifest, contract } },
    },
  ];
});
