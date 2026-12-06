import { workspaceIdSchema, type Workspace } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { agentIn, HOST } from './test-agents.ts';
import { treeDataOf, workspacesAfter } from './tree-sources.ts';
import { projectKeyOf } from './tree-rows.ts';

function workspace(name: string): Workspace {
  return { id: workspaceIdSchema.parse(`ws-${name}`), path: `/repo/${name}`, name };
}

describe('树的数据来源', () => {
  test('目录列表的增量：upsert 加进来或换掉，remove 拿掉，不改原来的表', () => {
    const app = workspace('app');
    const before = new Map([[app.id, app]]);
    const renamed = { ...app, name: 'app-renamed' };
    const docs = workspace('docs');
    const afterUpserts = workspacesAfter(
      workspacesAfter(before, { kind: 'upsert', workspace: renamed }),
      { kind: 'upsert', workspace: docs },
    );
    expect([...afterUpserts.values()]).toEqual([renamed, docs]);
    expect(before.get(app.id)).toBe(app);
    const afterRemove = workspacesAfter(afterUpserts, { kind: 'remove', workspaceId: app.id });
    expect([...afterRemove.keys()]).toEqual([docs.id]);
  });

  test('树要的数据：对话带上 host，目录按项目的 key 记显示名和路径', () => {
    const app = workspace('app');
    const { agent } = agentIn('app');
    expect(treeDataOf(HOST, [agent], new Map([[app.id, app]]))).toEqual({
      conversations: [{ hostId: HOST, agent }],
      workspaces: {
        [projectKeyOf({ hostId: HOST, workspaceId: app.id })]: { name: 'app', path: '/repo/app' },
      },
      chatWorkspaceKeys: [],
    });
  });
});
