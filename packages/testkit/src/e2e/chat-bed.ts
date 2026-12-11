// 对话的端到端要真回合（渲染器画的东西只有真回合才有），照对话主链路的搭法：真 host、真引擎、本机的 CLI，模型走脚本化的假接口（需求 0148）
import {
  isServiceOnline,
  workspacesContract,
  type ConversationKey,
  type HostId,
  type Workspace,
} from '@openatelier/sdk';
import { startHeadlessClient, type HeadlessClient } from '../headless-client.ts';
import {
  createIsolatedEnvironment,
  startHostIn,
  waitUntil,
  type HostProcess,
  type IsolatedEnvironment,
} from '../node/index.ts';

const ENGINE_SERVICES = ['agents', 'workspaces'] as const;

/** 一套跑着的后台：临时环境、里面起的 host、连着它的无头客户端，和事先开好的项目目录。 */
export interface ChatBed {
  readonly environment: IsolatedEnvironment;
  readonly host: HostProcess;
  readonly client: HeadlessClient;
  readonly hostId: HostId;
  readonly workspace: Workspace;
}

/** 建临时环境、起 host、连上无头客户端，等对话服务可用，再把环境里的项目目录开成目录。`beforeAll` 里用。 */
export async function startChatBed(): Promise<ChatBed> {
  const environment = await createIsolatedEnvironment();
  const host = await startHostIn(environment);
  const client = startHeadlessClient({
    endpoints: [{ address: host.url, credential: host.credential }],
  });
  const hostId = await client.hosts.whenOnline(host.url);
  await waitUntil(async () => {
    const services = client.hosts.get(hostId)?.services ?? {};
    return ENGINE_SERVICES.every((name) => isServiceOnline(services[name])) ? true : undefined;
  }, '对话服务可用');
  const workspace = await client.hosts
    .proxy(workspacesContract)
    .call('open', { hostId, path: environment.projectDirectory });
  return { environment, host, client, hostId, workspace };
}

/** 关掉 {@link startChatBed} 起的一套；`beforeAll` 没跑完时是 `undefined`，什么也不做。`afterAll` 里用。 */
export async function stopChatBed(bed: ChatBed | undefined): Promise<void> {
  await bed?.client.close();
  await bed?.host.stop();
  await bed?.environment.dispose();
}

/** 在 Node 这边建一个对话、发第一条「please <marker>」，假模型回 `replyText`，等它回完；返回这个对话（哪台 host 上的哪个对话）。 */
export async function startConversation(
  bed: ChatBed,
  marker: string,
  replyText: string,
): Promise<ConversationKey> {
  const reply = bed.environment.fakeModel.script({
    whenUserSays: marker,
    reply: { kind: 'text', text: replyText },
  });
  const draft = bed.client.conversations.createDraft({
    hostId: bed.hostId,
    workspaceId: bed.workspace.id,
    choice: { provider: 'claude' },
  });
  bed.client.conversations.setDraft(draft.key, { text: `please ${marker}` });
  await bed.client.conversations.send(draft.key, { activeTurnBehavior: 'steer' });
  await reply.taken;
  return draft.key;
}
