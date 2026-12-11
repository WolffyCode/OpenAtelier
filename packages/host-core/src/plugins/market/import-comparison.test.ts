import { describe, expect, test } from 'vitest';
import { importComparisonOf } from './import-comparison.ts';

const CURRENT = { version: '0.2.0-beta', fingerprint: 'v2' };
const PREVIOUS = { version: '0.1.0-beta', fingerprint: 'v1' };
const INSTALLED = { current: CURRENT, previous: PREVIOUS };

describe('本地导入跟已有的比（需求 0256 B4，七种比较结果）', () => {
  test('没装：新装', () => {
    expect(importComparisonOf(undefined, CURRENT)).toBe('new');
  });

  test('比现在用的新：升级；同号同通道多一个序号也算新', () => {
    expect(importComparisonOf(INSTALLED, { version: '0.3.0-beta', fingerprint: 'v3' })).toBe(
      'upgrade',
    );
    expect(importComparisonOf(INSTALLED, { version: '0.2.0-beta.2', fingerprint: 'x' })).toBe(
      'upgrade',
    );
  });

  test('比现在用的旧：版本过低', () => {
    expect(importComparisonOf(INSTALLED, { version: '0.0.9-beta', fingerprint: 'old' })).toBe(
      'downgrade',
    );
  });

  test('跟现在用的版本号、指纹都一样：已经装了', () => {
    expect(importComparisonOf(INSTALLED, CURRENT)).toBe('installed');
  });

  test('跟上一个版本号、指纹都一样：就是上一个', () => {
    expect(importComparisonOf(INSTALLED, PREVIOUS)).toBe('previous');
  });

  test('三段号一样、通道不同：换通道，往前（beta → alpha）往后都是', () => {
    expect(importComparisonOf(INSTALLED, { version: '0.2.0-alpha', fingerprint: 'a' })).toBe(
      'channel',
    );
    expect(importComparisonOf(INSTALLED, { version: '0.2.0-release', fingerprint: 'r' })).toBe(
      'channel',
    );
  });

  test('跟现在用的或上一个同号、指纹不同：同号不同内容', () => {
    expect(importComparisonOf(INSTALLED, { ...CURRENT, fingerprint: 'other' })).toBe('replace');
    expect(importComparisonOf(INSTALLED, { ...PREVIOUS, fingerprint: 'other' })).toBe('replace');
    expect(importComparisonOf({ current: CURRENT }, { ...CURRENT, fingerprint: 'other' })).toBe(
      'replace',
    );
  });

  test('判定顺序：就是上一个排在换通道前；只差构建信息的按升级算', () => {
    const channelPrevious = { version: '0.2.0-alpha', fingerprint: 'a' };
    expect(
      importComparisonOf({ current: CURRENT, previous: channelPrevious }, channelPrevious),
    ).toBe('previous');
    expect(
      importComparisonOf(INSTALLED, { version: '0.2.0-beta+1a2b3c4d', fingerprint: 'build' }),
    ).toBe('upgrade');
  });
});
