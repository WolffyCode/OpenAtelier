import {
  hostIdSchema,
  type Agent,
  type AgentId,
  type BackgroundWorkItem,
  type HostId,
  type ServiceStatus,
  type Subagent,
} from '@openatelier/sdk';
import { startHeadlessClient } from '../headless-client.ts';
import {
  fakeAgentsControlContract,
  type AgentPatch,
  type FAKE_SERVICES,
  type FakeCall,
} from './fake-agents-control.ts';
import { startHostProcess, type HostProcess } from './host-process.ts';
import { startRelay } from './relay.ts';

// 跟 startHostProcess 找默认入口一样按路径找：入口要用 apps/host 的 runHostProcess
const FAKE_AGENTS_ENTRY = new URL(
  '../../../../apps/host/src/testing/fake-agents-host.ts',
  import.meta.url,
);

/** 测试摆数据、推状态的入口：每个方法是控制服务的一次调用，走真实的协议。 */
export interface FakeAgentsControl {
  /** 放进一个对话（有同 id 的就换掉），推给订了列表的客户端。 */
  putAgent(agent: Agent): Promise<void>;
  /** 改一个对话的几个字段，推给订了列表的客户端；回改完的对话。 */
  patchAgent(agentId: AgentId, patch: AgentPatch): Promise<Agent>;
  /** 删掉一个对话。 */
  removeAgent(agentId: AgentId): Promise<void>;
  /** 摆一个对话的后台任务（整份换掉），推给订了它的客户端，对话上的个数跟着变。 */
  setBackgroundWork(agentId: AgentId, items: readonly BackgroundWorkItem[]): Promise<void>;
  /** 摆一个对话的子 agent（整份换掉），变化推给订了它的客户端。 */
  setSubagents(agentId: AgentId, items: readonly Subagent[]): Promise<void>;
  /** 改对话服务或目录服务的可用状态。 */
  setServiceStatus(service: (typeof FAKE_SERVICES)[number], status: ServiceStatus): Promise<void>;
  /** 对话服务、目录服务收到过的方法调用，按先后。 */
  calls(): Promise<FakeCall[]>;
  /** 清空调用记录。 */
  clearCalls(): Promise<void>;
}

/** 跑起来的假 host。 */
export interface FakeAgentsHost extends Pick<
  HostProcess,
  'credential' | 'home' | 'userHome' | 'logFile'
> {
  /** 页面、客户端连它用的地址：经一个能掐断的转发，见 {@link FakeAgentsHost.cut}。 */
  readonly url: string;
  readonly hostId: HostId;
  readonly control: FakeAgentsControl;
  /** 掐断经 `url` 连进来的所有连接，恢复之前新来的也直接关掉：造「连不上后台」。控制用的连接不受影响。 */
  cut(): void;
  /** 恢复转发，客户端照自己的退避连回来。 */
  restore(): void;
  /** 关掉控制用的连接和转发，停掉 host 进程。 */
  stop(): Promise<void>;
}

/**
 * 起一台假 host：真实的 host 进程，只装内存里的假对话、目录服务（不带内部引擎），前面放一个能掐断的转发，
 * 再直连一个控制用的无头客户端。给端到端测试用，要真实回合的放主链路验收。数据只在内存里，停了就没了。
 * @throws（Promise 失败）host 进程没起来时
 */
export async function startFakeAgentsHost(): Promise<FakeAgentsHost> {
  const host = await startHostProcess({ entry: FAKE_AGENTS_ENTRY });
  const relay = await startRelay(host.port);
  const client = startHeadlessClient({
    endpoints: [{ address: host.url, credential: host.credential }],
  });
  const hostId = hostIdSchema.parse(await client.hosts.whenOnline(host.url));
  const proxy = client.hosts.proxy(fakeAgentsControlContract);
  const control: FakeAgentsControl = {
    putAgent: async (agent) => {
      await proxy.call('putAgent', { hostId, agent });
    },
    patchAgent: (agentId, patch) => proxy.call('patchAgent', { hostId, agentId, patch }),
    removeAgent: async (agentId) => {
      await proxy.call('removeAgent', { hostId, agentId });
    },
    setBackgroundWork: async (agentId, items) => {
      await proxy.call('setBackgroundWork', { hostId, agentId, items: [...items] });
    },
    setSubagents: async (agentId, items) => {
      await proxy.call('setSubagents', { hostId, agentId, items: [...items] });
    },
    setServiceStatus: async (service, status) => {
      await proxy.call('setServiceStatus', { hostId, service, status });
    },
    calls: async () => (await proxy.call('calls', { hostId })).calls,
    clearCalls: async () => {
      await proxy.call('clearCalls', { hostId });
    },
  };
  const { credential, home, userHome, logFile } = host;
  return {
    url: relay.url,
    credential,
    home,
    userHome,
    logFile,
    hostId,
    control,
    cut: () => relay.cut(),
    restore: () => relay.restore(),
    stop: async () => {
      await client.close();
      await relay.close();
      await host.stop();
    },
  };
}
