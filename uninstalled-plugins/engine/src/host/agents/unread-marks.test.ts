import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { agentIdSchema, workspaceIdSchema, type Agent } from '@openatelier/sdk';
import { fakeAgent } from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { canMarkUnread, UNREAD_MARKS_FILE, UnreadMarks } from './unread-marks.ts';

const MARKED_AT = '2026-12-09T01:00:00.000Z';
let root = '';

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'oa-unread-marks-'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

function agentWith(fields: Partial<Agent>): Agent {
  const base = {
    id: agentIdSchema.parse(randomUUID()),
    workspaceId: workspaceIdSchema.parse('wks_1'),
  };
  return fakeAgent({ ...base, cwd: '/data/tester/project', ...fields });
}

async function freshFile(): Promise<string> {
  return join(await mkdtemp(join(root, 'home-')), UNREAD_MARKS_FILE);
}

describe('标回未读的记录（需求 0159）', () => {
  test('标上以后合进对话：亮未读，出错的原因是「出错」；重新读文件还在', async () => {
    const file = await freshFile();
    const marks = await UnreadMarks.load(file, () => undefined);
    const idle = agentWith({ status: 'idle' });
    const failed = agentWith({ status: 'error' });
    await marks.add(idle.id, MARKED_AT);
    await marks.add(failed.id, MARKED_AT);
    expect(marks.apply(idle)).toMatchObject({
      requiresAttention: true,
      attentionReason: 'finished',
      attentionTimestamp: MARKED_AT,
    });
    expect(marks.apply(failed).attentionReason).toBe('error');
    const reloaded = await UnreadMarks.load(file, () => undefined);
    expect(reloaded.apply(idle).requiresAttention).toBe(true);
  });

  // 每种都单独验：合进来时原样给出这一份，标记从文件里去掉，之后回到看过的样子也不再亮
  test.each([
    ['又跑起来', { status: 'running' }],
    ['刚起来', { status: 'initializing' }],
    ['引擎自己标了未读', { requiresAttention: true, attentionReason: 'finished' }],
    ['归档了', { archivedAt: MARKED_AT }],
  ] as const)('%s：标记作废并从文件里去掉，再回到看过的样子也不亮', async (_name, change) => {
    const file = await freshFile();
    const marks = await UnreadMarks.load(file, () => undefined);
    const agent = agentWith({ status: 'idle' });
    await marks.add(agent.id, MARKED_AT);
    const changed = { ...agent, ...change };
    expect(marks.apply(changed)).toEqual(changed);
    expect(marks.apply(agent).requiresAttention).toBe(false);
    // 去掉一个本来没标的：等前面排着的写完
    await marks.remove(randomUUID());
    const saved: unknown = JSON.parse(await readFile(file, 'utf8'));
    expect(saved).toEqual({ version: 1, marks: {} });
  });

  test('没有文件是没标过；读不懂记一条日志、当没标过', async () => {
    const logs: string[] = [];
    const missing = await UnreadMarks.load(await freshFile(), (message) => logs.push(message));
    const agent = agentWith({ status: 'idle' });
    expect(missing.apply(agent)).toBe(agent);
    expect(logs).toEqual([]);
    const broken = await freshFile();
    await writeFile(broken, '{ 不是 JSON');
    const unreadable = await UnreadMarks.load(broken, (message) => logs.push(message));
    expect(unreadable.apply(agent)).toBe(agent);
    expect(logs).toEqual(['标回未读的记录读不懂，当作没标过']);
  });

  test('能不能标：停下了（空闲、关了、出错）、看过了、没有待处理请求、没归档', () => {
    expect(canMarkUnread(agentWith({ status: 'idle' }))).toBe(true);
    expect(canMarkUnread(agentWith({ status: 'closed' }))).toBe(true);
    expect(canMarkUnread(agentWith({ status: 'error' }))).toBe(true);
    expect(canMarkUnread(agentWith({ status: 'running' }))).toBe(false);
    expect(canMarkUnread(agentWith({ status: 'initializing' }))).toBe(false);
    const asking = { id: 'perm-1', provider: 'claude', name: 'Bash', kind: 'tool' } as const;
    expect(canMarkUnread(agentWith({ status: 'idle', pendingPermissions: [asking] }))).toBe(false);
    expect(canMarkUnread(agentWith({ status: 'idle', requiresAttention: true }))).toBe(false);
    expect(canMarkUnread(agentWith({ status: 'idle', archivedAt: MARKED_AT }))).toBe(false);
  });
});
