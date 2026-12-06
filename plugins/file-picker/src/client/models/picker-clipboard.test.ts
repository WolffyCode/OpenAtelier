import { describe, expect, test } from 'vitest';
import { pasteModeOf, pasteStepOf, type FileItem, type PasteTarget } from './picker-clipboard.ts';
import { hostId } from './picker-testing.ts';

const NOTES: FileItem = { path: '/a/notes.md', name: 'notes.md', parent: '/a', isFolder: false };
const ELSEWHERE: PasteTarget = {
  mode: 'copy',
  directory: '/b',
  existingNames: ['notes.md'],
  copyWord: '副本',
};
const SAME_PLACE: PasteTarget = { ...ELSEWHERE, directory: '/a' };

describe('粘贴是拷还是挪', () => {
  test('拷贝的拷一份，剪切的挪过来；⌥⌘V 不管哪种都挪', () => {
    const copied = { hostId, mode: 'copy', items: [NOTES] } as const;
    const cut = { hostId, mode: 'cut', items: [NOTES] } as const;
    expect(pasteModeOf(copied, false)).toBe('copy');
    expect(pasteModeOf(cut, false)).toBe('move');
    expect(pasteModeOf(copied, true)).toBe('move');
  });
});

describe('一项贴到一个目录要做什么', () => {
  test('贴到别的目录：照原名拷或者挪，重名先不动、回头问', () => {
    expect(pasteStepOf(NOTES, ELSEWHERE)).toEqual({
      kind: 'copy',
      name: 'notes.md',
      onConflict: 'fail',
    });
    expect(pasteStepOf(NOTES, { ...ELSEWHERE, mode: 'move' })).toEqual({
      kind: 'move',
      name: 'notes.md',
      onConflict: 'fail',
    });
  });

  test('拷贝的贴回原来的目录：叫「名字 副本」，不用问', () => {
    expect(pasteStepOf(NOTES, SAME_PLACE)).toEqual({
      kind: 'copy',
      name: 'notes 副本.md',
      onConflict: 'keepBoth',
    });
  });

  test('剪切的贴回原来的目录：不动', () => {
    expect(pasteStepOf(NOTES, { ...SAME_PLACE, mode: 'move' })).toEqual({ kind: 'skip' });
  });
});
