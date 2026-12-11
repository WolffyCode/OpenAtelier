import { describe, expect, test } from 'vitest';
import {
  completePathInput,
  displayPath,
  expandHome,
  goToFolderText,
  withoutTrailingSeparator,
  isPathInput,
  splitPathInput,
} from './path-input.ts';

const MAC_HOME = '/srv/dev';
const WINDOWS_HOME = 'C:\\Users\\dev';

describe('是不是前往路径', () => {
  test.each(['/', '/srv', '~', '~/Developer', 'C:\\', 'd:\\work', 'C:/work'])(
    '%s 是前往路径',
    (input) => {
      expect(isPathInput(input)).toBe(true);
    },
  );

  test.each(['liwa', 'Developer/x', 'C:', 'C:work', ''])('%s 是搜索', (input) => {
    expect(isPathInput(input)).toBe(false);
  });
});

describe('拆出最后一段', () => {
  test('Mac 按 / 拆', () => {
    expect(splitPathInput('~/Dev', 'posix')).toEqual({ parent: '~/', fragment: 'Dev' });
    expect(splitPathInput('/', 'posix')).toEqual({ parent: '/', fragment: '' });
    expect(splitPathInput('/srv/dev/', 'posix')).toEqual({ parent: '/srv/dev/', fragment: '' });
  });

  test('单独一个 ~ 是主目录本身', () => {
    expect(splitPathInput('~', 'posix')).toEqual({ parent: '~/', fragment: '' });
    expect(splitPathInput('~', 'windows')).toEqual({ parent: '~\\', fragment: '' });
  });

  test('Windows 按 \\ 和 / 拆', () => {
    expect(splitPathInput('C:\\Users\\de', 'windows')).toEqual({
      parent: 'C:\\Users\\',
      fragment: 'de',
    });
    expect(splitPathInput('C:/work/de', 'windows')).toEqual({
      parent: 'C:/work/',
      fragment: 'de',
    });
  });

  test('Mac 上 \\ 是文件名里的字，不拆', () => {
    expect(splitPathInput('/tmp/a\\b', 'posix')).toEqual({ parent: '/tmp/', fragment: 'a\\b' });
  });
});

describe('Tab 补全', () => {
  test('只有一个能补时补成它的名字加分隔符', () => {
    expect(completePathInput('~/Dev', ['Developer', 'Desktop'], 'posix')).toBe('~/Developer/');
  });

  test('有几个时补到它们共同的开头，用目录名的写法', () => {
    expect(completePathInput('~/de', ['Developer', 'Devices', 'Desktop'], 'posix')).toBe('~/De');
    expect(completePathInput('~/dev', ['Developer', 'Devices'], 'posix')).toBe('~/Dev');
  });

  test('一个都没有时不变', () => {
    expect(completePathInput('~/xyz', ['Developer'], 'posix')).toBe('~/xyz');
  });

  test('Windows 补上的分隔符是 \\', () => {
    expect(completePathInput('C:\\Us', ['Users', 'Windows'], 'windows')).toBe('C:\\Users\\');
  });

  test('最后一段是空的时补到所有下一级共同的开头', () => {
    expect(completePathInput('/', ['Users'], 'posix')).toBe('/Users/');
    expect(completePathInput('/', ['Users', 'Volumes'], 'posix')).toBe('/');
  });
});

describe('主目录', () => {
  test('~ 开头的换成主目录', () => {
    expect(expandHome('~', MAC_HOME, 'posix')).toBe(MAC_HOME);
    expect(expandHome('~/Developer', MAC_HOME, 'posix')).toBe('/srv/dev/Developer');
    expect(expandHome('~\\work', WINDOWS_HOME, 'windows')).toBe('C:\\Users\\dev\\work');
  });

  test('不是 ~ 开头的不变', () => {
    expect(expandHome('/tmp', MAC_HOME, 'posix')).toBe('/tmp');
    expect(expandHome('~other', MAC_HOME, 'posix')).toBe('~other');
  });

  test('主目录下的路径显示成 ~/…', () => {
    expect(displayPath('/srv/dev/Developer/liwa', MAC_HOME, 'posix')).toBe('~/Developer/liwa');
    expect(displayPath(MAC_HOME, MAC_HOME, 'posix')).toBe('~');
  });

  test('主目录外的、名字只是开头一样的照原样显示', () => {
    expect(displayPath('/srv/devops', MAC_HOME, 'posix')).toBe('/srv/devops');
    expect(displayPath('/tmp', MAC_HOME, 'posix')).toBe('/tmp');
  });

  test('Windows 照原样显示', () => {
    expect(displayPath('C:\\Users\\dev\\work', WINDOWS_HOME, 'windows')).toBe(
      'C:\\Users\\dev\\work',
    );
  });
});

describe('前往文件夹', () => {
  test('填的是当前目录的显示写法加一个分隔符', () => {
    expect(goToFolderText('/srv/dev/Developer', MAC_HOME, 'posix')).toBe('~/Developer/');
    expect(goToFolderText('C:\\Users\\dev\\work', WINDOWS_HOME, 'windows')).toBe(
      'C:\\Users\\dev\\work\\',
    );
  });

  test('根目录不重复加分隔符', () => {
    expect(goToFolderText('/', MAC_HOME, 'posix')).toBe('/');
    expect(goToFolderText('D:\\', WINDOWS_HOME, 'windows')).toBe('D:\\');
  });
});

describe('去掉末尾的分隔符', () => {
  test('目录写法末尾的分隔符去掉，根目录、盘符根留着', () => {
    expect(withoutTrailingSeparator('/data/tester/', 'posix')).toBe('/data/tester');
    expect(withoutTrailingSeparator('/data/tester', 'posix')).toBe('/data/tester');
    expect(withoutTrailingSeparator('/', 'posix')).toBe('/');
    expect(withoutTrailingSeparator('C:\\Users\\', 'windows')).toBe('C:\\Users');
    expect(withoutTrailingSeparator('C:\\', 'windows')).toBe('C:\\');
    expect(withoutTrailingSeparator('D:/', 'windows')).toBe('D:/');
  });
});
