import { describe, expect, test } from 'vitest';
import { changesSince } from './update-text.ts';

// 软件更新的规则（需求 0227、0288）：浮岛、安全模式页、设置的「关于」共用；确认那一版还在不在的规则在 sdk
const CURRENT = '0.3.0-beta';

describe('更新内容', () => {
  test('更新内容只列现在用的这一版之后的；版本号认不出的不列', () => {
    const changes = [
      { version: '0.3.1-beta', title: 'fix: 新的', commit: 'aaaaaaaa' },
      { version: '0.3.0-beta', title: 'feat: 已经有了', commit: 'bbbbbbbb' },
      { version: 'not-a-version', title: '坏的', commit: 'cccccccc' },
    ];

    expect(changesSince(CURRENT, changes).map((change) => change.title)).toEqual(['fix: 新的']);
  });
});
