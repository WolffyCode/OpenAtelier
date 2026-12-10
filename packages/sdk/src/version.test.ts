import { describe, expect, test } from 'vitest';
import {
  compareVersions,
  formatVersion,
  fullVersionOf,
  isChannelAheadOf,
  isCoreVersion,
  isFullVersion,
  parseVersion,
  releaseChannelOfBranch,
  coreVersionOf,
} from './version.ts';

describe('版本号（需求 0106）', () => {
  test('拆开：三段、通道、序号、构建信息；拼回去一样', () => {
    const version = parseVersion('0.4.1-alpha.2+1a2b3c4d');
    expect(version).toEqual({
      major: 0,
      minor: 4,
      patch: 1,
      channel: 'alpha',
      sequence: 2,
      build: '1a2b3c4d',
    });
    expect(formatVersion(version)).toBe('0.4.1-alpha.2+1a2b3c4d');
    expect(parseVersion('0.0.0-release')).toMatchObject({ sequence: null, build: null });
  });

  test.each([
    ['0.1.0', '没写通道'],
    ['0.1.0-rc', '通道不认识'],
    ['0.1.0-alpha.0', '序号不能是 0'],
    ['0.1.0-alpha.02', '序号带前导零'],
    ['01.1.0-alpha', '三段号带前导零'],
    ['0.1-alpha', '三段不全'],
    ['0.1.0-alpha+', '加号后面空着'],
  ])('%s 不是完整版本号：%s', (text) => {
    expect(() => parseVersion(text)).toThrow(/要写成 <三段>-<通道>/);
  });

  test('排序跟通道顺序一致，跟 semver 对这种写法的排序一样', () => {
    const ordered = [
      '0.0.0-alpha',
      '0.0.0-alpha.2',
      '0.0.0-alpha.10',
      '0.0.0-beta',
      '0.0.0-beta.2',
      '0.0.0-release',
      '0.0.1-alpha',
      '0.0.1-release',
      '0.1.0-alpha.1',
      '1.0.0-alpha',
    ];
    const shuffled = [...ordered].toReversed();
    expect(shuffled.toSorted(compareVersions)).toEqual(ordered);
  });

  test('构建信息不参与比较', () => {
    expect(compareVersions('0.1.0-alpha+aaaa', '0.1.0-alpha+bbbb')).toBe(0);
    expect(compareVersions('0.1.0-alpha+aaaa', '0.1.0-alpha')).toBe(0);
  });

  test('源码里的三段号加上通道和构建信息', () => {
    expect(fullVersionOf('0.0.0', { channel: 'alpha', build: '1a2b3c4d' })).toBe(
      '0.0.0-alpha+1a2b3c4d',
    );
    expect(fullVersionOf('0.4.0', { channel: 'beta', build: null })).toBe('0.4.0-beta');
    expect(isCoreVersion('0.4.0')).toBe(true);
    expect(isCoreVersion('0.4.0-alpha')).toBe(false);
    expect(() => fullVersionOf('0.4.0-alpha', { channel: 'beta', build: null })).toThrow(
      /只写三段/,
    );
  });
});

describe('通道按分支定（需求 0106）', () => {
  test('三个长期分支原样，别的分支和拿不到分支都是 alpha', () => {
    expect(releaseChannelOfBranch('alpha')).toBe('alpha');
    expect(releaseChannelOfBranch('beta')).toBe('beta');
    expect(releaseChannelOfBranch('release')).toBe('release');
    expect(releaseChannelOfBranch('feat/client-plugin-manifest')).toBe('alpha');
    expect(releaseChannelOfBranch(null)).toBe('alpha');
  });
});

describe('不抛错的判断（需求 0111）', () => {
  test.each(['0.4.0-alpha', '0.4.0-alpha.2', '0.4.0-beta+1a2b3c4d'])('%s 是完整版本号', (text) => {
    expect(isFullVersion(text)).toBe(true);
  });

  test.each(['', '0.4.0', '0.4-alpha', '0.4.0-gamma', '0.4.0-alpha.0'])(
    '「%s」不是完整版本号，判断不抛错',
    (text) => {
      expect(isFullVersion(text)).toBe(false);
    },
  );

  test('通道更前：alpha 比 beta、release 更前，同一通道、更稳的不算更前', () => {
    expect(isChannelAheadOf('alpha', 'beta')).toBe(true);
    expect(isChannelAheadOf('alpha', 'release')).toBe(true);
    expect(isChannelAheadOf('beta', 'release')).toBe(true);
    expect(isChannelAheadOf('beta', 'beta')).toBe(false);
    expect(isChannelAheadOf('release', 'beta')).toBe(false);
  });
});

describe('三段号（需求 0225）', () => {
  test('去掉通道、序号和构建信息', () => {
    expect(coreVersionOf('0.3.1-beta')).toBe('0.3.1');
    expect(coreVersionOf('0.4.1-alpha.2+1a2b3c4d')).toBe('0.4.1');
  });

  test('格式不对就报错', () => {
    expect(() => coreVersionOf('0.3.1')).toThrow('要写成 <三段>-<通道>');
  });
});
