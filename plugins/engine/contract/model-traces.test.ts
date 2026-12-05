/**
 * 不稳定点「模型看到的痕迹」：跑一遍会让引擎往模型输入里加东西的几个场景，从假接口记下的请求体里找引擎的
 * 名字，跟 known-traces.ts 的清单逐条对照。
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { EngineClient } from '../src/host/runtime/engine-runtime.ts';
import {
  checkModelTraces,
  KNOWN_MODEL_TRACES,
  stringLeaves,
  type KnownTrace,
  type ScenarioText,
  type TraceScenario,
} from './known-traces.ts';
import {
  createConversation,
  sendMessage,
  startEngine,
  waitForTurnEnd,
  type EngineSession,
} from './support/engine-session.ts';
import {
  createIsolatedEnvironment,
  type IsolatedEnvironment,
} from './support/isolated-environment.ts';
import { waitUntil } from './support/waiting.ts';

let environment: IsolatedEnvironment;
let session: EngineSession;
let workspaceId = '';
const scenarioTexts: ScenarioText[] = [];

function client(): EngineClient {
  return session.client;
}

async function newConversation(provider: 'claude' | 'codex', prompt: string): Promise<string> {
  return createConversation(client(), {
    workspaceId,
    cwd: environment.projectDirectory,
    provider,
    prompt,
  });
}

async function holdNextTurn(agentId: string, marker: string): Promise<() => void> {
  const held = environment.fakeModel.script({
    whenUserSays: marker,
    reply: { kind: 'text', text: 'held answer' },
    isHeld: true,
  });
  await sendMessage(client(), agentId, `long turn ${marker}`);
  await held.taken;
  return () => held.release();
}

const SCENARIOS: Readonly<Record<TraceScenario, () => Promise<void>>> = {
  'claude-turn': async () => {
    await waitForTurnEnd(client(), await newConversation('claude', 'plain claude turn'));
  },
  'codex-turn': async () => {
    await waitForTurnEnd(client(), await newConversation('codex', 'plain codex turn'));
  },
  'tool-call': async () => {
    environment.fakeModel.script({
      whenUserSays: 'MARK_TRACE_TOOL',
      // 只读、无害的命令 claude 自己就放行了，不会弹权限请求；写文件的才会
      reply: { kind: 'tool-call', command: `touch ${environment.root}/trace-tool-ran` },
    });
    const agentId = await newConversation('claude', 'run a tool MARK_TRACE_TOOL');
    const pending = await waitUntil(
      async () => (await client().fetchAgent(agentId))?.agent.pendingPermissions[0],
      '权限请求',
    );
    await client().respondToPermission(agentId, pending.id, { behavior: 'allow' });
    await waitForTurnEnd(client(), agentId);
  },
  steer: async () => {
    const agentId = await newConversation('claude', 'before steering');
    await waitForTurnEnd(client(), agentId);
    const release = await holdNextTurn(agentId, 'MARK_TRACE_HOLD_STEER');
    await client().sendAgentMessage(agentId, 'MARK_TRACE_STEER', {
      messageId: randomUUID(),
      activeTurnBehavior: 'steer',
    });
    release();
    await waitUntil(
      async () => environment.fakeModel.requestsMentioning('MARK_TRACE_STEER')[0],
      '插话发给模型',
    );
    await waitForTurnEnd(client(), agentId);
  },
  'queue-batch': async () => {
    const agentId = await newConversation('claude', 'before queueing');
    await waitForTurnEnd(client(), agentId);
    const release = await holdNextTurn(agentId, 'MARK_TRACE_HOLD_QUEUE');
    for (const text of ['MARK_TRACE_QUEUED_ONE', 'MARK_TRACE_QUEUED_TWO']) {
      await client().sendAgentMessage(agentId, text, {
        messageId: randomUUID(),
        activeTurnBehavior: 'queue',
      });
    }
    release();
    await waitUntil(
      async () => environment.fakeModel.requestsMentioning('MARK_TRACE_QUEUED_TWO')[0],
      '排队的消息发给模型',
    );
    await waitForTurnEnd(client(), agentId);
  },
  'provider-switch': async () => {
    const agentId = await newConversation('claude', 'before switching');
    await waitForTurnEnd(client(), agentId);
    for (const provider of ['codex', 'claude'] as const) {
      await client().switchAgentProvider(agentId, {
        provider,
        text: `now ${provider}`,
        messageId: randomUUID(),
      });
      await waitForTurnEnd(client(), agentId);
    }
  },
};

beforeAll(async () => {
  environment = await createIsolatedEnvironment();
  session = await startEngine(environment);
  workspaceId = (await client().openProject(environment.projectDirectory)).workspace?.id ?? '';
  for (const [scenario, run] of Object.entries(SCENARIOS)) {
    const firstRequest = environment.fakeModel.requests.length;
    await run();
    const requests = environment.fakeModel.requests.slice(firstRequest);
    scenarioTexts.push(
      ...requests.flatMap((request) =>
        stringLeaves(request.body).map((text) => ({ scenario, text })),
      ),
    );
  }
});

afterAll(async () => {
  await session?.runtime.stop();
  await environment?.dispose();
});

describe('模型看到的痕迹', () => {
  test('每个场景都发出了请求', () => {
    const scenarios = new Set(scenarioTexts.map((text) => text.scenario));

    expect([...scenarios].toSorted()).toEqual(Object.keys(SCENARIOS).toSorted());
  });

  test('发给模型的内容里，引擎的名字只出现在清单列的痕迹里，清单外的一条都没有', () => {
    expect(checkModelTraces(scenarioTexts, KNOWN_MODEL_TRACES).unlisted).toEqual([]);
  });

  test('清单里的每一条都在它的场景里出现了', () => {
    expect(checkModelTraces(scenarioTexts, KNOWN_MODEL_TRACES).missing).toEqual([]);
  });

  test('清单里的每一条只出现在它自己的场景里', () => {
    expect(checkModelTraces(scenarioTexts, KNOWN_MODEL_TRACES).misplaced).toEqual([]);
  });

  describe('清单检查规则本身', () => {
    const handoff: KnownTrace = {
      id: 'handoff',
      scenario: 'provider-switch',
      pattern: /Chat history from this Paseo conversation/,
      upstream: '',
    };
    const switchText = {
      scenario: 'provider-switch',
      text: 'x Chat history from this Paseo conversation y',
    };

    test('清单里的都在自己的场景出现、没有别的：三项都空', () => {
      expect(checkModelTraces([switchText], [handoff])).toEqual({
        unlisted: [],
        missing: [],
        misplaced: [],
      });
    });

    test('多出一条清单外的痕迹：失败，报出场景和上下文', () => {
      const extra = { scenario: 'claude-turn', text: 'see the paseo docs' };

      expect(checkModelTraces([switchText, extra], [handoff]).unlisted).toEqual([
        'claude-turn：…see the paseo docs…',
      ]);
    });

    test('从清单里删掉一条：那条痕迹成了清单外的，失败', () => {
      expect(checkModelTraces([switchText], []).unlisted).toHaveLength(1);
    });

    test('清单里多一条、哪儿都没出现：失败', () => {
      const ghost: KnownTrace = { ...handoff, id: 'ghost', pattern: /never appears/ };

      expect(checkModelTraces([switchText], [handoff, ghost]).missing).toEqual([
        'ghost（该出现在 provider-switch）',
      ]);
    });

    test('清单里的痕迹出现在别的场景：失败', () => {
      const elsewhere = { scenario: 'steer', text: switchText.text };

      expect(checkModelTraces([switchText, elsewhere], [handoff]).misplaced).toEqual([
        'handoff 出现在了 steer',
      ]);
    });
  });
});
