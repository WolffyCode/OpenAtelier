/**
 * 不稳定点「配置文件结构」「客户端接口」「全局位置」：引擎接不接受我们生成的配置、读回来是不是我们要的；
 * README 方法对照表里的方法还在不在；引擎有没有往用户的全局位置写东西，两家 CLI 还读不读自己的配置。
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { DISABLED_PROVIDERS } from '../src/host/config/engine-config.ts';
import { engineSecretPathOf } from '../src/host/config/engine-home.ts';
import { engineHomeIn } from './support/engine-home-in.ts';
import {
  createConversation,
  startEngine,
  waitForTurnEnd,
  type EngineSession,
} from './support/engine-session.ts';
import { snapshotGlobalLocations, type LocationState } from './support/global-locations.ts';
import {
  CONFIG_MARKERS,
  createIsolatedEnvironment,
  type IsolatedEnvironment,
} from '@openatelier/testkit/node';

let environment: IsolatedEnvironment;
let session: EngineSession;
let globalsBefore: LocationState[];

beforeAll(async () => {
  environment = await createIsolatedEnvironment();
  globalsBefore = await snapshotGlobalLocations(environment);
  session = await startEngine(environment);
});

afterAll(async () => {
  await session?.runtime.stop();
  await environment?.dispose();
});

// README 的方法对照表：第一列反引号里的方法名
function methodTable(): string[] {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const section = readme.split('## 方法对照表')[1]?.split('\n## ')[0] ?? '';
  return [...section.matchAll(/^\| `([A-Za-z]+)`\s+\|/gm)].map((match) => match[1] ?? '');
}

describe('配置文件结构', () => {
  test('引擎接受生成的配置；读回来：工具注入关、终端 hooks 关、CORS 空、技能为空、relay 关、没有外部插件', async () => {
    const { config } = await session.client.getDaemonConfig();

    expect(config).toMatchObject({
      tools: { enabled: false },
      enableTerminalAgentHooks: false,
      cors: { allowedOrigins: [] },
      skills: { selection: { mode: 'custom', skills: [] } },
      relay: { enabled: false },
      pluginsEnabled: false,
      plugins: {},
    });
  });

  test('读回的配置里没有密码明文，也没有基础环境里的密钥', async () => {
    const readBack = JSON.stringify(await session.client.getDaemonConfig());
    const secret: { password: string } = JSON.parse(
      readFileSync(engineSecretPathOf(engineHomeIn(environment.openatelierHome)), 'utf8'),
    );

    expect(readBack).not.toContain(secret.password);
    expect(readBack).not.toContain(environment.baseEnvironment.ANTHROPIC_API_KEY);
  });

  test('只开 claude、codex，其余内置的和内置插件登记的提供方都关着', async () => {
    const snapshot = await session.client.getProvidersSnapshot({});
    const enabled = snapshot.entries
      .filter((entry) => entry.enabled)
      .map((entry) => entry.provider);
    const disabled = snapshot.entries
      .filter((entry) => !entry.enabled)
      .map((entry) => entry.provider);

    expect(enabled.toSorted()).toEqual(['claude', 'codex']);
    expect(disabled.toSorted()).toEqual([...DISABLED_PROVIDERS].toSorted());
  });
});

describe('客户端接口', () => {
  test('README 方法对照表里的每个方法在引擎客户端上都还在', () => {
    const methods = methodTable();
    const missing = methods.filter(
      (method) => typeof Reflect.get(session.client, method) !== 'function',
    );

    expect(methods.length).toBeGreaterThan(10);
    expect(missing).toEqual([]);
  });
});

describe('全局位置', () => {
  test('两家 CLI 照常读自己的配置：claude 读到用户级和项目的 CLAUDE.md，codex 读到项目的 AGENTS.md', async () => {
    const { workspace } = await session.client.openProject(environment.projectDirectory);
    for (const provider of ['claude', 'codex'] as const) {
      const agentId = await createConversation(session.client, {
        workspaceId: workspace?.id ?? '',
        cwd: environment.projectDirectory,
        provider,
        prompt: `read your config MARK_CONFIG_${provider}`,
      });
      await waitForTurnEnd(session.client, agentId);
    }
    const claudeRequests = environment.fakeModel.requestsMentioning('MARK_CONFIG_claude');
    const codexRequests = environment.fakeModel.requestsMentioning('MARK_CONFIG_codex');

    expect(claudeRequests.map((request) => request.api)).toContain('anthropic-messages');
    expect(
      claudeRequests.some((request) => request.bodyText.includes(CONFIG_MARKERS.userClaudeMd)),
    ).toBe(true);
    expect(
      claudeRequests.some((request) => request.bodyText.includes(CONFIG_MARKERS.projectClaudeMd)),
    ).toBe(true);
    expect(codexRequests.map((request) => request.api)).toContain('openai-responses');
    expect(
      codexRequests.some((request) => request.bodyText.includes(CONFIG_MARKERS.projectAgentsMd)),
    ).toBe(true);
  });

  test('引擎跑过、停掉之后，临时 HOME 和 CLI 配置目录里的全局位置前后一字不差，HOME 下没有引擎的数据目录', async () => {
    await session.runtime.stop();
    const globalsAfter = await snapshotGlobalLocations(environment);

    expect(globalsAfter).toEqual(globalsBefore);
    expect(globalsAfter.find((state) => state.path.endsWith('home/.paseo'))?.kind).toBe('missing');
  });
});
