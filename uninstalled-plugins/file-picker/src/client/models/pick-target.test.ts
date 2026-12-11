import { describe, expect, test } from 'vitest';
import {
  canClick,
  canPick,
  matchesExtensions,
  pickTarget,
  type PickCandidate,
  type PickRules,
} from './pick-target.ts';

function folder(name: string, extra: Partial<PickCandidate> = {}): PickCandidate {
  return {
    path: `/work/${name}`,
    name,
    isFolder: true,
    isReadable: true,
    isBrokenLink: false,
    ...extra,
  };
}

function file(name: string, extra: Partial<PickCandidate> = {}): PickCandidate {
  return folder(name, { isFolder: false, ...extra });
}

const CURRENT = folder('work', { path: '/work' });
const ALREADY_ADDED = '已在这棵树里';

const PICK_DIRECTORY: PickRules = {
  mode: 'directory',
  extensions: [],
  disabledReasonOf: (path) => (path === '/work/liwa' ? ALREADY_ADDED : undefined),
};
const PICK_MARKDOWN: PickRules = {
  mode: 'file',
  extensions: ['md'],
  disabledReasonOf: () => undefined,
};
const PICK_IMAGES: PickRules = {
  mode: 'files',
  extensions: ['png', '.JPG'],
  disabledReasonOf: () => undefined,
};

describe('筛选', () => {
  test('按扩展名，不分大小写，写不写点都行', () => {
    expect(matchesExtensions('photo.PNG', ['png'])).toBe(true);
    expect(matchesExtensions('photo.jpg', ['.JPG'])).toBe(true);
    expect(matchesExtensions('notes.txt', ['png'])).toBe(false);
  });

  test('没有扩展名的不符合；点开头的名字没有扩展名', () => {
    expect(matchesExtensions('README', ['md'])).toBe(false);
    expect(matchesExtensions('.md', ['md'])).toBe(false);
  });

  test('空的筛选是所有文件', () => {
    expect(matchesExtensions('README', [])).toBe(true);
  });
});

describe('选目录', () => {
  test('文件看得见、选不了；目录选得了，没权限的也能点中', () => {
    expect(canClick(file('README.md'), PICK_DIRECTORY)).toBe(false);
    expect(canClick(folder('codex'), PICK_DIRECTORY)).toBe(true);
    expect(canClick(folder('locked', { isReadable: false }), PICK_DIRECTORY)).toBe(true);
    expect(canPick(folder('locked', { isReadable: false }), PICK_DIRECTORY)).toBe(false);
  });

  test('什么都没选时选的是现在这个目录，并标明是它', () => {
    expect(pickTarget([], CURRENT, PICK_DIRECTORY)).toEqual({
      paths: ['/work'],
      isCurrentDirectory: true,
    });
  });

  test('选中一个目录就是那个目录', () => {
    expect(pickTarget([folder('codex')], CURRENT, PICK_DIRECTORY)).toEqual({
      paths: ['/work/codex'],
      isCurrentDirectory: false,
    });
  });

  test('选中没权限的目录：主按钮不可点，原因是没权限读取', () => {
    const target = pickTarget([folder('locked', { isReadable: false })], CURRENT, PICK_DIRECTORY);
    expect(target.blocker).toEqual({ kind: 'unreadable', name: 'locked' });
  });

  test('选中调用方标过的目录：原因是调用方给的', () => {
    const target = pickTarget([folder('liwa')], CURRENT, PICK_DIRECTORY);
    expect(target.blocker).toEqual({ kind: 'disabled', name: 'liwa', reason: ALREADY_ADDED });
  });

  test('现在这个目录被标过时，没选中也不能确定', () => {
    const current = folder('liwa');
    expect(pickTarget([], current, PICK_DIRECTORY).blocker).toEqual({
      kind: 'disabled',
      name: 'liwa',
      reason: ALREADY_ADDED,
    });
  });
});

describe('选文件', () => {
  test('目录能点开、不能交出去', () => {
    expect(canClick(folder('prompts'), PICK_MARKDOWN)).toBe(true);
    expect(canPick(folder('prompts'), PICK_MARKDOWN)).toBe(false);
  });

  test('不符合筛选、没权限的文件和指向不在了的链接选不了', () => {
    expect(canClick(file('a.txt'), PICK_MARKDOWN)).toBe(false);
    expect(canClick(file('a.md', { isReadable: false }), PICK_MARKDOWN)).toBe(false);
    expect(canClick(file('a.md', { isBrokenLink: true }), PICK_MARKDOWN)).toBe(false);
    expect(canClick(folder('gone', { isBrokenLink: true }), PICK_DIRECTORY)).toBe(false);
    expect(canPick(file('a.md'), PICK_MARKDOWN)).toBe(true);
  });

  test('没选中文件时主按钮不可点', () => {
    expect(pickTarget([], CURRENT, PICK_MARKDOWN)).toEqual({
      paths: [],
      isCurrentDirectory: false,
      blocker: { kind: 'nothing-picked' },
    });
  });

  test('选中的里面只交出能交的', () => {
    const selected = [file('a.png'), folder('shots'), file('b.jpg')];
    expect(pickTarget(selected, CURRENT, PICK_IMAGES)).toEqual({
      paths: ['/work/a.png', '/work/b.jpg'],
      isCurrentDirectory: false,
    });
  });

  test('只选中了目录时也算没选中文件', () => {
    expect(pickTarget([folder('shots')], CURRENT, PICK_IMAGES).blocker).toEqual({
      kind: 'nothing-picked',
    });
  });
});
