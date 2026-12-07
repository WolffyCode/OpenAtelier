import { describe, expect, test } from 'vitest';
import { comparePluginBaseline, readPluginBaseline } from './plugin-baseline.ts';
import type { PluginProblem } from './plugin-source.ts';

const FOUND: PluginProblem = {
  path: 'plugins/sample/src/client/view.tsx',
  line: 8,
  rule: 'clipboard',
  message: '使用平台接口',
  severity: 'error',
};
const KEY = `${FOUND.rule}|${FOUND.path}`;

describe('插件违规基线', () => {
  test('逐文件逐规则；新增和增长不能用下调命令放行', () => {
    const result = comparePluginBaseline([FOUND, FOUND], { [KEY]: 1 });
    expect(result.failures).toHaveLength(1);
    expect(result.lowered).toEqual({ [KEY]: 1 });
    expect(comparePluginBaseline([FOUND], {}).failures).toHaveLength(1);
    expect(comparePluginBaseline([FOUND], { [KEY]: 1 }).failures).toEqual([]);
  });
  test('减少必须同步下调，清零移除旧记录', () => {
    const result = comparePluginBaseline([], { [KEY]: 1 });
    expect(result.failures[0]).toContain('--lower-baseline');
    expect(result.lowered).toEqual({});
  });
  test('未使用服务仅警告，不阻止合并', () => {
    expect(
      comparePluginBaseline([{ ...FOUND, rule: 'inject-unused', severity: 'warning' }], {})
        .failures,
    ).toEqual([]);
  });
  test.each(['[]', 'null', '{"rule|path":0}', '{"rule|path":"1"}', '{"path":1}'])(
    '拒绝无效基线 %s',
    (text) => {
      expect(() => readPluginBaseline(text)).toThrow(/插件基线/);
    },
  );
});
