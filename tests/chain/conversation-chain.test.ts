/**
 * 对话主链路的无头验收（需求 0021）：真实的 host 进程（apps/host 的正式入口，装着内部引擎插件）、真实引擎、
 * 本机的 claude 和 codex，模型走脚本化的假接口。两个无头客户端 A、B 走一遍用户会走的流程，每一步核对两边一致。
 * 回合统计和后台任务（需求 0051）跟着这条流程一起验：回复说完带上统计，后台命令两边都看得到、一边停了两边都没了。
 * 撤回（需求 0055）也是：一边撤回一条消息，两边的那一轮一起离开对话。CLI 自己起的子 agent（需求 0057）：两边都看到它，
 * 一边打开它的过程看得到它的回复。分叉（需求 0059）：从第一轮的尾巴分出一个新对话，模型收到那段历史。附件（需求 0064）：
 * 拿这台 host 上的一张图随消息发，两边那条消息都带着图片，模型收到图片。
 * 各个用例按顺序接着上一个的对话往下走，前面的挂了后面的跟着挂。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  agentsContract,
  fsContract,
  workspacesContract,
  type ChatItem,
  type Workspace,
} from '@openatelier/sdk';
import { startHeadlessClient, type HeadlessClient } from '@openatelier/testkit/headless';
import {
  createIsolatedEnvironment,
  startHostProcess,
  startRelay,
  waitUntil,
  type HostProcess,
  type IsolatedEnvironment,
  type Relay,
} from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

type Conversations = HeadlessClient['conversations'];
type Conversation = NonNullable<ReturnType<Conversations['get']>>;
type ConversationKey = Parameters<Conversations['get']>[0];
type HostId = ConversationKey['hostId'];

const ENGINE_SERVICES = ['agents', 'workspaces'] as const;
const FIRST_REPLY = 'the first answer streams in several pieces';
const HELD_REPLY = 'an answer that never finishes';
const RECONNECT_REPLY = 'an answer that arrives while B is offline';
const BACKGROUND_COMMAND = 'sleep 300';
const REWOUND_PROMPT = 'please MARK_REWOUND';
const REWOUND_REPLY = 'an answer that gets rewound';
const SUBAGENT_TASK = 'chain sub task';
const SUBAGENT_REPLY = 'the subagent reports back';
// claude 起子 agent 的工具，新旧版本叫法不同
const SUBAGENT_TOOLS = ['Agent', 'Task'];
const HISTORY_CATCH_UP = { timeout: 30_000, interval: 100 };
const PROVIDERS_READY = { timeout: 30_000, interval: 200 };
// 1×1 的 png，引擎按图片收得下
const PIXEL_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

let environment: IsolatedEnvironment;
let host: HostProcess;
let relay: Relay;
let clientA: HeadlessClient;
let clientB: HeadlessClient;
let hostId: HostId;
let workspace: Workspace;
let key: ConversationKey;
// 放手对话、退订、关订阅，测完一起做
const releases: (() => void)[] = [];

beforeAll(async () => {
  environment = await createIsolatedEnvironment();
  host = await startHostProcess({
    home: environment.openatelierHome,
    env: environment.baseEnvironment,
  });
  relay = await startRelay(host.port);
  const credential = host.credential;
  clientA = startHeadlessClient({ endpoints: [{ address: host.url, credential }] });
  // B 经转发连同一台 host，断线那一步掐的是它
  clientB = startHeadlessClient({ endpoints: [{ address: relay.url, credential }] });
});

afterAll(async () => {
  for (const release of releases) {
    release();
  }
  await clientA?.close();
  await clientB?.close();
  await relay?.close();
  await host?.stop();
  await environment?.dispose();
});

function conversationOf(client: HeadlessClient): Conversation | undefined {
  return client.conversations.get(key);
}

async function waitForConversation(
  client: HeadlessClient,
  check: (conversation: Conversation) => boolean,
  label: string,
): Promise<Conversation> {
  return waitUntil(async () => {
    const conversation = conversationOf(client);
    return conversation !== undefined && check(conversation) ? conversation : undefined;
  }, label);
}

/** 两边都等到同一个状态。 */
async function waitForBoth(
  check: (conversation: Conversation) => boolean,
  label: string,
): Promise<void> {
  await waitForConversation(clientA, check, `A：${label}`);
  await waitForConversation(clientB, check, `B：${label}`);
}

/** host 给的条目；自己刚发、还没回声的本地消息不算。 */
function hostItems(conversation: Conversation | undefined): ChatItem[] {
  const items = conversation?.window.items ?? [];
  return items.filter((item): item is ChatItem => item.position !== null);
}

function hasPending(conversation: Conversation): boolean {
  return (conversation.agent?.pendingPermissions.length ?? 0) > 0;
}

// 跟拉回来的历史比时不比 at：实时推送带的是推送那一刻的时间，拉回来的是存下来那一行的时间（0020 契约测试里同样不比）
function withoutTime(items: readonly ChatItem[]) {
  return items.map(({ at: _at, ...rest }) => rest);
}

function isIdle(conversation: Conversation): boolean {
  return conversation.agent?.status === 'idle';
}

function hasAssistantText(conversation: Conversation, text: string): boolean {
  return hostItems(conversation).some(
    (item) => item.kind === 'message.assistant' && item.data.text === text,
  );
}

function userTexts(conversation: Conversation | undefined): string[] {
  return hostItems(conversation).flatMap((item) =>
    item.kind === 'message.user' ? [item.data.text] : [],
  );
}

/** 这条回复带着的回合统计都有哪几项；还没带上、不是回复都是 `undefined`。 */
function replyMetricLabels(conversation: Conversation, text: string): string[] | undefined {
  const reply = hostItems(conversation).find(
    (item) => item.kind === 'message.assistant' && item.data.text === text,
  );
  const hasMetrics = reply !== undefined && 'turnMetrics' in reply;
  return hasMetrics ? reply.turnMetrics?.map((metric) => metric.label) : undefined;
}

/** 这句话那条用户消息的 id；对话里没有这句话是 `undefined`。 */
function messageIdOf(conversation: Conversation | undefined, text: string): string | undefined {
  for (const item of hostItems(conversation)) {
    if (item.kind === 'message.user' && item.data.text === text) {
      return item.data.messageId ?? undefined;
    }
  }
  return undefined;
}

function spawnToolName(): string {
  const offered = environment.fakeModel.requests.at(-1)?.toolNames ?? [];
  return offered.find((tool) => SUBAGENT_TOOLS.includes(tool)) ?? 'Agent';
}

function hasFinishedSubagent(conversation: Conversation): boolean {
  const subagents = conversation.subagents ?? [];
  return subagents.some(
    (subagent) => subagent.description === SUBAGENT_TASK && subagent.status === 'completed',
  );
}

/** 一个客户端看到的对话：对话本身、条目、排队、后台任务、子 agent。 */
function viewOf(client: HeadlessClient) {
  const conversation = conversationOf(client);
  return {
    agent: conversation?.agent ?? null,
    items: hostItems(conversation),
    queue: conversation?.queue ?? null,
    backgroundWork: conversation?.backgroundWork ?? null,
    subagents: conversation?.subagents ?? null,
  };
}

async function expectConsistent(label: string): Promise<void> {
  const isSame = () => JSON.stringify(viewOf(clientA)) === JSON.stringify(viewOf(clientB));
  // 等不到也不在这里报错：下面的 expect 会把两边差在哪儿打出来
  await waitUntil(async () => (isSame() ? true : undefined), `A、B 一致：${label}`).catch(
    () => undefined,
  );
  expect(viewOf(clientB)).toEqual(viewOf(clientA));
}

/** 记下一个客户端看到的每条助手回复先后有过哪些文字。 */
function recordAssistantTexts(client: HeadlessClient): Map<string, Set<string>> {
  const texts = new Map<string, Set<string>>();
  const unsubscribe = client.conversations.subscribe(key, () => {
    for (const item of hostItems(conversationOf(client))) {
      if (item.kind === 'message.assistant') {
        const seen = texts.get(item.id) ?? new Set<string>();
        seen.add(item.data.text);
        texts.set(item.id, seen);
      }
    }
  });
  releases.push(unsubscribe);
  return texts;
}

async function send(
  client: HeadlessClient,
  text: string,
  activeTurnBehavior: 'interrupt' | 'queue' = 'interrupt',
) {
  client.conversations.setDraft(key, { text });
  return client.conversations.send(key, { activeTurnBehavior });
}

function acquireFull(client: HeadlessClient): void {
  const lease = client.conversations.acquire(key, { isFull: true });
  releases.push(() => lease.release());
}

describe('对话主链路', () => {
  test('两个客户端只给地址和凭据，连上同一台 host，认下同一个 hostId，等到对话服务可用', async () => {
    hostId = await clientA.hosts.whenOnline(host.url);
    expect(hostId).toBe(host.hostId);
    expect(await clientB.hosts.whenOnline(relay.url)).toBe(hostId);
    for (const client of [clientA, clientB]) {
      await waitUntil(async () => {
        const services = client.hosts.get(hostId)?.services ?? {};
        const isReady = ENGINE_SERVICES.every((name) => services[name]?.available === true);
        return isReady ? true : undefined;
      }, '对话服务可用');
    }
  });

  test('A 打开项目目录，B 的目录列表里出现同一个目录', async () => {
    const seenByB = new Map<string, Workspace>();
    const handle = clientB.hosts.proxy(workspacesContract).watch(
      'list',
      { hostId },
      {
        onOpening: ({ data }) => {
          for (const item of data.items) {
            seenByB.set(item.id, item);
          }
        },
        onEvent: (event) => {
          if (event.kind === 'upsert') {
            seenByB.set(event.workspace.id, event.workspace);
          }
        },
      },
    );
    releases.push(() => handle.close());
    workspace = await clientA.hosts
      .proxy(workspacesContract)
      .call('open', { hostId, path: environment.projectDirectory });
    const seen = await waitUntil(async () => seenByB.get(workspace.id), 'B 看到这个目录');
    expect(seen).toEqual(workspace);
  });

  // 需求 0056：输入框的 @ 和 / 在发第一条之前就能用
  test('还没有对话：B 在这个目录里找得到文件，按选的 CLI 列得出命令', async () => {
    await expect(
      clientB.hosts
        .proxy(workspacesContract)
        .call('searchFiles', { hostId, workspaceId: workspace.id, query: 'claude' }),
    ).resolves.toEqual({ items: [{ path: 'CLAUDE.md', kind: 'file' }] });
    // 提供方起来以后才加载完，加载完之前列命令回 UNAVAILABLE
    await vi.waitFor(async () => {
      const { commands } = await clientB.hosts
        .proxy(agentsContract)
        .call('listDraftCommands', { hostId, provider: 'claude', workspaceId: workspace.id });
      expect(commands.map((command) => command.name)).toContain('user-skill');
    }, PROVIDERS_READY);
  });

  test('A 新建对话、发第一条：B 也看到这个对话；回复在两边都是同一条原地变长，最后文字完整', async () => {
    const reply = environment.fakeModel.script({
      whenUserSays: 'MARK_FIRST',
      reply: { kind: 'text', text: FIRST_REPLY },
      isHeld: true,
    });
    const draft = clientA.conversations.createDraft({
      hostId,
      workspaceId: workspace.id,
      choice: { provider: 'claude' },
    });
    key = draft.key;
    releases.push(() => draft.release());
    acquireFull(clientA);
    const textsOnA = recordAssistantTexts(clientA);

    expect(await send(clientA, 'please MARK_FIRST')).toBe('created');
    acquireFull(clientB);
    const textsOnB = recordAssistantTexts(clientB);
    await reply.taken;
    // 回复停在第一段：等两边都订上全文了再放行，两边都看得到它变长
    await waitForBoth((conversation) => conversation.sync === 'live', '订上全文');
    reply.release();

    await waitForBoth(
      (conversation) => isIdle(conversation) && hasAssistantText(conversation, FIRST_REPLY),
      '第一条回复完整',
    );
    for (const texts of [textsOnA, textsOnB]) {
      expect([...texts.values()].map((seen) => seen.has(FIRST_REPLY))).toEqual([true]);
      expect([...texts.values()][0]?.size).toBeGreaterThan(1);
    }
    await expectConsistent('第一条回复之后');
  });

  test('第一条回复说完：两边那一条回复都带上这一轮的统计，对话上有最近一次的用量，没有正在跑的回合', async () => {
    await waitForBoth(
      (conversation) => replyMetricLabels(conversation, FIRST_REPLY) !== undefined,
      '回复带上回合统计',
    );
    const seenByB = conversationOf(clientB);
    expect(seenByB === undefined ? undefined : replyMetricLabels(seenByB, FIRST_REPLY)).toEqual(
      expect.arrayContaining(['Model', 'Elapsed', 'Tokens']),
    );
    expect(seenByB?.agent).toMatchObject({
      activeTurn: null,
      usage: { outputTokens: expect.any(Number) },
    });
    await expectConsistent('回合统计之后');
  });

  test('B 列得出这个对话能用的命令', async () => {
    const { commands } = await clientB.hosts
      .proxy(agentsContract)
      .call('listCommands', { hostId, agentId: key.agentId });
    expect(commands.map((command) => command.name)).toEqual(
      expect.arrayContaining(['compact', 'user-skill']),
    );
  });

  test('模型调写文件的命令：两边都看到权限请求；B 批准后两边的请求一起消失，命令执行了', async () => {
    const target = join(environment.root, 'chain.txt');
    environment.fakeModel.script({
      whenUserSays: 'MARK_TOOL',
      reply: { kind: 'tool-call', command: `echo chain >> ${target}` },
    });
    expect(await send(clientA, 'please MARK_TOOL')).toBe('sent');
    await waitForBoth(hasPending, '权限请求');
    const request = conversationOf(clientB)?.agent?.pendingPermissions[0];
    expect(request).toMatchObject({ kind: 'tool', detail: { type: 'shell' } });

    await clientB.hosts.proxy(agentsContract).call('respond', {
      hostId,
      agentId: key.agentId,
      requestId: request?.id ?? '',
      response: { behavior: 'allow' },
    });
    await waitForBoth(
      (conversation) => !hasPending(conversation) && isIdle(conversation),
      '请求消失、回合结束',
    );
    const tool = hostItems(conversationOf(clientA)).find((item) => item.kind === 'tool.shell');
    expect(tool?.data).toMatchObject({ status: 'completed' });
    expect(await readFile(target, 'utf8')).toBe('chain\n');
    await expectConsistent('批准之后');
  });

  test('模型把命令留在后台跑：两边都看到这一件后台任务和对话上的个数；B 停掉它，两边一起没了', async () => {
    environment.fakeModel.script({
      whenUserSays: 'MARK_BACKGROUND',
      reply: {
        kind: 'tool-use',
        name: 'Bash',
        input: { command: BACKGROUND_COMMAND, run_in_background: true },
      },
    });
    expect(await send(clientA, 'please MARK_BACKGROUND')).toBe('sent');
    await waitForBoth((conversation) => {
      const isListed = conversation.backgroundWork?.[0]?.command === BACKGROUND_COMMAND;
      const isCounted = conversation.agent?.backgroundWork?.runningCount === 1;
      return isListed && isCounted && isIdle(conversation);
    }, '后台任务出现');
    const job = conversationOf(clientB)?.backgroundWork?.[0];
    expect(job).toMatchObject({ kind: 'shell', canStop: true });
    await expectConsistent('后台任务出现之后');

    await clientB.conversations.stopBackgroundWork(key, job?.id ?? '');
    await waitForBoth((conversation) => {
      const isCleared = conversation.backgroundWork?.length === 0;
      return isCleared && conversation.agent?.backgroundWork?.count === 0;
    }, '后台任务停掉');
    await expectConsistent('停掉后台任务之后');
  });

  test('A 再说一轮，B 把这一条撤回：两边的这一轮一起离开对话，前面的还在', async () => {
    environment.fakeModel.script({
      whenUserSays: 'MARK_REWOUND',
      reply: { kind: 'text', text: REWOUND_REPLY },
    });
    expect(await send(clientA, REWOUND_PROMPT)).toBe('sent');
    await waitForBoth(
      (conversation) => isIdle(conversation) && hasAssistantText(conversation, REWOUND_REPLY),
      '要撤的这一轮说完',
    );
    expect(conversationOf(clientB)?.agent?.rewind).toEqual({
      conversation: true,
      files: true,
      both: true,
    });
    const messageId = messageIdOf(conversationOf(clientB), REWOUND_PROMPT);
    expect(messageId).toBeDefined();

    await clientB.conversations.rewind(key, { messageId: messageId ?? '', mode: 'conversation' });
    await waitForBoth((conversation) => {
      const isPromptGone = !userTexts(conversation).includes(REWOUND_PROMPT);
      return isPromptGone && !hasAssistantText(conversation, REWOUND_REPLY);
    }, '撤掉的这一轮离开对话');
    const remaining = await waitForConversation(
      clientA,
      (conversation) => hasAssistantText(conversation, FIRST_REPLY),
      '前面的回复还在',
    );
    expect(userTexts(remaining)).toContain('please MARK_FIRST');
    await expectConsistent('撤回之后');
  });

  test('模型起一个子 agent：两边都看到它跑完；B 打开它的过程，看得到它的回复', async () => {
    environment.fakeModel.script({
      whenUserSays: 'MARK_CHAIN_SUB',
      reply: { kind: 'text', text: SUBAGENT_REPLY },
    });
    environment.fakeModel.script({
      whenUserSays: 'MARK_CHAIN_SPAWN',
      reply: {
        kind: 'tool-use',
        name: spawnToolName(),
        input: {
          description: SUBAGENT_TASK,
          prompt: 'please MARK_CHAIN_SUB',
          subagent_type: 'general-purpose',
        },
      },
    });
    expect(await send(clientA, 'please MARK_CHAIN_SPAWN')).toBe('sent');
    await waitForBoth(
      (conversation) => hasFinishedSubagent(conversation) && isIdle(conversation),
      '子 agent 跑完',
    );
    const subagent = conversationOf(clientB)?.subagents?.find(
      (each) => each.description === SUBAGENT_TASK,
    );
    const lease = clientB.conversations.watchSubagent(key, subagent?.id ?? '');
    releases.push(() => lease.release());
    await waitUntil(async () => {
      const replied = lease
        .current()
        .window.items.some(
          (item) => item.kind === 'message.assistant' && item.data.text === SUBAGENT_REPLY,
        );
      return replied ? true : undefined;
    }, 'B 看到子 agent 的回复');
    expect(lease.current().sync).toBe('live');
    await expectConsistent('子 agent 之后');
  });

  test('B 从第一条回复的尾巴分叉：草稿带着那段历史，发出去建出新对话，模型收到那段历史', async () => {
    const firstReply = hostItems(conversationOf(clientB)).find(
      (item) => item.kind === 'message.assistant' && item.data.text === FIRST_REPLY,
    );
    const boundary =
      firstReply === undefined
        ? undefined
        : {
            epoch: firstReply.position.epoch,
            seq: firstReply.position.seqEnd,
          };
    const draft = await clientB.conversations.fork(key, boundary);
    releases.push(() => draft.release());
    expect(clientB.conversations.get(draft.key)?.draft).toMatchObject({
      workspaceId: workspace.id,
      choice: { provider: 'claude' },
      attachments: [{ kind: 'chatHistory', sourceAgentId: key.agentId }],
    });
    clientB.conversations.setDraft(draft.key, { text: 'please MARK_CHAIN_FORKED' });
    expect(await clientB.conversations.send(draft.key, { activeTurnBehavior: 'queue' })).toBe(
      'created',
    );
    await waitForConversation(clientB, () => true, '新对话');
    await waitUntil(async () => {
      const requests = environment.fakeModel.requestsMentioning('MARK_CHAIN_FORKED');
      return requests.some((request) => request.bodyText.includes(FIRST_REPLY)) ? true : undefined;
    }, '模型收到分叉带的历史');
  });

  test('A 拿这台 host 上的一张图做附件发一条：两边那条消息都带着图片，模型收到图片', async () => {
    const imagePath = join(workspace.path, 'chain-pixel.png');
    await writeFile(imagePath, Buffer.from(PIXEL_PNG, 'base64'));
    await clientA.conversations.attach(key, [{ kind: 'path', path: imagePath }]);
    expect(clientA.conversations.get(key)?.draft.attachments).toMatchObject([
      { kind: 'uploadedFile', role: 'image', name: 'chain-pixel.png' },
    ]);
    expect(await send(clientA, 'please MARK_CHAIN_IMAGE')).toBe('sent');
    await waitForBoth((conversation) => {
      const sent = hostItems(conversation).find(
        (item) => item.kind === 'message.user' && item.data.text === 'please MARK_CHAIN_IMAGE',
      );
      const images = sent?.kind === 'message.user' ? sent.data.images : undefined;
      return images?.length === 1 && isIdle(conversation);
    }, '两边那条消息都带着图片');
    const [request] = environment.fakeModel.requestsMentioning('MARK_CHAIN_IMAGE');
    expect(request?.bodyText).toContain('"type":"image"');
    await expectConsistent('附件之后');
  });

  test('A 暂存换到 codex 再发一条：两边都看到换了提供方、多一条换提供方的条目和 codex 的回复', async () => {
    clientA.conversations.stageSwitch(key, { provider: 'codex' });
    expect(await send(clientA, 'continue on codex')).toBe('switched');
    await waitForBoth((conversation) => {
      const items = hostItems(conversation);
      const isCodex = conversation.agent?.provider === 'codex';
      const hasSwitch = items.some((item) => item.kind === 'providerSwitch');
      const hasCodexReply = items.some(
        (item) => item.kind === 'message.assistant' && item.provider === 'codex',
      );
      return isCodex && hasSwitch && hasCodexReply && isIdle(conversation);
    }, '换到 codex 并回答');
    const switchItem = hostItems(conversationOf(clientA)).find(
      (item) => item.kind === 'providerSwitch',
    );
    expect(switchItem?.data).toMatchObject({ fromProvider: 'claude', toProvider: 'codex' });
    await expectConsistent('换提供方之后');
  });

  test('回合进行中 B 排一条：两边看到排队；A 停止后排队挂起；A 再发一条，挂起的跟着发出', async () => {
    const held = environment.fakeModel.script({
      whenUserSays: 'MARK_HOLD',
      reply: { kind: 'text', text: HELD_REPLY },
      isHeld: true,
    });
    expect(await send(clientA, 'please MARK_HOLD')).toBe('sent');
    await held.taken;
    expect(await send(clientB, 'queued from B', 'queue')).toBe('queued');
    await waitForBoth((conversation) => conversation.queue?.items.length === 1, '排队里有一条');

    await clientA.hosts.proxy(agentsContract).call('cancel', { hostId, agentId: key.agentId });
    held.release();
    await waitForBoth(
      (conversation) => conversation.queue?.held === true && isIdle(conversation),
      '停止后排队挂起',
    );
    expect(conversationOf(clientA)?.queue?.items[0]).toMatchObject({
      text: 'queued from B',
      held: true,
    });

    expect(await send(clientA, 'next after stop')).toBe('sent');
    await waitForBoth((conversation) => {
      const texts = userTexts(conversation);
      const isDrained = conversation.queue?.items.length === 0;
      const hasBoth = texts.includes('next after stop') && texts.includes('queued from B');
      return isDrained && hasBoth && isIdle(conversation);
    }, '挂起的消息跟着发出、排队清空');
    await expectConsistent('停止和排队之后');
  });

  test('B 的网络断了一会儿：回合进行中掉线，重连后掉线期间的回复补齐，不重复', async () => {
    const reply = environment.fakeModel.script({
      whenUserSays: 'MARK_RECONNECT',
      reply: { kind: 'text', text: RECONNECT_REPLY },
      isHeld: true,
    });
    expect(await send(clientA, 'please MARK_RECONNECT')).toBe('sent');
    await reply.taken;
    relay.cut();
    await waitUntil(
      async () => (clientB.hosts.get(hostId)?.state === 'online' ? undefined : true),
      'B 掉线',
    );

    reply.release();
    await waitForConversation(
      clientA,
      (conversation) => isIdle(conversation) && hasAssistantText(conversation, RECONNECT_REPLY),
      'A 收完回复',
    );
    const offlineView = conversationOf(clientB);
    expect(offlineView !== undefined && hasAssistantText(offlineView, RECONNECT_REPLY)).toBe(false);

    relay.restore();
    await waitForConversation(
      clientB,
      (conversation) => isIdle(conversation) && hasAssistantText(conversation, RECONNECT_REPLY),
      'B 重连后补齐',
    );
    const ids = hostItems(conversationOf(clientB)).map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    await expectConsistent('重连之后');
  });

  // 回合统计是回合结束以后才挂到尾巴那一条上的，实时那份和历史谁先带上不一定：重试到一样，超时报最后一次的差别
  test('最后两边的条目跟拉回来的历史逐条一致，回合统计也一样', async () => {
    await vi.waitFor(async () => {
      const page = await clientA.hosts.proxy(agentsContract).call('fetchTimeline', {
        hostId,
        agentId: key.agentId,
        direction: 'tail',
        limit: 200,
      });
      expect(withoutTime(hostItems(conversationOf(clientA)))).toEqual(withoutTime(page.items));
      expect(withoutTime(hostItems(conversationOf(clientB)))).toEqual(withoutTime(page.items));
    }, HISTORY_CATCH_UP);
  });

  // 需求 0035：文件选择器交出去的路径原样来自 fs（选中的那一项的 path，什么都没选时是当前目录的 path），
  // 选择器连真 host 的那一半在 tests/e2e/file-picker/pick.spec.ts；这里验拿它调 workspaces.open 回的路径一致
  test('文件选择器交出的路径拿去 workspaces.open：回的目录路径跟 fs 给的一致', async () => {
    const listed = await clientA.hosts
      .proxy(fsContract)
      .call('list', { hostId, path: environment.projectDirectory });
    const sub = listed.entries.find((entry) => entry.name === 'sub');
    expect(sub?.kind).toBe('dir');
    const workspaces = clientA.hosts.proxy(workspacesContract);
    for (const picked of [sub?.path ?? '', listed.path]) {
      const opened = await workspaces.call('open', { hostId, path: picked });
      expect(opened.path).toBe(picked);
    }
  });
});
