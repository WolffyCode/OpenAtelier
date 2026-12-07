// 两半对接的测试入口：每台进程有独立的假对话服务和第三方计数插件。
import { fileURLToPath } from 'node:url';
import { readPluginDirectory } from '@openatelier/host-core';
import { runHostProcess } from '../run-host.ts';
import { fakeAgentsCandidate } from './fake-agents-candidate.ts';

const directory = fileURLToPath(
  new URL('../../../../tests/fixtures/plugins/demo-backend/', import.meta.url),
);
const contractOverride = process.env.OPENATELIER_TEST_PLUGIN_CONTRACT;
const isWithoutBackend = process.env.OPENATELIER_TEST_WITHOUT_BACKEND === '1';
delete process.env.OPENATELIER_TEST_PLUGIN_CONTRACT;
delete process.env.OPENATELIER_TEST_WITHOUT_BACKEND;

await runHostProcess(async () => {
  if (isWithoutBackend) {
    return [fakeAgentsCandidate];
  }
  const backend = await readPluginDirectory(directory);
  if (contractOverride === undefined || !backend.reading.ok) {
    return [fakeAgentsCandidate, backend];
  }
  const contract = Number(contractOverride);
  if (!Number.isSafeInteger(contract) || contract < 1) {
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
