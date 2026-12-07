/**
 * 不稳定点：自己配的模型提供方（需求 0066）装进真实 host 以后的样子。`models` 配置和密钥文件在 host 起之前写好，
 * 起的是 apps/host 的正式入口；看提供方列表带着「属于哪个 CLI」，用它建对话时 CLI 真按它的环境变量去连模型。
 */
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { agentsContract, SECRETS_DIRECTORY, workspacesContract, z } from '@openatelier/sdk';
import {
  connectProtocolClient,
  createIsolatedEnvironment,
  frameOf,
  startFakeModelServer,
  startHostProcess,
  waitUntil,
  type FakeModelServer,
  type HostProcess,
  type IsolatedEnvironment,
  type ProtocolClient,
} from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { MODEL_SECRETS_FILE } from '../src/host/config/custom-providers.ts';

const CLAUDE_BASED = 'glm-test';
const CODEX_BASED = 'codex-test';
const SECRET_FILE_MODE = 0o600;
const SECRET_DIRECTORY_MODE = 0o700;
const TURN_TIMEOUT_MS = 120_000;

let environment: IsolatedEnvironment;
// 只有密钥文件里的地址指向它：CLI 的请求落到这里，说明密钥文件里的环境变量一路传到了 CLI
let secretModel: FakeModelServer;
let host: HostProcess;
let client: ProtocolClient;
let requestCount = 0;

function thinking(ids: readonly string[]) {
  return ids.map((id) => ({ id, label: id }));
}

function modelsFile(baseUrl: string) {
  return {
    version: 1,
    providers: {
      [CLAUDE_BASED]: {
        cli: 'claude',
        label: 'GLM test',
        description: 'claude based',
        env: { ANTHROPIC_BASE_URL: baseUrl },
        models: [
          {
            id: 'glm-a',
            label: 'GLM A',
            isDefault: true,
            thinkingOptions: thinking(['off', 'high']),
          },
          { id: 'glm-b', label: 'GLM B' },
        ],
      },
      [CODEX_BASED]: {
        cli: 'codex',
        label: 'Codex test',
        models: [{ id: 'gpt-x', label: 'GPT X', thinkingOptions: thinking(['low', 'high']) }],
      },
    },
  };
}

async function writeProviderFiles(): Promise<void> {
  const home = environment.openatelierHome;
  const modelsPath = join(home, 'config', 'models.json');
  await mkdir(dirname(modelsPath), { recursive: true });
  await writeFile(modelsPath, JSON.stringify(modelsFile(environment.fakeModel.url)));
  const secretsPath = join(home, SECRETS_DIRECTORY, MODEL_SECRETS_FILE);
  await mkdir(dirname(secretsPath), { recursive: true, mode: SECRET_DIRECTORY_MODE });
  const secrets = {
    providers: { [CLAUDE_BASED]: { env: { ANTHROPIC_BASE_URL: secretModel.url } } },
  };
  await writeFile(secretsPath, JSON.stringify(secrets));
  await chmod(secretsPath, SECRET_FILE_MODE);
}

beforeAll(async () => {
  environment = await createIsolatedEnvironment();
  secretModel = await startFakeModelServer();
  await writeProviderFiles();
  host = await startHostProcess({
    home: environment.openatelierHome,
    env: environment.baseEnvironment,
  });
  client = await connectProtocolClient(host.url);
  await client.hello(host.credential);
});

afterAll(async () => {
  client?.close();
  await host?.stop();
  await secretModel?.close();
  await environment?.dispose();
});

async function call(method: string, input: unknown): Promise<unknown> {
  requestCount += 1;
  const id = `request-${requestCount}`;
  client.send({ t: 'req', id, method, input });
  const reply = await client.next(frameOf('res', id));
  return reply.result;
}

/** 调一次，成功时按契约的出参解析；失败（比如引擎还没起好，回 UNAVAILABLE）时是 `undefined`。 */
async function callFor<Output extends z.ZodType>(
  method: string,
  input: unknown,
  output: Output,
): Promise<z.output<Output> | undefined> {
  const envelope = z
    .object({ ok: z.literal(true), output: z.unknown() })
    .safeParse(await call(method, input));
  return envelope.success ? output.parse(envelope.data.output) : undefined;
}

/** 等自配的两个都查完（不再是 loading）以后的提供方列表；模型清单在查完以后才有。 */
async function settledProviders() {
  return waitUntil(
    async () => {
      const listed = await callFor(
        'agents.listProviders',
        {},
        agentsContract.methods.listProviders.output,
      );
      const providers = listed?.providers ?? [];
      const custom = providers.filter((entry) => [CLAUDE_BASED, CODEX_BASED].includes(entry.id));
      const isSettled = custom.length === 2 && custom.every((entry) => entry.status !== 'loading');
      return isSettled ? providers : undefined;
    },
    '自配的两个提供方查完',
    TURN_TIMEOUT_MS,
  );
}

/** 拉回来的回复文字，等到含着 expected 为止：回复是一段一段流进来的。 */
async function replyContaining(agentId: string, expected: string): Promise<string> {
  return waitUntil(
    async () => {
      const page = await callFor(
        'agents.fetchTimeline',
        { agentId, direction: 'tail' },
        agentsContract.methods.fetchTimeline.output,
      );
      const replyText = (page?.items ?? [])
        .map((item) => (item.kind === 'message.assistant' ? item.data.text : ''))
        .join('');
      return replyText.includes(expected) ? replyText : undefined;
    },
    '回复回到对话里',
    TURN_TIMEOUT_MS,
  );
}

describe('自己配的模型提供方', () => {
  test('提供方列表带着自配的两个：属于哪个 CLI、名字、说明、模型和强度', async () => {
    const providers = await settledProviders();
    const byId = (id: string) => providers.find((entry) => entry.id === id);

    expect(byId('claude')).toMatchObject({ cli: 'claude', source: 'official' });
    expect(byId(CLAUDE_BASED)).toMatchObject({
      cli: 'claude',
      source: 'custom',
      label: 'GLM test',
      description: 'claude based',
      status: 'ready',
      models: [
        {
          id: 'glm-a',
          label: 'GLM A',
          isDefault: true,
          thinkingOptions: [{ id: 'off' }, { id: 'high' }],
        },
        { id: 'glm-b', label: 'GLM B' },
      ],
    });
    expect(byId(CODEX_BASED)).toMatchObject({
      cli: 'codex',
      source: 'custom',
      label: 'Codex test',
      models: [{ id: 'gpt-x', thinkingOptions: [{ id: 'low' }, { id: 'high' }] }],
    });
  });

  test('用基于 claude 的那个建对话：CLI 按密钥文件里的地址连模型，回复回到对话里', async () => {
    const turn = secretModel.script({ reply: { kind: 'text', text: 'REPLY_FROM_SECRET_URL' } });
    const workspace = await waitUntil(
      () =>
        callFor(
          'workspaces.open',
          { path: environment.projectDirectory },
          workspacesContract.methods.open.output,
        ),
      '目录打得开',
    );
    const agentId = randomUUID();

    const created = await call('agents.create', {
      agentId,
      workspaceId: workspace.id,
      provider: CLAUDE_BASED,
      model: 'glm-b',
      message: { messageId: randomUUID(), text: 'MARK_CUSTOM_PROVIDER' },
    });

    expect(created).toMatchObject({ ok: true, output: { provider: CLAUDE_BASED } });
    const request = await turn.taken;
    expect(request.lastUserText).toContain('MARK_CUSTOM_PROVIDER');
    expect(environment.fakeModel.requestsMentioning('MARK_CUSTOM_PROVIDER')).toEqual([]);
    await expect(replyContaining(agentId, 'REPLY_FROM_SECRET_URL')).resolves.toContain(
      'REPLY_FROM_SECRET_URL',
    );
  });
});
