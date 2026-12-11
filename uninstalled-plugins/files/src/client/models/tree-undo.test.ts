import { describe, expect, test } from 'vitest';
import { undoOfPlaced, withUndo, type UndoEntry } from './tree-undo.ts';

const NOTES = { path: '/a/notes.md', name: 'notes.md', parent: '/a', isFolder: false };
const RENAMED: UndoEntry = {
  kind: 'steps',
  steps: [{ kind: 'move', path: '/a/b.md', parent: '/a', name: 'a.md' }],
};

describe('撤销记哪几步', () => {
  test('最多记 50 步，多了丢掉最早的', () => {
    const stack = Array.from({ length: 60 }, () => RENAMED).reduce<UndoEntry[]>(withUndo, []);
    expect(stack).toHaveLength(50);
  });

  test('不能撤销的一步把更早的都丢掉：按 ⌘Z 只说一声，不越过它撤更早的', () => {
    const stack = withUndo([RENAMED, RENAMED], { kind: 'irreversible', reason: 'trash' });
    expect(stack).toEqual([{ kind: 'irreversible', reason: 'trash' }]);
  });

  test('拷出来的撤销是移到废纸篓，挪过去的挪回原处；替换过同名项的不能撤销；什么都没放好不记', () => {
    const placedNotes = { from: NOTES, path: '/b/notes.md', isReplacing: false };
    const placed = [placedNotes];
    expect(undoOfPlaced(placed, 'copy')).toEqual({
      kind: 'steps',
      steps: [{ kind: 'trash', path: '/b/notes.md' }],
    });
    expect(undoOfPlaced(placed, 'move')).toEqual({
      kind: 'steps',
      steps: [{ kind: 'move', path: '/b/notes.md', parent: '/a', name: 'notes.md' }],
    });
    expect(undoOfPlaced([{ ...placedNotes, isReplacing: true }], 'move')).toEqual({
      kind: 'irreversible',
      reason: 'replace',
    });
    expect(undoOfPlaced([], 'copy')).toBeNull();
  });
});
