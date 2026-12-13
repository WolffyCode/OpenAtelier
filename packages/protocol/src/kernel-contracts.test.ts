// 内核契约表的两列（需求 0264、0273）：每一条写明跑在哪一侧，角色契约另标 role；主机侧五个不变
import { describe, expect, test } from 'vitest';
import {
  KERNEL_CONTRACTS,
  kernelContractTable,
  type KernelContractRules,
} from './kernel-contracts.ts';

function sideOf(name: string): string | undefined {
  return KERNEL_CONTRACTS.get(`openatelier.shell/${name}`)?.side;
}

describe('内核契约表', () => {
  test('主机侧五个照旧，页面侧的是 0264 开的四个、0273 加的四个、0283 加的三个、0284 加的配置、0270 的主机、0291 的软件更新', () => {
    const hostSide = ['app-update', 'config', 'host', 'plugins', 'state'];
    const pageSide = [
      'overlays',
      'avoid',
      'shortcuts',
      'settings-entry',
      'components',
      'storage',
      'notifications',
      'window',
      'plugin-market',
      'appearance',
      'safe-mode',
      'client-config',
      'hosts',
      'client-app-update',
    ];
    expect(hostSide.map(sideOf)).toEqual(hostSide.map(() => 'host'));
    expect(pageSide.map(sideOf)).toEqual(pageSide.map(() => 'page'));
    expect(KERNEL_CONTRACTS.size).toBe(hostSide.length + pageSide.length);
  });

  test('只有设置入口是角色契约，归担设置的那个；页面侧的都只给系统插件', () => {
    const roles = [...KERNEL_CONTRACTS.values()].filter(({ role }) => role !== undefined);
    expect(roles.map(({ name, role }) => [name, role])).toEqual([
      ['openatelier.shell/settings-entry', 'settings'],
    ]);
    const pageSide = [...KERNEL_CONTRACTS.values()].filter(({ side }) => side === 'page');
    expect(pageSide.every(({ allow }) => allow?.join() === 'system')).toBe(true);
  });

  test('页面侧契约的方法不单独写「给谁用」：方法上的 allow 会盖掉契约的，只给系统插件就漏了（0283 审核 S5）', () => {
    const pageSide = [...KERNEL_CONTRACTS.values()].filter(({ side }) => side === 'page');
    const methodsWithAllow = pageSide.flatMap(({ name, methods }) =>
      Object.entries(methods)
        .filter(([, method]) => method.allow !== undefined)
        .map(([methodName]) => `${name}.${methodName}`),
    );
    expect(methodsWithAllow).toEqual([]);
  });
});

describe('建表时的检查', () => {
  const pageSide: KernelContractRules = {
    name: 'openatelier.shell/test',
    version: '1.0',
    side: 'page',
    title: { 'zh-CN': '测试', en: 'Test' },
    allow: ['system'],
    methods: { read: { risk: 'read' } },
    topics: {},
  };

  test('同名登不上：页面侧和主机侧也不行', () => {
    const hostSide: KernelContractRules = { ...pageSide, side: 'host' };
    expect(() => kernelContractTable([pageSide, hostSide])).toThrow('页面侧和主机侧不许同名');
  });

  test('页面侧没写 allow 登不上；写了的照建', () => {
    const { allow: _allow, ...withoutAllow } = pageSide;
    expect(() => kernelContractTable([withoutAllow])).toThrow('要显式写 allow');
    expect(kernelContractTable([pageSide]).get(pageSide.name)).toBe(pageSide);
  });
});
