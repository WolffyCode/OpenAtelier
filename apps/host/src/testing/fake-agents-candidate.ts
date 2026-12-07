import { fakeAgentsPlugin } from '@openatelier/testkit/node';
import { testCandidate } from './test-candidates.ts';

/** 测试入口共用的假对话与目录服务，不起内部引擎。 */
export const fakeAgentsCandidate = testCandidate({
  id: 'openatelier.fake-agents',
  name: '假对话',
  provides: ['agents', 'workspaces', 'fakeAgentsControl'],
  module: fakeAgentsPlugin,
});
