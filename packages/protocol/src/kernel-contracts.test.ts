// 内核契约表的两列（需求 0264）：每一条写明跑在哪一侧，角色契约另标 role；主机侧五个不变
import { describe, expect, test } from 'vitest';
import { KERNEL_CONTRACTS } from './kernel-contracts.ts';

function sideOf(name: string): string | undefined {
  return KERNEL_CONTRACTS.get(`openatelier.shell/${name}`)?.side;
}

describe('内核契约表', () => {
  test('主机侧五个照旧，页面侧的是这一段开的四个', () => {
    const hostSide = ['app-update', 'config', 'host', 'plugins', 'state'];
    const pageSide = ['overlays', 'avoid', 'shortcuts', 'settings-entry'];
    expect(hostSide.map(sideOf)).toEqual(hostSide.map(() => 'host'));
    expect(pageSide.map(sideOf)).toEqual(pageSide.map(() => 'page'));
    expect(KERNEL_CONTRACTS.size).toBe(hostSide.length + pageSide.length);
  });

  test('只有设置入口是角色契约；页面侧的都只给系统插件', () => {
    const roles = [...KERNEL_CONTRACTS.values()].filter((contract) => contract.role === true);
    expect(roles.map(({ name }) => name)).toEqual(['openatelier.shell/settings-entry']);
    const pageSide = [...KERNEL_CONTRACTS.values()].filter(({ side }) => side === 'page');
    expect(pageSide.every(({ allow }) => allow?.join() === 'system')).toBe(true);
  });
});
